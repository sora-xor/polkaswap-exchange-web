/**
 * Access guard for the Smart viability program. Preload it before any other module:
 *
 *   node --import ./scripts/bots/smart-viability-guard.mjs --import tsx scripts/bots/NAME.ts
 *
 * For Vitest and other launchers, use the environment with an absolute path:
 *
 *   NODE_OPTIONS="--import=$PWD/scripts/bots/smart-viability-guard.mjs" \
 *     node node_modules/vitest/vitest.mjs run --project unit-scripts tests/unit/scripts/bots/NAME.spec.ts
 *
 * The guard throws SmartGuardError (code ERR_SMART_GUARD) before node:fs or a module load reaches a
 * protected path, before a child process starts with one on its command line, and before a socket leaves
 * this machine. A protected path is never opened, listed or lstat-ed while it is being checked. Listings
 * made by node:fs omit protected names. Child node processes and worker threads started from node inherit
 * the guard, also when they receive their own `env`.
 *
 * Environment
 *   SMART_GUARD_DENY  more absolute paths to protect, separated by ":". It can only add protection.
 *   SMART_GUARD_LOG   file that receives each distinct resolved path read, one per line. Every process
 *                     appends its own list, so run `sort -u` before counting.
 *
 * Research drivers can refuse to run unguarded:
 *   assert(globalThis[Symbol.for('smart-viability-guard')], 'Preload smart-viability-guard.mjs');
 *
 * The guard stops mistakes, not intent. Code that wants to get around it can, so its log is evidence of what
 * our own node code opened and not proof that nothing else was opened.
 *
 * It refuses, besides node:fs and module loads:
 *   - node:sqlite, node:wasi, node:ffi, process.binding for files and processes, and process.execve;
 *   - the unguarded Worker and ChildProcess that could be reached through a prototype or a constructor;
 *   - a command line that names a protected path, has a wildcard that would match one or starts a network tool;
 *   - shell text that replaces NODE_OPTIONS. `env NODE_OPTIONS= node` started without a shell is not refused;
 *   - grep -r, find, tar -c, cp -R, ditto, ls -R, rm -r, diff -r, zip -r, chmod -R or rg over a folder that has
 *     protected entries somewhere below it, such as the repository, docs or docs/reports.
 *
 * It cannot stop:
 *   - other programs. Python, git, a shell with a variable or `env -i node` run without this file. Only the
 *     words of the command line are checked, and what the program opens is neither refused nor logged;
 *   - a search over a parent folder when the command line does not show it: in a script file, by git or Python,
 *     by rg without a path, with a folder from a variable, or in a quoted $(...);
 *   - `cd docs/reports && cat bots*`. Wildcards are checked from the folder in which the command starts;
 *   - `node --env-file=PATH`, and the names in a listing with the encoding hex, base64 or base64url;
 *   - commands typed in a terminal without node. They never meet this file and leave no access log;
 *   - a hard link to a protected file made earlier, because nothing in its name or path shows it;
 *   - native add-ons, `node --expose-internals`, or a redirection such as `< file` in the calling shell;
 *   - a second checkout, except for the names in NAME_RULES and PAIR_RULES below.
 *
 * The kernel profile smart-viability-guard.sb adds the contents of the files for every program, but not the
 * names in a listing. See docs/reports/smart-viability/holdout-boundary.md for its limits and for the reasons
 * behind the protected locations.
 */
import childProcess from 'node:child_process';
import dgram from 'node:dgram';
import dns from 'node:dns';
import fs from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import { basename, delimiter, dirname, isAbsolute, join, matchesGlob, parse, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import workerThreads from 'node:worker_threads';

const MARK = Symbol.for('smart-viability-guard');
const SELF = pathToFileURL(fileURLToPath(import.meta.url)).href;
const REPO = fileURLToPath(new URL('../../', import.meta.url)).replace(/[/\\]+$/, '');
// Captured before patching. Path checks use only these two calls, and only on paths already cleared.
const { lstatSync, readlinkSync, appendFileSync } = fs;

/** Raised before any protected access. The message names the rule and never describes the target. */
class SmartGuardError extends Error {
  constructor(operation, reason) {
    super(`Smart guard refused ${operation}: ${reason}`);
    this.name = 'SmartGuardError';
    this.code = 'ERR_SMART_GUARD';
  }
}

/** Fold like the macOS file system: canonical decomposition, full case folding and no invisible characters. */
const fold = (text) =>
  text
    .normalize('NFD')
    .toUpperCase()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '');

/** Folded components. The macOS data volume firmlink names the same files as the root volume. */
function parts(path) {
  const list = fold(path)
    .split(/[/\\]+/)
    .filter(Boolean);
  return list[0] === 'system' && list[1] === 'volumes' && list[2] === 'data' ? list.slice(3) : list;
}

