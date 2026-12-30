#!/bin/bash
# Private SORA development chains for the local-chain tests. See README.md in this folder.
#
# Each numbered instance has two nodes on 127.0.0.1:
#   validator  the only block producer (//Alice). Safe RPC methods only.
#   observer   a full node that never produces blocks. It can be cut off and reconnected.
#
# Every listener is on 127.0.0.1. On macOS the nodes also run in a sandbox that refuses to send
# anything to another machine.
set -u

ALICE_HEX=d43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d
SUDO_KEY_SLOT=0x5c0d1176a568c1f92944340dbfed9e9c530ebca703c85910e7164cb7d1c9e47b # Sudo::Key
CODE_SLOT=0x3a636f6465                                                          # :code
BASE_CHAIN=docker-local

CHAIN_TESTS_HOME=${CHAIN_TESTS_HOME:-/private/tmp/claude-501/s/938188815404/scratchpad/chain}
CHAIN_TESTS_BIN=${CHAIN_TESTS_BIN:-$CHAIN_TESTS_HOME/framenode}
START_TIMEOUT=${CHAIN_TESTS_START_TIMEOUT:-180}

usage() {
  cat <<'TEXT'
Usage: chain.sh <command> [instance]

  start <n>      start instance n, wait until both nodes have finalized a new block, print endpoints
  stop <n>       stop the two nodes of instance n (only the recorded PIDs). Data stays.
  reset <n>      stop instance n and delete its data
  status <n>     show PIDs, blocks, peers and waiting transactions
  endpoints <n>  print the endpoints as key=value lines
  cutoff <n>     disconnect the observer from the validator. It keeps running.
  reconnect <n>  connect the observer again and wait until it has caught up
  sockets <n>    list every network socket of the two nodes
  spec           create the chain specification if needed and print its path and hashes

Environment:
  CHAIN_TESTS_HOME           data, logs, PID files
  CHAIN_TESTS_BIN            the framenode binary (private-net build)
  CHAIN_TESTS_START_TIMEOUT  seconds to wait in start and reconnect (default 180)
TEXT
}

fail() {
  echo "chain.sh: $*" >&2
  exit 1
}

# --- names and ports of one instance -------------------------------------------------------------

select_instance() {
  case "${1:-}" in
    '' | *[!0-9]*) fail "instance must be a number from 0 to 99" ;;
  esac
  N=$((10#$1))
  [ "$N" -le 99 ] || fail "instance must be a number from 0 to 99"
  DIR=$CHAIN_TESTS_HOME/instances/$N
  VALIDATOR_RPC=$((19944 + 100 * N))
  OBSERVER_RPC=$((19945 + 100 * N))
  VALIDATOR_P2P=$((31333 + 100 * N))
  OBSERVER_P2P=$((31334 + 100 * N))
}

rpc_port() {
  if [ "$1" = validator ]; then echo "$VALIDATOR_RPC"; else echo "$OBSERVER_RPC"; fi
}

# --- JSON-RPC ------------------------------------------------------------------------------------

# rpc <port> <method> [json params]; prints the result, which may be null, and fails on any error
rpc() {
  local answer
  answer=$(curl -sS --noproxy '*' -m 10 -H 'Content-Type: application/json' \
    --data "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"$2\",\"params\":${3:-[]}}" "http://127.0.0.1:$1/" 2>/dev/null) ||
    return 1
  [ -n "$answer" ] || return 1
  echo "$answer" | jq -c 'if has("error") then (.error | tostring | halt_error(1)) else .result end'
}

header_number() { # <port> [block hash]
  local hex
  if [ -n "${2:-}" ]; then
    hex=$(rpc "$1" chain_getHeader "[\"$2\"]" | jq -re .number)
  else
    hex=$(rpc "$1" chain_getHeader | jq -re .number)
  fi || return 1
  echo $((hex))
}

finalized_number() { # <port>
  local hash
  hash=$(rpc "$1" chain_getFinalizedHead | jq -re .) || return 1
  header_number "$1" "$hash"
}

peer_count() { rpc "$1" system_health | jq -re .peers; }

# --- processes -----------------------------------------------------------------------------------

# Prints the PID only if that process is still the node that this script started.
live_pid() { # <role>
  local pid
  [ -f "$DIR/$1.pid" ] || return 1
  pid=$(cat "$DIR/$1.pid")
  case "$pid" in '' | *[!0-9]*) return 1 ;; esac
  case "$(ps -o command= -p "$pid" 2>/dev/null)" in
    *"--base-path $DIR/$1 "*) echo "$pid" ;;
    *) return 1 ;;
  esac
}

