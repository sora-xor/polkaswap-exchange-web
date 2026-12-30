/** Run the fixed historical comparison with node --import tsx scripts/bots/smart-recovery-ledger.ts NEW_DIRECTORY */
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
import { trappedSources, verifyTrappedControls, withTrappedLedger } from './smart-trapped-ledger';
import { recoveryAttribution } from './smart-recovery-attribution';
import { stressLifecycle } from './smart-recovery-lifecycle';
import { recoveryValidation } from './smart-recovery-validation';
import { recoveryChecks, type InventoryRow } from './smart-recovery-checks';
import { openingTransitions } from './smart-opening-switch';
import { stressClocks } from './smart-continuation-clocks';

const root = 'src/features/bot-trading';
const pins: Record<string, string> = {
  'docs/reports/smart-trapped/summary.json': 'cd2f04cbe6315079592493fe5e642c04a3a17509179d96f29aa11e5929717342',
  'docs/reports/smart-trapped/grants.csv': '0923a144716a6109ef5766cd6ce3ae34d860846f742092cbdc4970a2d236d089',
  'docs/reports/smart-trapped/clocks.json': '6f584c6bf09a3128374f1e3180bd649975102c4bf44fe5e05a7acca0484c5354',
  'docs/reports/smart-trapped/transitions.json': '4b365432ef9e9b3c3d2033e86a88792fd76480337e53c9a74694a79165ad3f02',
  'docs/reports/smart-trapped/fills.json': 'beec9a21f9c41ddb3a4cb090926644092e881a5a6c068dd6800187742f7abadb',
  'docs/reports/smart-trapped/durations.csv': '1b5bf902863982b497af8f34d830940b4ddfa06bccc34961a85635eb735de428',
  'docs/reports/smart-opening/loss/grants.csv': '8ddae4bff62aa3c10d1d0f7a632776bb84f40e93abd5c62574326b0b9f74dbe4',
  'docs/reports/smart-recovery/protocol.md': '05cb67ed33c6bf6ffba3efea9db28f6ff689f859fdd024aa2dd24bb0c573b46e',
  'scripts/bots/smart-recovery-checks.ts': '7e0caf23f0ad1cc2549c44a0ee727e2e93ff7fd908f4db6d5fe9d8e729dd63d7',
  'scripts/bots/smart-recovery-attribution.ts': '6122bf62dbab12d43a3e20fc2a80d7865355ec12cbeaa965a3adf8690672eb63',
  'scripts/bots/smart-recovery-validation.ts': 'c576217f084932e21cb1cd5c5212d5cb87557642cd928469900696797e650571',
  'scripts/bots/smart-recovery-lifecycle.ts': 'fb8733c8e314457f14b1b2c3cde22024f1b64e8923801e6ecbddc5f04fcaf292',
  'scripts/bots/smart-recovery-inventory.ts': '07804088f408e409903dfa352d641ac691a161dcef8138afd233970e3c8034be',
  'scripts/bots/smart-recovery-model.ts': '91ce2a331230c05cd37527b7d9f7715c3b27c8f2f76ad2c03c892b3f916bd5b0',
  'scripts/bots/smart-recovery-rule.ts': 'd8b66c6226a777faf524a1ada2edfb49c516dca9d9f6a5dda9b5d65999b967a7',
  'scripts/bots/smart-recovery-study.patch': '921a3f35a13a2f3d85e76718e1d6fceae9bf8e7925157364349d553e253f650d',
  'scripts/bots/smart-recovery-ledger.patch': 'c1a69d187ab4bd6cf62703879aed3fc7a7354bc20757350b34335c10356a36dc',
};

/** Add the new sources and evidence to the prior frozen input set. */
export function recoverySources() {
  const files = trappedSources();
  for (const path of [...Object.keys(pins), 'scripts/bots/smart-recovery-ledger.ts']) {
    const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
    if (pins[path]) assert.equal(digest, pins[path], 'Changed input ' + path);
    files[path] = digest;
  }
  const prev: Record<string, string> = JSON.parse(
    readFileSync('docs/reports/smart-trapped/summary.json', 'utf8')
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
      Parameters<typeof recoveryAttribution>[0][number]
  >;
  summary: Record<string, unknown>;
};

const archive = (file: string) => readFileSync('docs/reports/smart-trapped/' + file, 'utf8');

/** Compare the complete paired calendar with both previous experiments. */
export function verifyRecoveryControls(csv: string, previous: string, opening: string) {
  verifyTrappedControls(csv, opening);
  assert.equal(previous.replaceAll(',opportunity,', ',trapped,'), archive('grants.csv'));
}

/** Overlay the new decisions on the previous ledger in a private directory, preserving the prior studies. */
export function withRecoveryLedger<T>(work: (run: OpportunityReplay, score: Study) => T) {
  const files = recoverySources();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-recovery-')));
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
    assert.deepEqual(recoverySources(), files);
    return value;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Score one frozen experiment. Each previous policy runs with its own original engine. */
export function recoveryStudy(dir: string) {
  const files = recoverySources();
  mkdirSync(dir);
  const data = withRecoveryLedger((run, score) =>
    withTrappedLedger((prior) =>
      withOpeningLedger((opening) => {
        const { collect, audit } = withOpportunityAudit(run);
        const { csv, priorCsv, openingCsv, traces, durations, priorDurations, openingDurations, summary } = score(
          collect,
          prior,
          opening
        );
        verifyRecoveryControls(csv, priorCsv, openingCsv);
        const isControl = (r: InventoryRow) => r.arm === 'control';
        const controls = durations.filter(isControl);
        for (const set of [priorDurations, openingDurations]) assert.deepEqual(controls, set.filter(isControl));
        const inventory = [
          ...controls,
          ...[durations, priorDurations, openingDurations].flatMap((rows, i) =>
            rows.filter((r) => !isControl(r)).map((r) => ({ ...r, arm: ['recovery', 'trapped', 'opening'][i] }))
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
        const grants = csv.replaceAll(',opportunity,', ',recovery,');
        const checks = recoveryChecks(inventory, grants, openingCsv.replaceAll(',opportunity,', ',opening,'));
        const validation = recoveryValidation(grants);
        const fills = traces.map((r) => ({ ...r, arm: r.arm === 'opportunity' ? 'recovery' : r.arm }));
        const previous: Parameters<typeof recoveryAttribution>[0] = JSON.parse(archive('fills.json'));
        const attribution = recoveryAttribution([...fills, ...previous.filter((t) => t.arm === 'trapped')]);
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
            validation,
            attribution,
            lifecycle: stressLifecycle(run),
            transitions: openingTransitions(run).map(({ opening, firstFast, speed, ...rest }) => ({
              firstFast,
              ...Object.fromEntries(Object.entries(rest).map(([k, c]) => [k, { recovery: c.opening, speed: c.speed }])),
              recovery: opening,
              speed,
            })),
          },
        };
      })
    )
  );
  assert.deepEqual(recoverySources(), files);
  writeFileSync(join(dir, 'grants.csv'), data.grants, { flag: 'wx' });
  writeFileSync(join(dir, 'inventory.csv'), data.inventoryCsv, { flag: 'wx' });
  for (const [key, value] of Object.entries(data.json))
    writeFileSync(join(dir, key + '.json'), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected a new study directory');
  recoveryStudy(process.argv[2]);
}
