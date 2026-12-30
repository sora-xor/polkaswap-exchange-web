/** Run the fixed historical comparison with node --import tsx scripts/bots/smart-anchor-ledger.ts NEW_DIRECTORY */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withOpportunityAudit } from './smart-opportunity-audit';
import type { OpportunityReplay } from './smart-opportunity-ledger';
import { withOpeningLedger } from './smart-opening-ledger';
import { verifyTrappedControls } from './smart-trapped-ledger';
import { recoveryAttribution } from './smart-recovery-attribution';
import { stressLifecycle } from './smart-recovery-lifecycle';
import { recoverySources, withRecoveryLedger } from './smart-recovery-ledger';
import { recoveryCalibration } from './smart-recovery-calibration';
import { anchorCriteria } from './smart-anchor-criteria';
import { anchorParticipation } from './smart-anchor-participation';
import { anchorValidation } from './smart-anchor-validation';
import { recoveryChecks, type InventoryRow } from './smart-recovery-checks';
import { openingTransitions } from './smart-opening-switch';
import { stressClocks } from './smart-continuation-clocks';

const root = 'src/features/bot-trading';
const pins: Record<string, string> = {
  'docs/reports/smart-recovery/summary.json': '44935e90cd0bf1dd1c498d02b9c7270b1b28230eca42c00e91ff260b1258b68b',
  'docs/reports/smart-recovery/grants.csv': '61b4f529ee018c77643c195737977fdc9505692e7204e7d94c99b15ab6b91ce4',
  'docs/reports/smart-recovery/inventory.csv': '82bbd80246f2f41b95411ed9fafd6046860abc9955059ca9939a106aa8c10582',
  'docs/reports/smart-recovery/fills.json': 'e97f906a08fbb5caf274160a4be0ae84594a6d8bb7fc698439aa73751159ce10',
  'docs/reports/smart-recovery/clocks.json': 'caabafb88c25c0163e7ae3c696b4af53b597719ceb86d8a789d10c0a330a5d68',
  'docs/reports/smart-recovery/transitions.json': '0d19f0b11bcfd9404694748fabd34f091cc77c88c0e744d2a73abb0fc823cf38',
  'docs/reports/smart-anchor/protocol.md': '0276acff9377106c19f7bfbd4425093483b4cba25a8df15974ca38d3e730215a',
  'scripts/bots/smart-recovery-calibration.ts': '959c4d1cedba434e5018a2450d57e775aa6704dd2d31cd2f15152a460080b784',
  'scripts/bots/smart-anchor-criteria.ts': 'ac8ea375d24004b07c50b39fbbb751b450db278d966d9c088bf4fe65a3f8afcc',
  'scripts/bots/smart-anchor-ledger.patch': '50746885a041ec86cc16e7ef6d6deb50ea004386fcb3411794cc05dfb5da17e4',
  'scripts/bots/smart-anchor-model.ts': 'aaa9aed62895278305bc5d29ee52dc466781548d4a891331109d075a18264c0f',
  'scripts/bots/smart-anchor-participation.ts': '40d245645d6371d5aa15a0f95dd0d3b56db8347d794d4fa238da5075aef60dda',
  'scripts/bots/smart-anchor-rule.ts': 'afc43c1885d16ddecc6ccf6943c9299f01081e81d5157f40b811251f5507ae1b',
  'scripts/bots/smart-anchor-validation.patch': '148f50bed06c01c4a68a6288b0e45bbe65a071cfa69d8618301a9f7ba0d7c882',
  'scripts/bots/smart-anchor-validation.ts': 'b0ce9681fd0a5e0aea43e0fa1b452b7b963bf64c1aa6506ef83c04d4394898af',
};

