/**
 * Final offline Smart v22 comparison. After independent review of the full capture, run
 * node --import tsx scripts/bots/smart-validation-holdout.ts --receipt FILE --evidence-sha256 HASH
 * HASH is the approved ordered evidenceSha256, not the receipt file hash. No capture,
 * wallet or current strategy code runs here. Keep the report and printed digest together.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MANIFEST = 'deaf5be29fdd61a534c090a11f10100c21e1789e3b4ee3b4ef0617f3cf9b6942';
const PREFIX = 'fa52fd4a25e77da659c4af6fd98813153df01c497933ea307ac9df97b9a64a4b';
const HOUR = 3_600_000;
const GRANT = 336;
const END = Date.UTC(2027, 0, 14, 16);
const FIRST = END - (2 * GRANT - 1) * HOUR;
const POLICIES = ['smart-v22', 'smart-v21', 'smart-v20'];
const HEX = /^[a-f0-9]{64}$/;
const XOR_DELTA = /^-?(0|[1-9]\d{0,99})(\.\d{1,18})?$/;

interface Manifest {
  files: Record<string, string>;
  firstScoredClose: number;
  lastScoredClose: number;
  grantHours: number;
  capital: string;
  feeBudget: string;
  costs: { ordinary: Record<string, string>; higher: Record<string, string> };
  scenarios: { name: string; lagHours: number; exitDepthPercent: number }[];
}

interface Review {
  cost: string;
  policy: string;
  impactLimit?: string;
  rejection?: string;
}

interface WindowResult {
  firstClose: number;
  lastClose: number;
  expiresAt: number;
  hours: number;
  reviews: Review[];
  outcomes: (Review & {
    scenario: string;
    lagHours: number;
    exitDepthPercent: number;
    markedChangeXor: string;
    cashChangeXor: string;
  })[];
}

/** Hash raw frozen bytes, or the exact JSON encoding used by checkForward. */
function sha(bytes: Buffer | string) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Reject incomplete metadata before enumerating or opening price pages. The first six pages contain 501 warmup hours. */
export function validateHoldoutReceipt(receipt: unknown, approved: string) {
  assert(typeof approved === 'string' && HEX.test(approved), 'Provide the reviewed evidence SHA-256');
  assert(receipt && typeof receipt === 'object' && 'sources' in receipt);
  const { sources } = receipt;
  // The remaining 673 closes require at least seven and at most 673 additional capture pages.
  assert(Array.isArray(sources) && sources.length >= 13 && sources.length <= 679, 'Incomplete page count');
  assert(
    sources.every((s) => typeof s === 'string' && HEX.test(s)) && new Set(sources).size === sources.length,
    'Invalid page hashes'
  );
  const digest = (pages: string[]) => sha(JSON.stringify({ manifestSha256: MANIFEST, sources: pages }));
  assert.equal(digest(sources.slice(0, 6)), PREFIX, 'Changed v22 warmup prefix');
  assert.equal(digest(sources), approved, 'Unreviewed or reordered evidence');
  const complete = {
    manifestSha256: MANIFEST,
    sources: sources as string[],
    evidenceSha256: approved,
    firstScoredClose: new Date(FIRST).toISOString(),
    lastScoredClose: new Date(END).toISOString(),
    precedingHours: 0,
    warmupHours: 502,
    scoredHoursAvailable: 672,
    missingHours: 0,
    nextPageSeconds: null,
  };
  assert.deepEqual(receipt, complete, 'Expected only a complete v22 capture receipt');
  return complete;
}

/** Check both cost schedules and every preregistered shock before selecting ordinary direct results by name. */
export function holdoutGrants(plan: Manifest, windows: WindowResult[]) {
  assert.equal(windows.length, 4, 'Expected two grants with their paired seven-day diagnostics');
  const cash = {
    cashXor: plan.capital,
    cashChangeXor: '0',
    markedChangeXor: '0',
    settledChangeXor: '0',
    heldDai: '0',
    fills: 0,
    roundTrips: 0,
    losingTrips: 0,
    drawdownPercent: '0',
    networkFeesXor: '0',
    poolFeesXor: '0',
  };
  for (const [i, window] of windows.entries()) {
    const first = FIRST + Math.floor(i / 2) * GRANT * HOUR;
    assert.equal(window.hours, i % 2 ? GRANT : GRANT / 2);
    assert.equal(window.firstClose, first);
    assert.equal(window.expiresAt, first + GRANT * HOUR);
    assert.equal(window.lastClose, first + (window.hours - 1) * HOUR);
    if (i % 2) assert.deepEqual(window.reviews, windows[i - 1].reviews, 'Changed review within grant');
    assert.equal(window.reviews.length, 2 * POLICIES.length);
    const expected: string[] = [];
    for (const cost of ['ordinary', 'higher']) {
      for (const policy of POLICIES) {
        const review = window.reviews.find((r) => r.policy === policy && r.cost === cost);
        assert(review, 'Missing review');
        if (review.rejection) {
          assert.equal(review.impactLimit, undefined);
          continue;
        }
        assert(typeof review.impactLimit === 'string' && /^[2-5]$/.test(review.impactLimit), 'Invalid impact approval');
        for (const { name, lagHours, exitDepthPercent } of plan.scenarios) {
          expected.push(JSON.stringify([cost, policy, review.impactLimit, name, lagHours, exitDepthPercent]));
        }
      }
    }
    const actual = window.outcomes.map(
      ({ cost, policy, impactLimit, scenario, lagHours, exitDepthPercent, markedChangeXor, cashChangeXor }) => {
        assert(
          [markedChangeXor, cashChangeXor].every((delta) => typeof delta === 'string' && XOR_DELTA.test(delta)),
          'Invalid fee-net outcomes'
        );
        return JSON.stringify([cost, policy, impactLimit, scenario, lagHours, exitDepthPercent]);
      }
    );
    assert.deepEqual(actual.sort(), expected.sort(), 'Incomplete or unexpected scenario results');
  }
  return windows
    .filter((w) => w.hours === GRANT)
    .map(({ firstClose, lastClose, reviews, outcomes }) => ({
      firstClose: new Date(firstClose).toISOString(),
      lastClose: new Date(lastClose).toISOString(),
      hours: GRANT,
      comparisons: [
        ...POLICIES.map((policy) => {
          const review = reviews.find((r) => r.policy === policy && r.cost === 'ordinary')!;
          if (review.rejection) return { policy, status: 'refused', rejection: review.rejection, ...cash };
          const direct = outcomes.find((o) => o.policy === policy && o.cost === 'ordinary' && o.scenario === 'direct');
          assert(direct, 'Missing direct result');
          return { ...direct, status: 'accepted' };
        }),
        { policy: 'hold-xor', status: 'holding', ...cash },
      ],
    }));
}