const TRIAL =
  'smart-(?:eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty(?:-[a-z]+)?)';
const RECORD = 'bots-smart-v(?:1[1-9]|[2-9]\\d)-|bots-smart-v\\d+-forward-';
const TOKENS = new RegExp(
  `holdout|frozen-source|${RECORD}|output/${TRIAL}|smart-validation-v22|bots-super-smart-forward\\.md`
);
/** Rules on names, so a second checkout, archive copy or snapshot of the same files is covered as well. */
const NAME_RULES = [
  [/holdout/, 'a name containing "holdout"'],
  [/^frozen-source$/, 'the frozen source of a sealed forward trial'],
  [new RegExp(`^(?:${RECORD})`), 'a record of a forward trial or of closes after the development cutoff'],
  [/^bots-super-smart-forward\.md$/, 'forward trial instructions'],
];
const PAIR_RULES = [
  ['output', new RegExp(`^${TRIAL}$`), 'a sealed forward trial'],
  ['reports', /^smart-validation-v22$/, 'the validation study next to the holdout'],
];

/** Resolve the parents of a protected root without touching the root itself. */
function physicalRoot(path) {
  const parent = dirname(path);
  return parent === path
    ? path
    : join(
        walk(parent, () => {}),
        basename(path)
      );
}

/** Follow links one component at a time. `check` sees every prefix before it is touched. */
function walk(path, check) {
  const { root } = parse(path);
  let queue = path.slice(root.length).split(sep).filter(Boolean);
  let current = root;
  let links = 0;
  let exists = true;
  while (queue.length) {
    const name = queue.shift();
    if (name === '.') continue;
    if (name === '..') {
      current = dirname(current);
      continue;
    }
    const next = join(current, name);
    check(next);
    let target;
    if (exists) {
      try {
        const info = lstatSync(next, { throwIfNoEntry: false });
        if (!info) exists = false;
        else if (info.isSymbolicLink()) target = readlinkSync(next);
      } catch {
        // The kernel will refuse the same path. Keep checking the remaining names lexically.
        exists = false;
      }
    }
    if (target === undefined) {
      current = next;
      continue;
    }
    if (++links > 40) throw new SmartGuardError('path resolution', 'too many symbolic links');
    if (isAbsolute(target)) current = parse(target).root;
    queue = [
      ...target
        .slice(isAbsolute(target) ? current.length : 0)
        .split(sep)
        .filter(Boolean),
      ...queue,
    ];
  }
  return current;
}

const extra = (process.env.SMART_GUARD_DENY ?? '')
  .split(delimiter)
  .filter(Boolean)
  .map((path) => {
    if (!isAbsolute(path)) throw new SmartGuardError('startup', 'SMART_GUARD_DENY needs absolute paths');
    return resolve(path);
  });
/** Whole trees. `output` holds only trial captures and archives and no development input. */
const ROOTS = [join(REPO, 'output'), ...extra].flatMap((path) =>
  [...new Set([path, physicalRoot(path)])].map((root) => ({
    root: parts(root),
    reason: 'a protected directory or file',
  }))
);
/** Parents that hold protected entries. Never walk down from one of these or from a directory above them. */
const PARENTS = [join(REPO, 'docs/reports'), ...[join(REPO, 'output'), ...extra].map((path) => dirname(path))]
  .flatMap((path) => [path, walk(path, () => {})])
  .map(parts);
const startsWith = (list, prefix) => prefix.length <= list.length && prefix.every((name, i) => name === list[i]);

/** Purely lexical. Returns the reason why a normalized absolute path is protected, or undefined. */
function lexicalReason(path) {
  const list = parts(path);
  if (list[0] === '.vol') return 'inode paths cannot be checked';
  for (const { root, reason } of ROOTS) if (startsWith(list, root)) return reason;
  for (const [i, name] of list.entries()) {
    for (const [rule, reason] of NAME_RULES) if (rule.test(name)) return reason;
    for (const [parent, rule, reason] of PAIR_RULES) if (list[i - 1] === parent && rule.test(name)) return reason;
  }
  return undefined;
}
const containsProtected = (path) => {
  const list = parts(path);
  return PARENTS.some((parent) => startsWith(parent, list));
};

/** Turn any accepted path argument into an absolute string without touching the file system. */
function absolute(input, operation, cwd = process.cwd()) {
  let path = input;
  if (path instanceof URL || (path && typeof path === 'object' && typeof path.href === 'string' && path.protocol)) {
    path = fileURLToPath(path);
  } else if (ArrayBuffer.isView(path)) {
    const bytes = Buffer.from(path.buffer, path.byteOffset, path.byteLength);
    path = bytes.toString('utf8');
    if (!Buffer.from(path, 'utf8').equals(bytes)) throw new SmartGuardError(operation, 'the path is not valid UTF-8');
  }
  if (typeof path !== 'string') return undefined;
  return isAbsolute(path) ? path : cwd + sep + path;
}

