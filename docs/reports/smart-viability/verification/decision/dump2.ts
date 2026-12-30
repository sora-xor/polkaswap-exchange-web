/* scratch: how the recorded "best exit" and the shipped rule behave, no new rule is scored */
import { writeFileSync } from 'node:fs';
import { cohortPanels } from '../../../../../scripts/bots/smart-cohort-panels';
import { primaryStarts } from '../../../../../scripts/bots/smart-fillprice-data';
import { approvedSessions } from '../../../../../scripts/bots/smart-hazard-outcomes';
import { policyHurdle, QUOTE_OFFSET, salePrice, saleFits } from '../../../../../scripts/bots/smart-hazard-paths';
import { settledClock } from '../../../../../scripts/bots/smart-continuation-rule';
import { units, xor, PRIOR } from '../../../../../scripts/bots/smart-validation-replay';
import { exitEdge, engineMinimum, EXPOSURES, gapAt, LAST, modelExit, modelsFor, movesBefore, programsFor, walkLot } from '../../../../../scripts/bots/smart-control-evidence';
import { readFileSync } from 'node:fs';
import { between } from '../../../../../scripts/bots/smart-control-model';
const D = process.argv[2];
const data = cohortPanels();
const starts = primaryStarts(data);
const sessions = approvedSessions(data.grants);
const lives = JSON.parse(readFileSync(D + '/lives.json', 'utf8'))['signed-floor'];
const inputs = JSON.parse(readFileSync('docs/reports/smart-control/summary.json', 'utf8')).inputs;
const out: unknown[] = [];
for (const r of lives) {
  const s = sessions.find((x) => x.startMs === r.startMs)!;
  const lot = { at: PRIOR + r.hour, last: LAST, gross: BigInt(r.gross), available: units('2'), ordinaryBps: s.ordinaryBps, launch: s.tape.pool(PRIOR) };
  const model = modelsFor(movesBefore(starts, r.startMs), inputs[r.startMs].fitted).fitted;
  const row: Record<string, unknown> = { startMs: r.startMs, hour: r.hour, gross: r.gross, gapAtBuy: gapAt(s.tape, lot.at).gap };
  for (const e of ['floor', 'limit'] as const) {
    const program = programsFor(s.tape, lot, model, 'fitted', 'zero', { exposure: EXPOSURES[e].next });
    const life = walkLot(s.tape, lot, modelExit(program), EXPOSURES[e]);
    const first = life.map((l) => l.attempts[0]).find(Boolean);
    row[e] = { lives: life.map((l) => ({ p: l.p, state: l.state, net: String(l.net), hours: l.ended - l.opened })) };
    if (first) {
      const left = LAST - first.hour;
      const edge = exitEdge(program, left);
      Object.assign(row[e] as object, { sellHour: first.hour - lot.at, left, out: xor(first.minimum), edgeReceipt: edge.receiptXor, edgeGap: edge.gap, gap: gapAt(s.tape, first.hour).gap });
      // First hour at which the receipt itself reaches the model's own lowest acceptable receipt.
      const held = life[0].held;
      let reach: number | null = null;
      for (let j = lot.at + 1; j < LAST; j++) {
        const pool = s.tape.pool(j);
        const x = exitEdge(program, LAST - j).receiptXor;
        if (saleFits(pool, held, 50) && x !== null && Number(salePrice(pool, held, 50, 50)) / 1e18 >= x) { reach = j - lot.at; break; }
      }
      Object.assign(row[e] as object, { receiptReachesEdgeAfter: reach });
    }
  }
  // Shipped hurdle with its signals against the README's signal-free column, one-minute purchase receipt.
  const quotedAt = s.tape.time(lot.at) + QUOTE_OFFSET, openedAt = quotedAt + 60_000;
  const history = settledClock(undefined, quotedAt, openedAt);
  const held = BigInt(r.lives[0].held);
  const hurdles: Record<string, unknown> = {};
  if (held) for (const age of [6, 12, 18, 24, 48, 72, 96]) {
    const j = lot.at + age;
    if (j >= LAST) continue;
    const pool = s.tape.pool(j), o = salePrice(pool, held, 50, 50);
    const t = policyHurdle(s.tape, lot, { hour: j, pool, held, out: o, depth: 50, failed: 0n }, { openedAt, history, purchaseMs: history.lastMs, lastReceipt: openedAt }, undefined);
    hurdles[age] = { withSignals: t ? xor(t.hurdle) : null, plain: xor(engineMinimum(lot.gross, LAST - j, age, 0, 60_000)), ...s.tape.signals(j) };
  }
  row.hurdles = hurdles;
  out.push(row);
}
writeFileSync(D + '/exitcheck.json', JSON.stringify(out));