/** Reserve the score before invoking the frozen evaluator. Only link a complete report and never replace an existing one. */
export function writeHoldoutOnce(path: string, evaluate: () => unknown) {
  const pending = path + '.pending';
  const fd = openSync(pending, 'wx', 0o600);
  try {
    try {
      assert(!lstatSync(path, { throwIfNoEntry: false }), 'Final holdout already published');
      const bytes = JSON.stringify(evaluate(), null, 2) + '\n';
      writeFileSync(fd, bytes);
      fsyncSync(fd);
      linkSync(pending, path);
      return { path, reportSha256: sha(bytes) };
    } finally {
      closeSync(fd);
    }
  } finally {
    unlinkSync(pending);
  }
}

/** One fixed source, evidence directory, endpoint and output. The child rechecks all evidence before scoring. */
export function finalHoldoutCommand(args: string[]) {
  const [receiptFlag, receiptPath, digestFlag, approved] = args;
  assert(
    args.length === 4 &&
      receiptFlag === '--receipt' &&
      receiptPath &&
      digestFlag === '--evidence-sha256' &&
      HEX.test(approved),
    'Expected --receipt FILE --evidence-sha256 REVIEWED_HASH'
  );
  assert(Date.now() >= END, 'Holdout sealed until 2027-01-14T16:00:00.000Z');
  const info = lstatSync(receiptPath);
  assert(info.isFile() && info.size <= 128 * 1024, 'Expected a local capture receipt');
  const receipt = validateHoldoutReceipt(JSON.parse(readFileSync(receiptPath, 'utf8')), approved);
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const manifest = join(root, 'docs/reports/bots-smart-v22-forward-manifest.json');
  const archive = join(root, 'output/smart-twenty-two');
  const frozen = join(archive, 'frozen-source');
  const directory = join(archive, 'forward/pages');
  const output = join(archive, 'forward/final-holdout.json');
  return writeHoldoutOnce(output, () => {
    const bytes = readFileSync(manifest);
    assert.equal(sha(bytes), MANIFEST, 'Changed v22 manifest');
    const plan: Manifest = JSON.parse(bytes.toString('utf8'));
    assert(plan.firstScoredClose === FIRST && plan.lastScoredClose === END && plan.grantHours === GRANT);
    for (const [name, digest] of Object.entries(plan.files)) {
      const path = join(frozen, name);
      assert(lstatSync(path).isFile() && sha(readFileSync(path)) === digest, 'Changed frozen file: ' + name);
    }
    const pages = readdirSync(directory)
      .filter((name) => name.endsWith('.json'))
      .sort();
    assert.equal(pages.length, receipt.sources.length, 'Unexpected page count');
    const files = pages.map((name, i) => {
      assert.equal(name, String(i + 1).padStart(4, '0') + '.json', 'Unexpected page sequence');
      const path = join(directory, name);
      assert(lstatSync(path).isFile(), 'Expected a regular page');
      return path;
    });
    const raw = execFileSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/bots/super-smart-forward.ts', 'score', manifest, MANIFEST, approved, ...files],
      {
        cwd: frozen,
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { TSX_TSCONFIG_PATH: join(frozen, 'tsconfig.json'), TSX_DISABLE_CACHE: '1' },
      }
    );
    const result = JSON.parse(raw);
    const { windows, ...checked } = result;
    assert.deepEqual(checked, receipt, 'Scored capture differs from approved receipt');
    return {
      capitalXorPerGrant: plan.capital,
      feeBudgetXorPerGrant: plan.feeBudget,
      ordinaryCosts: plan.costs.ordinary,
      primaryDirect: holdoutGrants(plan, windows),
      frozenResult: result,
    };
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log(JSON.stringify(finalHoldoutCommand(process.argv.slice(2)), null, 2));
}