/** Clear a path lexically, then through every symbolic link. Returns the physical path. */
function clear(input, operation, cwd) {
  const path = absolute(input, operation, cwd);
  if (path === undefined || path.includes('\0')) return undefined;
  const check = (candidate) => {
    const reason = lexicalReason(candidate);
    if (reason) throw new SmartGuardError(operation, reason);
  };
  check(resolve(path));
  return walk(path, check);
}

const logFile = process.env.SMART_GUARD_LOG && resolve(process.env.SMART_GUARD_LOG);
if (logFile) clear(logFile, 'access log');
const logged = new Set();
/** Record a cleared read once per process. */
function record(path) {
  if (!logFile || path === undefined || path === logFile || logged.has(path)) return;
  logged.add(path);
  appendFileSync(logFile, path + '\n');
}

/** Refuse operations that would walk from a parent directory into a protected tree. */
function clearTree(path, operation) {
  if (path !== undefined && containsProtected(path)) {
    throw new SmartGuardError(operation, 'the directory contains protected entries. Name the files you need');
  }
}

// Descriptors opened after this preload were checked by open. Only stdio predates it.
const descriptors = new Set([0, 1, 2]);
function clearDescriptor(fd, operation) {
  if (typeof fd === 'number' && !descriptors.has(fd)) {
    throw new SmartGuardError(operation, 'the file descriptor was not opened under the guard');
  }
}

const PATH_ONE =
  'access appendFile chown chmod createReadStream createWriteStream exists lchown lchmod lstat lutimes mkdir mkdtemp mkdtempDisposable mkstemp open openAsBlob opendir readFile readdir readlink realpath rm rmdir stat statfs truncate unlink unwatchFile utimes watch watchFile writeFile'.split(
    ' '
  );
const PATH_TWO = 'copyFile cp link rename symlink'.split(' ');
const DESCRIPTOR = 'fstat read readv'.split(' ');
const PLAIN =
  'close fchmod fchown fdatasync fsync ftruncate futimes write writev _toUnixTimestamp Dirent Stats ReadStream WriteStream FileReadStream FileWriteStream Utf8Stream Dir glob'.split(
    ' '
  );
const READS = new Set('copyFile cp createReadStream open openAsBlob opendir readFile readdir'.split(' '));

/** Check the arguments of one fs call. Returns the physical path of the first argument. */
function clearCall(base, args) {
  const operation = 'fs.' + base;
  const options = args.find((arg, i) => i > 0 && arg && typeof arg === 'object' && !ArrayBuffer.isView(arg));
  if (DESCRIPTOR.includes(base)) return void clearDescriptor(args[0], operation);
  if (typeof args[0] === 'number') return void clearDescriptor(args[0], operation);
  if (base === 'createReadStream' && options?.fd !== undefined && options.fd !== null) {
    return void clearDescriptor(typeof options.fd === 'number' ? options.fd : options.fd.fd, operation);
  }
  const device = typeof args[0] === 'string' && /^\/dev\/fd\/(\d+)$/.exec(args[0]);
  if (device) clearDescriptor(Number(device[1]), operation);
  let path;
  if (base === 'symlink') {
    const link = clear(args[1], operation);
    const target = absolute(args[0], operation, link === undefined ? undefined : dirname(link));
    clear(target, operation);
    return undefined;
  }
  if (args[0] !== undefined) path = clear(args[0], operation);
  if (!PATH_ONE.includes(base) && args[1] !== undefined) clear(args[1], operation);
  if (base === 'rename' || base === 'opendir' || base === 'watch' || (options?.recursive && base !== 'mkdir')) {
    clearTree(path, operation);
  }
  if (base === 'cp' && options?.recursive && options.dereference) {
    throw new SmartGuardError(operation, 'a recursive copy that follows links cannot be checked');
  }
  if (READS.has(base)) record(path);
  return path;
}

/** Omit protected names from a listing. Entries are strings, Buffers or Dirent objects. */
function visible(entries, directory) {
  if (directory === undefined || !Array.isArray(entries)) return entries;
  return entries.filter((entry) => {
    const named = entry && typeof entry === 'object' && !ArrayBuffer.isView(entry);
    const name = String(named ? entry.name : entry);
    const inside = lexicalReason(join(directory, name));
    return !inside && !(named && entry.parentPath && lexicalReason(resolve(String(entry.parentPath), name)));
  });
}

