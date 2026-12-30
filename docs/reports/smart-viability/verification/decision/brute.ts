import { writeFileSync } from 'node:fs';
import { cycleProgram, exitProgram, priceChain, reachProgram, bookAt, decide, holdProgram, robustChoice, requiredRetention, lotValue } from '../../../../../scripts/bots/smart-control-model';
import { engineMinimum } from '../../../../../scripts/bots/smart-control-evidence';
import { readFileSync } from 'node:fs';
const D = process.argv[2];
let seed = 20261222;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const W = 2n ** 40n, unit = 2n ** 34n; // 64 parts
const X = 10n ** 18n;
const rows = (n: number) => Array.from({ length: n }, () => {
  const from = int(0, n - 1), len = int(1, n - from);
  const w = Array.from({ length: len }, () => 0n);
  for (let s = 0; s < 64; s++) w[int(0, len - 1)] += unit;
  return { from, w };
});
const amount = (lo: number, hi: number) => BigInt(Math.round((lo + rnd() * (hi - lo)) * 1e6)) * 10n ** 12n;
const txt = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? String(x) : x));
const exits: unknown[] = [];
for (let c = 0; c < 240; c++) {
  const n = int(2, 3), hours = c % 5 === 0 ? 0 : int(1, n === 3 ? 2 : 3);
  const settled = Array.from({ length: n }, () => amount(0.2, 2));
  const signed = settled.map((v) => (rnd() < 0.15 ? null : v - amount(0, 0.05)));
  const base = {
    rows: rows(n), hours, signed, settled, final: Array.from({ length: n }, () => (rnd() < 0.5 ? 0n : amount(0, 1.5))),
    fee: rnd() < 0.2 ? 0n : amount(0, 0.3), exposure: [0, 0.25, 0.5, 1][int(0, 3)], loss: [0, 0, 0.25][int(0, 2)], lapse: [0, 0, 0.25][int(0, 2)], blocked: rnd() < 0.4,
    ...(rnd() < 0.5 && { charges: int(1, 2) }),
  };
  const flats = Array.from({ length: hours + 1 }, () => Array.from({ length: n }, () => amount(0, 0.4)));
  const useAfter = rnd() < 0.4;
  const e = exitProgram({ ...base, ...(useAfter && { after: (h: number) => flats[h] }) });
  exits.push({ ...base, flats: useAfter ? flats : null, value: e.value[hours][0] });
}
const cycles: unknown[] = [];
for (let c = 0; c < 160; c++) {
  const n = int(2, 4), hours = int(1, 4);
  const gaps = Array.from({ length: n }, (_, i) => -0.3 + i * (0.25 + rnd() * 0.3));
  const chain = { gaps, rows: rows(n) };
  const level = { x: amount(50, 200), t: amount(200, 1000) };
  const base = {
    size: amount(0.8, 3), costs: { haircut: (rnd() < 0.5 ? 50 : 25) as 25 | 50, depth: (rnd() < 0.5 ? 50 : 100) as 50 | 100 }, hours,
    unsold: (rnd() < 0.5 ? 'zero' : 'marked') as 'zero' | 'marked', repeat: rnd() < 0.7, fee: rnd() < 0.2 ? 0n : amount(0, 0.12),
    exposure: [0, 0.25, 0.5, 1][int(0, 3)], loss: [0, 0, 0.25][int(0, 2)], lapse: [0, 0, 0.25][int(0, 2)], blocked: rnd() < 0.3,
    ...(rnd() < 0.3 && { entryFrom: gaps[int(0, n - 1)] }),
  };
  const r = cycleProgram({ ...base, chain, level });
  cycles.push({ ...base, gaps, rows: chain.rows, level, books: gaps.map((g) => bookAt(level, g)), flat: r.flat[hours] });
}
// Walk with its own chain: is any purchase supported away from the edge?
const walks: unknown[] = [];
for (const sd24 of [0.05, 0.12, 0.25]) for (const update of [0.3, 0.6, 1]) for (const hours of [24, 200]) for (const unsold of ['zero', 'marked'] as const) {
  const chain = priceChain({ sd24, halfLife: null, update }, hours, 0, 1);
  const r = cycleProgram({ chain, level: { x: 85n * X, t: 420n * X }, size: X, costs: { haircut: 50, depth: 100 }, fee: 0n, exposure: 0.115, hours, unsold, repeat: true });
  const first = r.enter.slice(1).map((v) => v.indexOf(true)).filter((v) => v >= 0);
  const mart = chain.rows.map(({ from, w }, i) => w.reduce((s, p, k) => s + (Number(p) / 2 ** 40) * Math.exp(-chain.gaps[from + k] + chain.gaps[i]), 0));
  walks.push({ sd24, update, hours, unsold, points: chain.gaps.length, lowestEntryPoint: first.length ? Math.min(...first) : null, start: r.flat[hours][chain.gaps.findIndex((g) => Math.abs(g) < 1e-9)], driftAwayFromEdge: Math.max(...mart.slice(12, -12).map((v) => Math.abs(v - 1))), edgeDrift: mart.at(-1) });
}
// "Take the first offer that covers all costs": where does the goal program wait although the offer covers?
const t = JSON.parse(readFileSync('docs/reports/smart-control/summary.json', 'utf8')).thresholds.limit.typical;
const u = (s: string) => { const [a, b = ''] = s.split('.'); return BigInt(a + b.padEnd(18, '0')); };
const F = 100020612589707326n;
const goal: unknown[] = [];
for (const [name, halfLife] of [['7h', t.fitted], ['163h', 163], ['walk', null]] as const) for (const exposure of [0, 60 / 3600, 414 / 3600, 1]) {
  const p = holdProgram({ model: { ...t.moves, halfLife }, book: { x: u(t.book.x), t: u(t.book.t) }, gap: t.gap, size: u(t.size), costs: { haircut: 50, depth: 50 }, hours: 97, unsold: 'zero', fee: F, exposure, detail: 2 });
  const need = u(t.size) + F, charges = 4;
  const r = reachProgram({ ...p.offers, rows: p.chain.rows, hours: 96, fee: F, exposure, need, charges });
  const waits: unknown[] = [];
  for (const h of [1, 6, 24, 96]) for (let k = 0; k < charges; k++) {
    const covering = p.chain.gaps.map((g, i) => ({ g, i })).filter(({ i }) => p.offers.signed[i] !== null && p.offers.signed[i]! >= need + BigInt(k + 1) * F);
    const no = covering.filter(({ i }) => !r.sign[h][k][i]);
    if (no.length) waits.push({ h, k, covering: covering.length, waits: no.length, receipts: no.slice(-3).map(({ i }) => Number(p.offers.signed[i]) / 1e18) });
  }
  goal.push({ name, exposure, chance: r.chance[p.at], waits });
}
// Engine minima for all 77 purchases, 414 s receipt, no price signals.
const lots = JSON.parse(readFileSync(D + '/lives.json', 'utf8'))['signed-floor'];
const engine = lots.map((l: any) => ({ startMs: l.startMs, hour: l.hour, gross: l.gross, min: Array.from({ length: 335 - l.hour - 1 }, (_, h) => String(engineMinimum(BigInt(l.gross), h + 1, 335 - l.hour - (h + 1), 0, 414_000))) }));
writeFileSync(D + '/brute.json', txt({ exits, cycles, walks, goal }));
writeFileSync(D + '/engine77.json', txt(engine));