/** Add the new sources and evidence to the prior frozen input set. */
export function anchorSources() {
  const files = recoverySources();
  for (const path of [...Object.keys(pins), 'scripts/bots/smart-anchor-ledger.ts']) {
    const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
    if (pins[path]) assert.equal(digest, pins[path], 'Changed input ' + path);
    files[path] = digest;
  }
  const prev: Record<string, string> = JSON.parse(
    readFileSync('docs/reports/smart-recovery/summary.json', 'utf8')
  ).files;
  for (const [path, digest] of Object.entries(prev)) assert.equal(files[path], digest, 'Changed prior source ' + path);
  return files;
}

type Study = (
  run: OpportunityReplay,
  previous: OpportunityReplay,
  opening: OpportunityReplay
) => {
  csv: string;
  priorCsv: string;
  durations: InventoryRow[];
  priorDurations: InventoryRow[];
  openingDurations: InventoryRow[];
  openingCsv: string;
  traces: Array<
    Parameters<ReturnType<typeof withOpportunityAudit>['audit']>[0][number] &
      Parameters<typeof recoveryAttribution>[0][number] &
      Parameters<typeof recoveryCalibration>[0][number]
  >;
  summary: Record<string, unknown>;
};

const archive = (file: string) => readFileSync('docs/reports/smart-recovery/' + file, 'utf8');

/** Compare the complete paired calendar with both previous experiments. */
export function verifyAnchorControls(csv: string, previous: string, opening: string) {
  verifyTrappedControls(csv, opening);
  assert.equal(previous.replaceAll(',opportunity,', ',recovery,'), archive('grants.csv'));
}

