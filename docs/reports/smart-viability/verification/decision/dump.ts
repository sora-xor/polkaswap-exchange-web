/* scratch: development inputs for the third pass, read through the guard */
import { writeFileSync } from 'node:fs';
import { cohortPanels } from '../../../../../scripts/bots/smart-cohort-panels';
import { archive, grantTapes } from '../../../../../scripts/bots/smart-hazard-ledger';
import { approvedSessions, orderSizes, populationLives } from '../../../../../scripts/bots/smart-hazard-outcomes';
import { recordedOffers } from '../../../../../scripts/bots/smart-hazard-report';
import { SHIPPED } from '../../../../../scripts/bots/smart-hazard-paths';
import { minimumExitOutput } from '../../../../../src/features/bot-trading/quote-target';
const D = process.argv[2];
const txt = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? String(x) : x));
const data = cohortPanels();
const sessions = approvedSessions(data.grants);
const primary = data.grants.filter((g) => !g.phase);
writeFileSync(D + '/tapes.json', txt(primary.map((g) => ({ startMs: g.startMs, approved: g.check.rejection === undefined, t: g.market.timestamps, xs: g.market.xorReserves, ts: g.market.tokenReserves, bps: String(g.check.impactLimit) }))));
const sizes = orderSizes();
writeFileSync(D + '/sizes.json', txt(sizes));
const BASE = { haircut: 50, depth: 50, persistent: false } as const;
const off = recordedOffers(archive<any>('docs/reports/smart-affordable/replay.ndjson.gz').filter((r) => r.kind !== 'rolling'), sessions);
const out: Record<string, unknown> = {};
for (const e of ['floor', 'minute', 'limit', 'ceiling'] as const) {
  out['signed-' + e] = off.rows(SHIPPED[e] as any).filter((r) => r.signed).map((r) => ({ ...r, lives: r.lives.map(({ attempts, ...l }: any) => ({ ...l, attempts })) }));
  out['hours-' + e] = populationLives(sessions, sizes.middle, 'policy', SHIPPED[e] as any, BASE).map((r) => ({ startMs: r.startMs, hour: r.hour, lives: r.lives.map((l) => ({ p: l.p, state: l.state, net: l.net, marked: l.marked })) }));
}
writeFileSync(D + '/lives.json', txt(out));
const H = 3_600_000, F = 100020612589707326n;
const rows: unknown[] = [];
const q = sizes.middle;
for (const hours of [196]) for (let age = 1; age < hours; age++) for (const lag of [60_000, 414_000]) {
  const left = hours - age;
  rows.push({ age, left, lag, out: minimumExitOutput(q, F, F, 'smart-v22', (left + 1) * H - 450_000, age * H - lag, true, 0n, false, 3n * 10n ** 18n, false, false, false) });
}
writeFileSync(D + '/engine.json', txt(rows));
