/** Run the fixed historical comparison with node --import tsx scripts/bots/smart-timing-ledger.ts NEW_DIRECTORY */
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
import { anchorSources, withAnchorLedger, anchorChecks } from './smart-anchor-ledger';
import { recoveryCalibration } from './smart-recovery-calibration';
import { timingParticipation, timingCriteria, timingContrast } from './smart-timing-comparison';

import { timingValidation } from './smart-timing-validation';
import { type InventoryRow } from './smart-recovery-checks';
import { openingTransitions } from './smart-opening-switch';
import { stressClocks } from './smart-continuation-clocks';

const root = 'src/features/bot-trading';
const pins: Record<string, string> = {
  'docs/reports/smart-anchor/summary.json': 'c52faa041757a104c39a300f441efa7e212a1401c3b6efe35f52c79569fe7d3c',
  'docs/reports/smart-anchor/grants.csv': 'c6135e332c5756846c5c4a98ed4e5d6a9f3b9ad1b9e4fec32f2d19108a1a63af',
  'docs/reports/smart-anchor/inventory.csv': '9ba2ff29194bedc05554610dc357af76948f07106e8154b1fb1245b3afb35dbd',
  'docs/reports/smart-anchor/fills.json': '80f81b025b7432f9192b22f9b842cf247a18f616d32b922a1473523b2e7a1844',
  'docs/reports/smart-anchor/clocks.json': 'c08e631f462f7a801b9bdedf1455db4df7f87de858fa6795eda583059657fb23',
  'docs/reports/smart-anchor/transitions.json': 'c15f78bf95d30b6c86018605e5d5f00d131f0f40e0d55827f8769f703314e727',
  'docs/reports/smart-timing/protocol.md': 'c1570bf8a8618f27b38e42956d3bf4496c134d359aebbbb8d0dd96817dff541a',
  'scripts/bots/smart-anchor-contrast.ts': '36d90c88bde44e0e6864464b5bb8b4c11d792fbecac1e6a0cb5fc1f2108bf282',
  'scripts/bots/smart-timing-capacity.ts': '9885ce96c3b78315da40b3b987b28e381691cd96e3636464c6dd287e13f58ee1',
  'scripts/bots/smart-timing-comparison.ts': 'e4c5ba144b0c8078a94433d902631ef6859f1cf29f89685f9ee23fa059d3bbfe',
  'scripts/bots/smart-timing-ledger.patch': 'e8ad919c3effc934d83e9854d23e13466c820621f8bfb76d83940fcafef4bdf8',
  'scripts/bots/smart-timing-model.ts': 'feb098037a42ae162ef010399fa117472ddd3ff6503542db83b6f67be228390e',
  'scripts/bots/smart-timing-rule.ts': '2034cdb6daaf1c8e25feb4e05d4591edff471d135cbbe7c7d560f2caf6abb86d',
  'scripts/bots/smart-timing-validation.patch': '6f6082d29658bb8d5b4cd1df51c26f5dd700debf3c4a29441c95d5addfe2642f',
  'scripts/bots/smart-timing-validation.ts': 'd90661bb58e7c880d6722a7c55e2fb7fc2cff630d5d5fe156a08e1e2db7d17c5',
};