stop_role() { # <role>
  local pid waited=0
  if pid=$(live_pid "$1"); then
    kill -TERM "$pid" 2>/dev/null
    while kill -0 "$pid" 2>/dev/null; do
      if [ "$waited" -ge 300 ]; then
        echo "chain.sh: $1 of instance $N did not stop in 30 s, killing PID $pid" >&2
        kill -KILL "$pid" 2>/dev/null
        break
      fi
      sleep 0.1
      waited=$((waited + 1))
    done
    echo "instance $N: $1 stopped (PID $pid)"
  fi
  rm -f "$DIR/$1.pid"
}

port_is_free() { ! lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }

# Refuses to send to other machines, so a mistake in the flags cannot leak anything. It does not
# limit which address a node listens on: the flags do that, and `sockets` shows the result.
# Do not merge the two rules into `network*`: with a local filter that also allows outgoing traffic.
SANDBOX='(version 1)(allow default)
(deny network*)
(allow network-bind network-inbound (local ip "localhost:*"))
(allow network-outbound (remote ip "localhost:*"))'

launch() { # <role> <extra flags...>
  local role=$1 prefix=()
  shift
  if [ "$(uname -s)" = Darwin ]; then prefix=(sandbox-exec -p "$SANDBOX"); fi
  # The base path is followed by a space on purpose: live_pid looks for it.
  nohup ${prefix[@]+"${prefix[@]}"} "$CHAIN_TESTS_BIN" \
    --base-path "$DIR/$role" \
    --chain "$SPEC" \
    --name "$role-$N" \
    --node-key-file "$DIR/$role.node-key" \
    --no-telemetry --no-prometheus --no-mdns \
    --offchain-worker never \
    --state-pruning archive --blocks-pruning archive \
    --disable-log-color \
    "$@" >>"$DIR/$role.log" 2>&1 </dev/null &
  echo $! >"$DIR/$role.pid"
  disown
}

# --- chain specification -------------------------------------------------------------------------

# Exports the raw specification of BASE_CHAIN from the binary and adds one genesis entry: //Alice as
# the sudo key. Proves that nothing else changed. The result is named after the binary.
ensure_spec() {
  local bin_sha tmp before after
  [ -x "$CHAIN_TESTS_BIN" ] || fail "no executable at CHAIN_TESTS_BIN=$CHAIN_TESTS_BIN"
  command -v jq >/dev/null || fail "jq is required"
  bin_sha=$(shasum -a 256 "$CHAIN_TESTS_BIN" | cut -d' ' -f1)
  SPEC=$CHAIN_TESTS_HOME/spec/$BASE_CHAIN-sudo-alice-$(echo "$bin_sha" | cut -c1-12).json
  [ -f "$SPEC" ] && [ -f "$SPEC.txt" ] && return
  mkdir -p "$CHAIN_TESTS_HOME/spec"
  tmp=$(mktemp -d "$CHAIN_TESTS_HOME/spec/tmp.XXXXXX") || fail "cannot create a temporary folder"
  "$CHAIN_TESTS_BIN" build-spec --chain "$BASE_CHAIN" --raw --disable-default-bootnode \
    --base-path "$tmp/base" >"$tmp/original.json" 2>"$tmp/build-spec.log" ||
    fail "build-spec failed, see $tmp/build-spec.log"
  jq -e --arg slot "$SUDO_KEY_SLOT" --arg code "$CODE_SLOT" \
    '(.genesis.raw.top | (has($slot) | not) and has($code)) and .bootNodes == []
      and (.telemetryEndpoints == null)' "$tmp/original.json" >/dev/null ||
    fail "unexpected base specification in $tmp/original.json"
  jq --arg slot "$SUDO_KEY_SLOT" --arg value "0x$ALICE_HEX" \
    '.genesis.raw.top[$slot] = $value' "$tmp/original.json" >"$tmp/edited.json" ||
    fail "cannot edit the specification"
  # Without the new entry the edited file must equal the exported one.
  jq -S . "$tmp/original.json" >"$tmp/original.sorted"
  jq -S --arg slot "$SUDO_KEY_SLOT" 'del(.genesis.raw.top[$slot])' "$tmp/edited.json" >"$tmp/edited.sorted"
  cmp -s "$tmp/original.sorted" "$tmp/edited.sorted" || fail "the edit changed more than the sudo key"
  before=$(jq -j --arg code "$CODE_SLOT" '.genesis.raw.top[$code]' "$tmp/original.json" | shasum -a 256 | cut -d' ' -f1)
  after=$(jq -j --arg code "$CODE_SLOT" '.genesis.raw.top[$code]' "$tmp/edited.json" | shasum -a 256 | cut -d' ' -f1)
  [ "$before" = "$after" ] || fail "the runtime code changed"
  {
    echo "base_chain=$BASE_CHAIN"
    echo "binary_sha256=$bin_sha"
    echo "code_entry_sha256_exported=$before"
    echo "code_entry_sha256_edited=$after"
    echo "added_key=$SUDO_KEY_SLOT"
    echo "added_value=0x$ALICE_HEX"
    echo "spec_sha256=$(shasum -a 256 "$tmp/edited.json" | cut -d' ' -f1)"
  } >"$tmp/facts"
  mv "$tmp/facts" "$SPEC.txt"
  mv "$tmp/edited.json" "$SPEC"
  rm -rf "$tmp"
}