/** Check glob patterns by the directory in front of their first wildcard. */
function clearGlob(pattern, options) {
  const cwd = clear(options?.cwd ?? process.cwd(), 'fs.glob');
  for (const item of Array.isArray(pattern) ? pattern : [pattern]) {
    const names = String(item).split(/[/\\]/);
    const at = names.findIndex((name) => /[*?[\]{}()!+@]/.test(name));
    if (at >= 0 && names.slice(at).includes('..')) throw new SmartGuardError('fs.glob', '".." after a wildcard');
    const base = clear(
      names.slice(0, at < 0 ? undefined : at).join('/') || (isAbsolute(item) ? '/' : '.'),
      'fs.glob',
      cwd
    );
    if (at >= 0) clearTree(base, 'fs.glob');
  }
}

/** Keep names, arity and symbols such as promisify.custom, which must not lead back to the unguarded original. */
function dress(wrapper, original, adapt) {
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(original))) {
    if (key !== 'prototype' && key !== 'native') Object.defineProperty(wrapper, key, descriptor);
  }
  for (const symbol of Object.getOwnPropertySymbols(original)) {
    const value = original[symbol];
    Object.defineProperty(wrapper, symbol, {
      configurable: true,
      // A promisified function refers to itself.
      value: symbol !== promisify.custom ? value : value === original ? wrapper : adapt(value),
    });
  }
  if (typeof original.native === 'function') wrapper.native = adapt(original.native);
  return wrapper;
}

const replace = (holder, name, value) =>
  Object.defineProperty(holder, name, { configurable: true, enumerable: true, writable: true, value });

/** Wrap the callback and synchronous API, or the promise API when `promised` is set. */
function guardFs(holder, promised) {
  for (const name of Object.keys(holder)) {
    const original = holder[name];
    if (typeof original !== 'function') continue;
    const base = name.replace(/Sync$/, '');
    if (base === 'glob') {
      replace(
        holder,
        name,
        dress(
          function (pattern, options, ...rest) {
            clearGlob(pattern, typeof options === 'function' ? undefined : options);
            return Reflect.apply(original, this, [pattern, options, ...rest].slice(0, Math.max(1, arguments.length)));
          },
          original,
          (value) => value
        )
      );
      continue;
    }
    if (base === 'close') {
      replace(
        holder,
        name,
        dress(
          function (fd, ...rest) {
            if (fd > 2) descriptors.delete(fd);
            return Reflect.apply(original, this, [fd, ...rest]);
          },
          original,
          (value) => value
        )
      );
      continue;
    }
    if (PLAIN.includes(base)) continue;
    // Unknown functions of a later Node release fall through to a check of both leading arguments.
    const adapt = (target) =>
      dress(
        function (...args) {
          let path;
          try {
            path = clearCall(base, args);
          } catch (error) {
            if (promised && base !== 'watch') return Promise.reject(error);
            throw error;
          }
          const finish = (value) => {
            if (base === 'readdir') return visible(value, path);
            if (base === 'open' || base === 'mkstemp') {
              const fd = typeof value === 'number' ? value : value?.fd;
              if (typeof fd === 'number') descriptors.add(fd);
            }
            return value;
          };
          const last = args.length - 1;
          if (!promised && typeof args[last] === 'function' && !/^(un)?watch/.test(base)) {
            const callback = args[last];
            args[last] = function (error, value, ...rest) {
              return Reflect.apply(callback, this, arguments.length < 2 ? [error] : [error, finish(value), ...rest]);
            };
          }
          const result = Reflect.apply(target, this, args);
          return result instanceof Promise ? result.then(finish) : finish(result);
        },
        target,
        adapt
      );
    replace(holder, name, adapt(original));
  }
}

/** Built-in modules that open files through native code of their own. No research module needs them. */
function clearBuiltin(id, operation) {
  if (/^(node:(sqlite|wasi|ffi)|wasi)$/.test(String(id))) {
    throw new SmartGuardError(operation, 'this built-in module opens files without node:fs');
  }
}

/** The bindings below node:fs and node:child_process skip every check above. Keep only inert ones reachable. */
function guardInternals() {
  const INERT = new Set('buffer config constants http_parser icu natives os url util uv zlib'.split(' '));
  const { binding, getBuiltinModule } = process;
  const refuse = (operation, reason) => () => {
    throw new SmartGuardError(operation, reason);
  };
  replace(process, 'binding', (name) => {
    if (INERT.has(name)) return Reflect.apply(binding, process, [name]);
    return refuse('process.binding', 'internal bindings bypass the path checks')();
  });
  replace(process, '_linkedBinding', refuse('process._linkedBinding', 'internal bindings bypass the path checks'));
  if (process.execve) replace(process, 'execve', refuse('process.execve', 'it would replace this guarded process'));
  replace(process, 'getBuiltinModule', (id) => {
    clearBuiltin(id, 'process.getBuiltinModule');
    return Reflect.apply(getBuiltinModule, process, [id]);
  });
}