/** Overlay the new decisions on the previous ledger in a private directory, preserving the prior studies. */
export function withAnchorLedger<T>(work: (run: OpportunityReplay, score: Study) => T) {
  const files = anchorSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-anchor-')));
  try {
    for (const file of readdirSync(root)) if (file.endsWith('.ts')) copyFileSync(join(root, file), join(dir, file));
    const studyFile = 'smart-cadence-study.ts';
    copyFileSync(join('scripts/bots', studyFile), join(dir, studyFile));
    for (const study of [
      'opportunity-study',
      'opportunity-ledger',
      'continuation-ledger',
      'speed-ledger',
      'opening-ledger',
      'trapped-ledger',
      'trapped-study',
      'recovery-ledger',
      'recovery-study',
      'anchor-ledger',
    ]) {
      const path = 'scripts/bots/smart-' + study + '.patch';
      const input = readFileSync(path);
      assert.equal(createHash('sha256').update(input).digest('hex'), files[path]);
      execFileSync('git', ['apply', '--whitespace=error', '-'], {
        cwd: dir,
        input,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { PATH: process.env.PATH, GIT_CEILING_DIRECTORIES: dir },
      });
    }
    const load = createRequire(import.meta.url);
    const run: OpportunityReplay = load(join(dir, 'quant-loop.ts')).replayQuantCandidate;
    assert.equal(typeof run, 'function');
    const score: Study = load(join(dir, studyFile)).runOpportunityStudy;
    assert.equal(typeof score, 'function');
    const value = work(run, score);
    assert.deepEqual(anchorSources(), files);
    return value;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Keep the original six activity checks against opening. Exclude the prior arm before using the old schema. */
export function anchorChecks(inventory: InventoryRow[], grants: string, openingCsv: string) {
  const adapted = inventory
    .filter((r) => r.arm === 'opening' || r.arm === 'anchor')
    .map((r) => (r.arm === 'anchor' ? { ...r, arm: 'recovery' } : r));
  const { criteria, results } = recoveryChecks(adapted, grants.replaceAll(',anchor,', ',recovery,'), openingCsv);
  return { criteria, results: results.map(({ recovery, ...rest }) => ({ ...rest, anchor: recovery })) };
}

/** Score one frozen experiment. Each previous policy runs with its own original engine. */
export function anchorStudy(dir: string) {
  const files = anchorSources();
  mkdirSync(dir);
  const data = withAnchorLedger((run, score) =>
    withRecoveryLedger((prior) =>
      withOpeningLedger((opening) => {
        const { collect, audit } = withOpportunityAudit(run);
        const { csv, priorCsv, openingCsv, traces, durations, priorDurations, openingDurations, summary } = score(
          collect,
          prior,
          opening
        );
        verifyAnchorControls(csv, priorCsv, openingCsv);
        const isControl = (r: InventoryRow) => r.arm === 'control';
        const controls = durations.filter(isControl);
        for (const set of [priorDurations, openingDurations]) assert.deepEqual(controls, set.filter(isControl));
        const inventory = [
          ...controls,
          ...[durations, priorDurations, openingDurations].flatMap((rows, i) =>
            rows.filter((r) => !isControl(r)).map((r) => ({ ...r, arm: ['anchor', 'recovery', 'opening'][i] }))
          ),
        ];
        const columns = Object.keys(inventory[0].metrics);
        const inventoryCsv =
          [
            ['startUtc', 'phase', 'scenario', 'arm', ...columns].join(),
            ...inventory.map((r) => {
              assert.deepEqual(Object.keys(r.metrics), columns);
              return [r.startUtc, r.phase, r.scenario, r.arm, ...Object.values(r.metrics)].join();
            }),
          ].join('\n') + '\n';
        const grants = csv.replaceAll(',opportunity,', ',anchor,');
        const checks = anchorChecks(inventory, grants, openingCsv.replaceAll(',opportunity,', ',opening,'));
        const participation = anchorParticipation(grants, inventory);
        const validation = anchorValidation(grants);
        const fills = traces.map((r) => ({ ...r, arm: r.arm === 'opportunity' ? 'anchor' : r.arm }));
        // Reuse the frozen paired audit, substituting its three arm names at the boundary.
        const adapted = fills.map((r) => (r.arm === 'anchor' ? { ...r, arm: 'recovery' } : r));
        const calibration = recoveryCalibration(adapted);
        assert(calibration.every((c) => c.allSizesPassed));
        const previous: Parameters<typeof recoveryAttribution>[0] = JSON.parse(archive('fills.json'));
        const attribution = recoveryAttribution([
          ...adapted,
          ...previous.filter((t) => t.arm === 'recovery').map((t) => ({ ...t, arm: 'trapped' })),
        ]).map((r) => ({ ...r, arm: r.arm === 'trapped' ? 'recovery' : r.arm === 'recovery' ? 'anchor' : r.arm }));
        const clocks = stressClocks(run);
        const { period, invert, sessions, ...mixed } = clocks.find((c) => c.period === 24 && !c.invert)!;
        assert(period === 24 && !invert && sessions.length === 14);
        assert.deepEqual(mixed, (summary.scenarios as { mixed: { primary: unknown } }).mixed.primary);
        return {
          grants,
          inventoryCsv,
          json: {
            summary: { files, ...summary },
            fills,
            audit: audit(traces),
            clocks,
            checks,
            calibration,
            participation,
            comparison: anchorCriteria(participation),
            validation,
            attribution,
            lifecycle: stressLifecycle(run).map((r) => ({ ...r, arm: r.arm === 'recovery' ? 'anchor' : r.arm })),
            transitions: openingTransitions(run).map(({ opening, firstFast, speed, ...rest }) => ({
              firstFast,
              ...Object.fromEntries(Object.entries(rest).map(([k, c]) => [k, { anchor: c.opening, speed: c.speed }])),
              anchor: opening,
              speed,
            })),
          },
        };
      })
    )
  );
  assert.deepEqual(anchorSources(), files);
  writeFileSync(join(dir, 'grants.csv'), data.grants, { flag: 'wx' });
  writeFileSync(join(dir, 'inventory.csv'), data.inventoryCsv, { flag: 'wx' });
  for (const [key, value] of Object.entries(data.json))
    writeFileSync(join(dir, key + '.json'), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected a new study directory');
  anchorStudy(process.argv[2]);
}