# --- commands ------------------------------------------------------------------------------------

observer_link() { # the validator's address, as the observer dials it
  echo "/ip4/127.0.0.1/tcp/$VALIDATOR_P2P/p2p/$(cat "$DIR/validator.peer-id")"
}

print_endpoints() {
  cat <<TEXT
instance=$N
validator_ws=ws://127.0.0.1:$VALIDATOR_RPC
observer_ws=ws://127.0.0.1:$OBSERVER_RPC
genesis=$(rpc "$VALIDATOR_RPC" chain_getBlockHash '[0]' | jq -r .)
logs=$DIR/validator.log $DIR/observer.log
TEXT
}

give_up() { # <message>
  echo "chain.sh: $1. Last lines of the logs:" >&2
  tail -n 5 "$DIR/validator.log" "$DIR/observer.log" >&2
  stop_role observer >&2
  stop_role validator >&2
  exit 1
}

# Waits until a command prints a number that is at least the given one.
wait_at_least() { # <deadline> <role> <number> <command...>
  local deadline=$1 role=$2 wanted=$3 value
  shift 3
  while :; do
    value=$("$@" 2>/dev/null) && [ "$value" -ge "$wanted" ] && return 0
    live_pid "$role" >/dev/null || return 1
    [ "$(date +%s)" -lt "$deadline" ] || return 1
    sleep 0.5
  done
}