/** Resolve a module specifier far enough to check it before the loader touches the disk. */
function clearModule(specifier, parent, operation) {
  if (specifier.startsWith('file:')) return clear(new URL(specifier), operation);
  if (isAbsolute(specifier)) return clear(specifier, operation);
  if (!/^\.{1,2}(\/|$)/.test(specifier)) return undefined;
  const base = parent?.startsWith('file:') ? dirname(fileURLToPath(parent)) : process.cwd();
  return clear(resolve(base, specifier.replace(/[?#].*$/, '')), operation);
}

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|::1|0:0:0:0:0:0:0:1|::ffff:127(\.\d{1,3}){3})$/i;
/** Only this machine. An absent host means localhost to node:net. */
function clearHost(host, operation) {
  if (host === undefined || host === null || host === '') return;
  if (!LOOPBACK.test(String(host).replace(/^\[|\]$/g, ''))) {
    throw new SmartGuardError(operation, 'outbound network access is disabled for research runs');
  }
}

function guardNetwork() {
  const { connect } = net.Socket.prototype;
  net.Socket.prototype.connect = function (...args) {
    // net.connect passes one normalized [options, callback] array.
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    if (first && typeof first === 'object') {
      if (first.path) clear(first.path, 'socket');
      else clearHost(first.host, 'socket');
    } else if (typeof first === 'string' && !/^\d+$/.test(first)) clear(first, 'socket');
    else if (typeof args[1] === 'string') clearHost(args[1], 'socket');
    return Reflect.apply(connect, this, args);
  };
  for (const name of ['send', 'connect']) {
    const original = dgram.Socket.prototype[name];
    dgram.Socket.prototype[name] = function (...args) {
      for (const value of args.slice(1)) if (typeof value === 'string') clearHost(value, 'datagram');
      return Reflect.apply(original, this, args);
    };
  }
  const names = Object.keys(dns).filter((name) => /^(lookup|resolve|reverse)/.test(name));
  for (const holder of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype]) {
    for (const name of names) {
      const original = holder[name];
      if (typeof original !== 'function') continue;
      const adapt = (target) =>
        dress(
          function (host, ...rest) {
            if (name === 'lookup') clearHost(host, 'dns.lookup');
            else throw new SmartGuardError('dns.' + name, 'outbound network access is disabled for research runs');
            return Reflect.apply(target, this, [host, ...rest]);
          },
          target,
          adapt
        );
      replace(holder, name, adapt(original));
    }
  }
  const { fetch } = globalThis;
  replace(globalThis, 'fetch', async function (input, init) {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (!['data:', 'blob:'].includes(url.protocol)) clearHost(url.hostname, 'fetch');
    return fetch(input, init);
  });
  for (const name of ['WebSocket', 'EventSource']) {
    // Both are lazy accessors in Node. Resolve them only on use to keep startup fast.
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    if (!descriptor) continue;
    let guarded;
    let assigned;
    Object.defineProperty(globalThis, name, {
      configurable: true,
      enumerable: descriptor.enumerable,
      get() {
        if (assigned) return assigned.value;
        const original = descriptor.get ? Reflect.apply(descriptor.get, globalThis, []) : descriptor.value;
        guarded ??=
          original &&
          new Proxy(original, {
            construct(target, args, newTarget) {
              clearHost(new URL(args[0]).hostname, name);
              return Reflect.construct(target, args, newTarget);
            },
          });
        return guarded;
      },
      // Test environments install their own class. Its connections still end in a guarded socket.
      set(value) {
        assigned = { value };
      },
    });
  }
}

const SHELL = /^(ba|z|da|k|c|tc|fi)?sh$/;
const NETWORK_TOOLS = /^(curl|wget|ssh|scp|sftp|rsync|nc|ncat|netcat|telnet|ftp|aria2c|http|https)$/;
const OWN_FLAG = /--import(?:=|\s+)(?:"[^"]*smart-viability-guard\.mjs"|\S*smart-viability-guard\.mjs)/g;
/** An absolute guard first, so a child in another directory still finds it. */
const nodeOptions = (value = '') => [`--import=${SELF}`, value.replace(OWN_FLAG, '').trim()].filter(Boolean).join(' ');

/** Pass the guard and its settings to a child, even when the caller supplies a fresh environment. */
function childEnvironment(env) {
  const next = { ...env, NODE_OPTIONS: nodeOptions(env.NODE_OPTIONS) };
  if (extra.length) {
    next.SMART_GUARD_DENY = [...new Set([...extra, ...(env.SMART_GUARD_DENY ?? '').split(delimiter)])]
      .filter(Boolean)
      .join(delimiter);
  }
  if (logFile) next.SMART_GUARD_LOG = logFile;
  return next;
}

/** Other programs are not guarded from the inside, so refuse command lines that name protected files or the network. */
function clearCommand(words, cwd, operation) {
  for (const word of words) {
    if (TOKENS.test(fold(word))) throw new SmartGuardError(operation, 'the command names a protected location');
    if (NETWORK_TOOLS.test(basename(word))) throw new SmartGuardError(operation, 'network tools are disabled');
    for (const part of [word, word.slice(word.indexOf('=') + 1)]) {
      if (part && part.length < 1024 && !/[\n\0]/.test(part)) clear(part, operation, cwd);
    }
  }
}

const REPORTS = parts(join(REPO, 'docs/reports'));
/** A wildcard expands inside the shell, where nothing is checked. Refuse one that would match a protected entry. */
function clearWildcard(word, cwd, operation) {
  const names = word.split('/');
  const at = names.findIndex((name) => /[*?[{]/.test(name));
  if (at < 0) return;
  const base = parts(clear(names.slice(0, at).join('/') || (isAbsolute(word) ? '/' : '.'), operation, cwd));
  for (const target of [REPORTS, ...ROOTS.map(({ root }) => root)]) {
    if (!startsWith(target, base)) continue;
    const next = target[base.length];
    if (next === undefined || names[at].includes('**') || matchesGlob(next, fold(names[at]))) {
      throw new SmartGuardError(operation, 'a wildcard would match protected entries. Name the files you need');
    }
  }
}

/**
 * Programs that walk folders by themselves.
 *   walks     option that makes the program do so. Absent when it always does
 *   valued    options whose value is the next word
 *   pattern   options that take the place of the search pattern, which is otherwise the first operand
 *   implicit  it walks the current folder when no folder is named
 *   target    the last operand is where the program writes
 */
const WALKERS = [
  {
    names: /^g?[ef]?grep$/,
    walks: /^(-[^-efmABCdD]*[rR]|--(dereference-)?recursive$|--directories=recurse$)/,
    valued:
      /^(-[^-efmABCdD]*[efmABCdD]|--(regexp|file|include|exclude|exclude-dir|exclude-from|max-count|after-context|before-context))$/,
    pattern: /^(-[^-efmABCdD]*[ef]|--(regexp|file)(=|$))/,
    implicit: true,
  },
  {
    names: /^rg$/,
    valued:
      /^(-[^-]*[efgtTmABCjMrEd]|--(regexp|file|glob|iglob|type|type-not|max-count|max-depth|after-context|before-context|context|replace|sort|sortr|threads|encoding|ignore-file))$/,
    pattern: /^(-[^-]*[ef]|--(regexp|file)(=|$)|--files$)/,
  },
  { names: /^g?cp$/, walks: /^(-[^-]*[rRa]|--(recursive|archive)$)/, target: true },
  { names: /^ditto$/, target: true },
  { names: /^(rm|diff|zip)$/, walks: /^(-[^-]*[rR]|--recursive$)/ },
  { names: /^ls$/, walks: /^(-[^-]*R|--recursive$)/, implicit: true },
  { names: /^(chmod|chown|chgrp)$/, walks: /^(-[^-]*R|--recursive$)/ },
];

/** Folders that find reads. Its expression starts at the first word with a dash, a bracket or an exclamation mark. */
function findFolders(args) {
  const first = args.findIndex((arg) => !/^-[HLPEXdsx]+$/.test(arg));
  const words = first < 0 ? [] : args.slice(first);
  const end = words.findIndex((word) => /^[-(!]/.test(word));
  const folders = end < 0 ? words : words.slice(0, end);
  return folders.length ? folders : ['.'];
}

/** Folders that tar packs. Extracting or listing an archive walks nothing. -C moves the names that follow it. */
function tarFolders(args) {
  if (
    !args.some((arg, i) =>
      (i ? /^(-[^-]*[cru]|--(create|append|update)$)/ : /^(-?[^-]*[cru]|--(create|append|update)$)/).test(arg)
    )
  ) {
    return [];
  }
  const folders = [];
  let base = '';
  for (let i = 0; i < args.length; i++) {
    const moved = /^(?:-C|--directory=?)(.*)$/.exec(args[i]);
    if (moved) base = (moved[1] || (args[++i] ?? '.')) + '/';
    else if (/^(-[^-]*[XT]|--(exclude|exclude-from|files-from))$/.test(args[i])) i++;
    else if (!args[i].startsWith('-')) folders.push(isAbsolute(args[i]) ? args[i] : base + args[i]);
  }
  return folders;
}

/** Folders that a program walks, as written on its command line. `fed` means that xargs adds the names. */
function walkedFolders(name, args, fed) {
  if (/^g?find$/.test(name)) return findFolders(args);
  if (/^(g|bsd)?tar$/.test(name)) return tarFolders(args);
  const walker = WALKERS.find(({ names }) => names.test(name));
  if (!walker || (walker.walks && !args.some((arg) => walker.walks.test(arg)))) return [];
  const folders = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--') {
      folders.push(...args.slice(i + 1));
      break;
    }
    if (walker.valued?.test(args[i])) i++;
    else if (!args[i].startsWith('-')) folders.push(args[i]);
  }
  if (walker.pattern && !args.some((arg) => walker.pattern.test(arg))) folders.shift();
  if (walker.target) folders.pop();
  const implicit = walker.implicit || args.includes('--files');
  return folders.length || !implicit || fed ? folders : ['.'];
}

const WORD = String.raw`(?:\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"|[^\s;|&()<>\x60'"\\])+`;
const SHELL_TOKEN = new RegExp(String.raw`\d*&?[<>][<>&|]*[ \t]*(?:${WORD})?|([;|&()\x60\n]+)|(${WORD})`, 'g');
/** Commands in a shell text, as words without quotes. Brackets stand alone. Redirections are left out. */
function shellCommands(text) {
  const commands = [[]];
  for (const [, operators, word] of text.replaceAll('\\\n', '').matchAll(SHELL_TOKEN)) {
    if (operators) for (const mark of operators) commands.push(...('()'.includes(mark) ? [[mark], []] : [[]]));
    if (word) {
      commands
        .at(-1)
        .push(
          word.replace(
            /'([^']*)'|"((?:\\[\s\S]|[^"\\])*)"|\\([\s\S])/g,
            (_, single, double, escaped) => single ?? double?.replace(/\\(["\\$`])/g, '$1') ?? escaped
          )
        );
    }
  }
  return commands;
}

const STARTER = /^(env|command|exec|time|nice|nohup|sudo|xargs|if|then|elif|else|while|until|do|!|\{)$/;
/** Refuse a search, copy or archive that starts at a folder above protected entries. */
function clearWalks(commands, cwd, operation) {
  // The folder that a `cd` leads to, or undefined when a variable decides it.
  let folder = cwd;
  const outer = [];
  for (const command of commands) {
    const words = [...command];
    let started = false;
    let fed = false;
    // Step over assignments and over programs that only start another one.
    while (
      words.length &&
      (/^\w+=/.test(words[0]) || STARTER.test(basename(words[0])) || (started && /^-/.test(words[0])))
    ) {
      const word = words.shift();
      if (STARTER.test(basename(word))) started = true;
      if (basename(word) === 'xargs') fed = true;
      if (started && /^-[unCIPL]$/.test(word)) words.shift();
      if (/^-[vV]$/.test(word)) words.length = 0;
    }
    const [file, ...args] = words;
    if (file === undefined) continue;
    const name = basename(file);
    if (name === '(') outer.push(folder);
    else if (name === ')') folder = outer.length ? outer.pop() : folder;
    else if (name === 'cd' || name === 'pushd') {
      const next = args.find((arg) => !arg.startsWith('-'));
      const known = next !== undefined && !/[$~`]/.test(next) && (folder !== undefined || isAbsolute(next));
      folder = known ? clear(next, operation, folder) : undefined;
    } else if (SHELL.test(name)) {
      for (const text of args) clearWalks(shellCommands(text), folder, operation);
    } else {
      for (const path of walkedFolders(name, args, fed)) {
        if (folder !== undefined || isAbsolute(path)) clearTree(clear(path, operation, folder), operation);
      }
    }
  }
}

/** Check a program and its arguments. The text of a shell command is split into words first. */
function clearProgram(file, args, shell, cwd, operation) {
  if (shell || SHELL.test(basename(file))) {
    const text = [file, ...args].join(' ');
    if (/\bNODE_OPTIONS\b/.test(text) && !text.includes(basename(SELF))) {
      throw new SmartGuardError(operation, 'the command replaces NODE_OPTIONS, which carries this guard');
    }
    const words = text.split(/[\s'"`;|&<>()$]+/).filter(Boolean);
    clearCommand(words, cwd, operation);
    for (const word of words) clearWildcard(word, cwd, operation);
  } else if (!isNode(file)) clearCommand([file, ...args], cwd, operation);
  clearWalks(shell ? shellCommands([file, ...args].join(' ')) : [[file, ...args]], cwd, operation);
}

const isNode = (command) => command === process.execPath || /^node(\.exe)?$/.test(basename(command));

function guardChildren() {
  for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
    const original = childProcess[name];
    const prepare = (input) => {
      const operation = 'child_process.' + name;
      const args = [...input];
      const callback = typeof args.at(-1) === 'function' ? [args.pop()] : [];
      while (args.length > 1 && (args.at(-1) === undefined || args.at(-1) === null)) args.pop();
      const last = args.at(-1);
      const given = args.length > 1 && last && typeof last === 'object' && !Array.isArray(last) ? args.pop() : {};
      const cwd = given.cwd === undefined ? process.cwd() : clear(given.cwd, operation);
      const shell = name === 'exec' || name === 'execSync' || given.shell;
      const list = Array.isArray(args[1]) ? args[1].map(String) : [];
      if (name !== 'fork') clearProgram(String(args[0]), list, shell, cwd, operation);
      return [...args, { ...given, env: childEnvironment(given.env ?? process.env) }, ...callback];
    };
    const adapt = (target) =>
      dress(
        function (...args) {
          return Reflect.apply(target, this, prepare(args));
        },
        target,
        adapt
      );
    replace(childProcess, name, adapt(original));
  }
  // Every asynchronous child ends here, also from node:cluster, node:test or `new ChildProcess()`.
  const { prototype } = childProcess.ChildProcess;
  const { spawn } = prototype;
  prototype.spawn = function (options) {
    if (options && typeof options === 'object') {
      const operation = 'ChildProcess.spawn';
      const cwd = options.cwd ? clear(options.cwd, operation) : process.cwd();
      const args = Array.isArray(options.args) ? options.args.map(String) : [];
      clearProgram(String(options.file), args, false, cwd, operation);
      const pairs = Array.isArray(options.envPairs) ? options.envPairs.map(String) : [];
      const env = Object.fromEntries(
        pairs.map((pair) => [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)])
      );
      options.envPairs = Object.entries(childEnvironment(env)).map((pair) => pair.join('='));
    }
    return Reflect.apply(spawn, this, [options]);
  };
  const { Worker } = workerThreads;
  // A proxy, not a subclass, whose prototype would be the unguarded class.
  const Guarded = new Proxy(Worker, {
    construct(target, [file, options = {}], newTarget) {
      let entry = file;
      if (options.eval) {
        // Inline code starts before --import preloads finish, so load the guard from the code itself.
        entry = /^\s*(import|export)\b/m.test(file)
          ? `import ${JSON.stringify(SELF)};\n${file}`
          : `process.getBuiltinModule('module').createRequire(${JSON.stringify(SELF)})(${JSON.stringify(fileURLToPath(SELF))});\n${file}`;
      } else clear(typeof file === 'string' ? resolve(file) : file, 'worker');
      const next = { ...options };
      if (options.execArgv) next.execArgv = [`--import=${SELF}`, ...options.execArgv];
      if (options.env && options.env !== workerThreads.SHARE_ENV) next.env = childEnvironment(options.env);
      return Reflect.construct(target, [entry, next], newTarget);
    },
  });
  Object.defineProperty(Worker.prototype, 'constructor', { configurable: true, writable: true, value: Guarded });
  replace(workerThreads, 'Worker', Guarded);
}

if (!globalThis[MARK]) {
  guardFs(fs.promises, true);
  guardFs(fs, false);
  const { chdir, loadEnvFile } = process;
  if (workerThreads.isMainThread) {
    process.chdir = (path) => {
      clear(path, 'process.chdir');
      return chdir(path);
    };
  }
  if (loadEnvFile) {
    process.loadEnvFile = (path = '.env') => {
      clear(path, 'process.loadEnvFile');
      return loadEnvFile(path);
    };
  }
  guardNetwork();
  guardChildren();
  guardInternals();
  // Imports and require calls read through internal bindings, so check them in the loader too.
  registerHooks({
    resolve(specifier, context, next) {
      clearBuiltin(specifier, 'module resolution');
      clearModule(specifier, context.parentURL, 'module resolution');
      const found = next(specifier, context);
      clearBuiltin(found.url, 'module resolution');
      if (found.url?.startsWith('file:')) clear(fileURLToPath(found.url), 'module resolution');
      return found;
    },
    load(url, context, next) {
      if (url.startsWith('file:')) record(clear(fileURLToPath(url), 'module load'));
      return next(url, context);
    },
  });
  process.env.NODE_OPTIONS = nodeOptions(process.env.NODE_OPTIONS);
  if (logFile) process.env.SMART_GUARD_LOG = logFile;
  const own = process.execArgv.findIndex((arg) => /smart-viability-guard\.mjs$/.test(arg));
  if (own >= 0) process.execArgv[own] = process.execArgv[own].startsWith('--import=') ? `--import=${SELF}` : SELF;
  Object.defineProperty(globalThis, MARK, {
    value: Object.freeze({
      version: 1,
      /** Reason why a path is protected, from its name alone. Undefined means the name is clear. */
      protectedReason: (path) => lexicalReason(resolve(path)),
    }),
  });
  syncBuiltinESMExports();
}