/** Add the new sources and evidence to the prior frozen input set. */
export function timingSources() {
  const files = anchorSources();
  for (const path of [...Object.keys(pins), 'scripts/bots/smart-timing-ledger.ts']) {
    const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
    if (pins[path]) assert.equal(digest, pins[path], 'Changed input ' + path);
    files[path] = digest;
  }
  const prev: Record<string, string> = JSON.parse(readFileSync('docs/reports/smart-anchor/summary.json', 'utf8')).files;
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

const archive = (file: string) => readFileSync('docs/reports/smart-anchor/' + file, 'utf8');

/** Compare the complete paired calendar with both previous experiments. */
export function verifyTimingControls(csv: string, previous: string, opening: string) {
  verifyTrappedControls(csv, opening);
  assert.equal(previous.replaceAll(',opportunity,', ',anchor,'), archive('grants.csv'));
}

/** Overlay the new decisions on the previous ledger in a private directory, preserving the prior studies. */
export function withTimingLedger<T>(work: (run: OpportunityReplay, score: Study) => T) {
  const files = timingSources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-timing-')));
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
      'timing-ledger',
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
    assert.deepEqual(timingSources(), files);
    return value;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Retain the original six checks against opening on the identical set of accepted starts. */
export function timingChecks(inventory: InventoryRow[], grants: string, openingCsv: string) {
  const adapted = inventory
    .filter((r) => r.arm === 'opening' || r.arm === 'timing')
    .map((r) => (r.arm === 'timing' ? { ...r, arm: 'anchor' } : r));
  const { criteria, results } = anchorChecks(adapted, grants.replaceAll(',timing,', ',anchor,'), openingCsv);
  return { criteria, results: results.map(({ anchor, ...rest }) => ({ ...rest, timing: anchor })) };
}

/** Score one frozen experiment. Each previous policy runs with its own original engine. */
export function timingStudy(dir: string) {
  const files = timingSources();
  mkdirSync(dir);
  const data = withTimingLedger((run, score) =>
    withAnchorLedger((prior) =>
      withOpeningLedger((opening) => {
        const { collect, audit } = withOpportunityAudit(run);
        const { csv, priorCsv, openingCsv, traces, durations, priorDurations, openingDurations, summary } = score(
          collect,
          prior,
          opening
        );
        verifyTimingControls(csv, priorCsv, openingCsv);
        const isControl = (r: InventoryRow) => r.arm === 'control';
        const controls = durations.filter(isControl);
        for (const set of [priorDurations, openingDurations]) assert.deepEqual(controls, set.filter(isControl));
        const inventory = [
          ...controls,
          ...[durations, priorDurations, openingDurations].flatMap((rows, i) =>
            rows.filter((r) => !isControl(r)).map((r) => ({ ...r, arm: ['timing', 'anchor', 'opening'][i] }))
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
        const grants = csv.replaceAll(',opportunity,', ',timing,');
        const checks = timingChecks(inventory, grants, openingCsv.replaceAll(',opportunity,', ',opening,'));
        const participation = timingParticipation(grants, inventory);
        const validation = timingValidation(grants);
        const fills = traces.map((r) => ({ ...r, arm: r.arm === 'opportunity' ? 'timing' : r.arm }));
        // Reuse the frozen paired audit, substituting its three arm names at the boundary.
        const adapted = fills.map((r) => (r.arm === 'timing' ? { ...r, arm: 'recovery' } : r));
        const calibration = recoveryCalibration(adapted);
        assert(calibration.every((c) => c.allSizesPassed));
        const previous: Parameters<typeof recoveryAttribution>[0] = JSON.parse(archive('fills.json'));
        const attribution = recoveryAttribution([
          ...adapted,
          ...previous.filter((t) => t.arm === 'anchor').map((t) => ({ ...t, arm: 'trapped' })),
        ]).map((r) => ({ ...r, arm: r.arm === 'trapped' ? 'anchor' : r.arm === 'recovery' ? 'timing' : r.arm }));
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
            comparison: timingCriteria(participation),
            contrast: timingContrast(grants, archive('grants.csv')),
            validation,
            attribution,
            lifecycle: stressLifecycle(run).map((r) => ({ ...r, arm: r.arm === 'recovery' ? 'timing' : r.arm })),
            transitions: openingTransitions(run).map(({ opening, firstFast, speed, ...rest }) => ({
              firstFast,
              ...Object.fromEntries(Object.entries(rest).map(([k, c]) => [k, { timing: c.opening, speed: c.speed }])),
              timing: opening,
              speed,
            })),
          },
        };
      })
    )
  );
  assert.deepEqual(timingSources(), files);
  writeFileSync(join(dir, 'grants.csv'), data.grants, { flag: 'wx' });
  writeFileSync(join(dir, 'inventory.csv'), data.inventoryCsv, { flag: 'wx' });
  for (const [key, value] of Object.entries(data.json))
    writeFileSync(join(dir, key + '.json'), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected a new study directory');
  timingStudy(process.argv[2]);
}