start_instance() {
  local role port began deadline first
  for role in validator observer; do
    live_pid "$role" >/dev/null && fail "instance $N is already running ($role)"
  done
  for port in "$VALIDATOR_RPC" "$OBSERVER_RPC" "$VALIDATOR_P2P" "$OBSERVER_P2P"; do
    port_is_free "$port" || fail "port $port is in use"
  done
  began=$(date +%s)
  ensure_spec
  deadline=$(($(date +%s) + START_TIMEOUT))
  mkdir -p "$DIR/validator" "$DIR/observer"
  for role in validator observer; do
    if [ ! -f "$DIR/$role.node-key" ]; then
      "$CHAIN_TESTS_BIN" key generate-node-key --file "$DIR/$role.node-key" 2>"$DIR/$role.peer-id" ||
        fail "cannot create the node key of the $role"
    fi
  done
  # --out-peers 0: the validator never dials, so a cut-off observer stays cut off.
  launch validator --alice --out-peers 0 \
    --listen-addr "/ip4/127.0.0.1/tcp/$VALIDATOR_P2P" \
    --experimental-rpc-endpoint "listen-addr=127.0.0.1:$VALIDATOR_RPC,methods=safe,cors=http://localhost:*,cors=http://127.0.0.1:*"
  wait_at_least "$deadline" validator 0 header_number "$VALIDATOR_RPC" || give_up "the validator did not answer"
  # Unsafe methods are needed for system_addReservedPeer and system_removeReservedPeer. Without
  # the zero limits, litep2p keeps a removed reserved peer connected as an ordinary one.
  launch observer --reserved-only --reserved-nodes "$(observer_link)" \
    --out-peers 0 --in-peers 0 --in-peers-light 0 \
    --listen-addr "/ip4/127.0.0.1/tcp/$OBSERVER_P2P" \
    --experimental-rpc-endpoint "listen-addr=127.0.0.1:$OBSERVER_RPC,methods=unsafe,cors=http://localhost:*,cors=http://127.0.0.1:*"
  wait_at_least "$deadline" observer 1 peer_count "$OBSERVER_RPC" || give_up "the observer did not connect"
  # A restarted chain must finalize something new, not only show old blocks.
  first=$(finalized_number "$VALIDATOR_RPC") || give_up "the validator did not answer"
  wait_at_least "$deadline" validator $((first + 1)) finalized_number "$VALIDATOR_RPC" ||
    give_up "the validator did not finalize a block"
  wait_at_least "$deadline" observer $((first + 1)) finalized_number "$OBSERVER_RPC" ||
    give_up "the observer did not follow"
  echo "instance $N is ready after $(($(date +%s) - began)) s"
  print_endpoints
}

show_status() {
  local role port pid
  for role in validator observer; do
    port=$(rpc_port "$role")
    if pid=$(live_pid "$role"); then
      echo "$role: PID $pid, best $(header_number "$port"), finalized $(finalized_number "$port")," \
        "peers $(peer_count "$port"), waiting transactions $(rpc "$port" author_pendingExtrinsics | jq length)"
    else
      echo "$role: not running"
    fi
  done
}

cut_off() {
  local deadline=$(($(date +%s) + 30))
  live_pid observer >/dev/null || fail "the observer of instance $N is not running"
  rpc "$OBSERVER_RPC" system_removeReservedPeer "[\"$(cat "$DIR/validator.peer-id")\"]" >/dev/null ||
    fail "cannot remove the validator from the observer"
  while [ "$(peer_count "$OBSERVER_RPC")" != 0 ]; do
    [ "$(date +%s)" -lt "$deadline" ] || fail "the observer still has a peer"
    sleep 0.2
  done
  echo "instance $N: observer cut off at best block $(header_number "$OBSERVER_RPC")"
}

reconnect() {
  local deadline=$(($(date +%s) + START_TIMEOUT)) target
  live_pid observer >/dev/null || fail "the observer of instance $N is not running"
  target=$(header_number "$VALIDATOR_RPC") || fail "the validator does not answer"
  rpc "$OBSERVER_RPC" system_addReservedPeer "[\"$(observer_link)\"]" >/dev/null ||
    fail "cannot add the validator to the observer"
  wait_at_least "$deadline" observer "$target" header_number "$OBSERVER_RPC" || fail "the observer did not catch up"
  echo "instance $N: observer connected, best block $(header_number "$OBSERVER_RPC")"
}

show_sockets() {
  local role pid
  for role in validator observer; do
    pid=$(live_pid "$role") || continue
    echo "$role (PID $pid)"
    lsof -nP -a -p "$pid" -i | awk 'NR > 1 { print "  " $8, $9, $10 }' | sort -u
  done
}

case "${1:-}" in
  start) select_instance "${2:-}" && start_instance ;;
  stop) select_instance "${2:-}" && stop_role observer && stop_role validator ;;
  reset)
    select_instance "${2:-}" && stop_role observer && stop_role validator
    rm -rf "${DIR:?}"
    echo "instance $N: data deleted"
    ;;
  status) select_instance "${2:-}" && show_status ;;
  endpoints) select_instance "${2:-}" && print_endpoints ;;
  cutoff) select_instance "${2:-}" && cut_off ;;
  reconnect) select_instance "${2:-}" && reconnect ;;
  sockets) select_instance "${2:-}" && show_sockets ;;
  spec) ensure_spec && echo "$SPEC" && cat "$SPEC.txt" ;;
  -h | --help | help) usage ;;
  *)
    usage >&2
    exit 2
    ;;
esac
