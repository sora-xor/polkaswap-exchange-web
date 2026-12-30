// @vitest-environment node
/** All test observations and future clock readings are synthetic. No network or wallet. */
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { toCodec } from '@/features/bot-trading/amounts';
import { useGrantReplays } from './fixtures/smart-grant-replays';
import { captureForward } from '../../../../scripts/bots/super-smart-capture';
import { comparisonPanels } from '../../../../scripts/bots/super-smart-compare';
import { checkForward, forwardCommand, freezeForward } from '../../../../scripts/bots/super-smart-forward';
import fees from '../../../fixtures/bot-trading/mainnetFees20260914.json';
import inspected from '../../../fixtures/bot-trading/xorDaiSuperPulse20261215.json';
import launch from '../../../fixtures/bot-trading/xorDaiSmartTen20261216.json';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const replayRecent = useGrantReplays('forward', 1);

const H = 3_600_000;
const guardedHour = 'docs/reports/bots-xor-dai-super-smart-guarded-hour.json';
const orbitHour = 'docs/reports/bots-xor-dai-super-smart-orbit-hour.json';
const smartHour = 'docs/reports/bots-smart-v2-hour.json';
const trials = [
  { name: 'curve', pages: [guardedHour], control: 'super-smart-guarded' },
  { name: 'orbit', pages: [guardedHour, orbitHour], control: 'super-smart-curve' },
  { name: 'smart', pages: [guardedHour, orbitHour, smartHour], control: 'super-smart-orbit' },
] as const;
const launchTrials = [
  {
    name: 'twelve',
    prior: 'eleven',
    hour: 10,
    policies: ['smart-v10', 'smart-v11', 'smart-v12'],
    source: 'resilient-order',
  },
  {
    name: 'thirteen',
    prior: 'twelve',
    hour: 11,
    policies: ['smart-v11', 'smart-v12', 'smart-v13'],
    source: 'frontier-order',
  },
  {
    name: 'fourteen',
    prior: 'thirteen',
    hour: 11,
    policies: ['smart-v12', 'smart-v13', 'smart-v14'],
    source: 'adaptive-entry',
  },
  {
    name: 'fifteen',
    prior: 'fourteen',
    hour: 11,
    policies: ['smart-v13', 'smart-v14', 'smart-v15'],
    source: 'liquidity-budget',
  },
  {
    name: 'sixteen',
    prior: 'fifteen',
    hour: 11,
    policies: ['smart-v14', 'smart-v15', 'smart-v16'],
    source: 'impact-budget',
  },
  {
    name: 'seventeen',
    prior: 'sixteen',
    hour: 11,
    policies: ['smart-v15', 'smart-v16', 'smart-v17'],
    source: 'drawdown-budget',
  },
  {
    name: 'eighteen',
    prior: 'seventeen',
    hour: 11,
    policies: ['smart-v16', 'smart-v17', 'smart-v18'],
    source: 'drawdown-budget',
  },
  {
    name: 'nineteen',
    prior: 'eighteen',
    hour: 11,
    policies: ['smart-v17', 'smart-v18', 'smart-v19'],
    source: 'drawdown-budget',
  },
  {
    name: 'twenty',
    prior: 'nineteen',
    hour: 11,
    policies: ['smart-v18', 'smart-v19', 'smart-v20'],
    source: 'drawdown-budget',
  },
  {
    name: 'twenty-one',
    prior: 'twenty',
    hour: 11,
    policies: ['smart-v19', 'smart-v20', 'smart-v21'],
    source: 'drawdown-budget',
  },
  {
    name: 'twenty-two',
    prior: 'twenty-one',
    hour: 11,
    policies: ['smart-v20', 'smart-v21', 'smart-v22'],
    source: 'drawdown-budget',
  },
] as const;
const cutoff = Date.UTC(2027, 0, 12, 5);
const start = cutoff - 166 * H;
const end = cutoff + 672 * H;
const hash = (n: number) => '0x' + n.toString(16).padStart(64, '0');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
let dir: string;
let path: string;
let digest: string;

/** Each synthetic boundary has one successor, and all feeds see the same closing block. */
function page(from: number, length: number, origin = start, initialHeight = 100) {
  const asset = (symbol: string) => ({
    pageInfo: { hasNextPage: false },
    edges: Array.from({ length }, (_, offset) => {
      const i = from + offset;
      const close = (origin + i * H) / 1000;
      const height = initialHeight + 2 * i;
      const t = i - 167;
      // A discount followed by a rebound in week one and a stranded lot in the final week.
      let x = 1000n;
      if ((t >= 24 && t < 60) || (t >= 528 && t < 560)) x = 625n;
      if (t >= 560) x = 100n;
      const node = {
        timestamp: close - 6,
        denominator: fees.denominator,
        closeEvidence: {
          kind: 'finalized-hour-close',
          genesisHash: fees.genesisHash,
          completedAt: close,
          timestamp: close - 6,
          nextTimestamp: close,
          blockHeight: height,
          blockHash: hash(height),
          nextBlockHeight: height + 1,
          nextBlockHash: hash(height + 1),
          requestedSymbol: symbol,
          symbol,
          decimals: 18,
          xorPool:
            symbol === 'XOR'
              ? null
              : {
                  baseAssetId: XOR.address,
                  targetAssetId: DAI.address,
                  baseDecimals: 18,
                  targetDecimals: 18,
                  baseAssetReserves: String(x * 10n ** 18n),
                  targetAssetReserves: String(4000n * 10n ** 18n),
                },
        },
      };
      return { node };
    }),
  });
  return { data: { XOR: asset('XOR'), DAI: asset('DAI') } };
}

function store(name: string, data: unknown) {
  const file = join(dir, name);
  writeFileSync(file, JSON.stringify(data));
  return file;
}

// The source panel is read-only. Each trial writes and authenticates its own synthetic evidence.
const { latest } = comparisonPanels('smart-ten-forward');

/** Shift recorded reserve shapes onto synthetic block identities. No future market data are consulted. */
function grantPages(thinAt?: number) {
  const count = 502 + 672;
  const origin = cutoff - 501 * H;
  const pages: string[] = [];
  for (let i = 0; i < count; i += 100) {
    const body = page(i, Math.min(100, count - i), origin);
    body.data.DAI.edges.forEach(({ node }, offset) => {
      const index = Math.max(0, latest.timestamps.length - count + i + offset);
      const pool = node.closeEvidence.xorPool!;
      pool.baseAssetReserves = i + offset === thinAt ? toCodec('30', 18) : String(latest.xorReserves[index]);
      pool.targetAssetReserves = String(latest.tokenReserves[index]);
    });
    pages.push(store('grant-' + i, body));
  }
  return pages;
}

/** Exercise the public evidence check before inspecting any score. */
function scoreGrants(pages: string[], trial: 'eleven' | (typeof launchTrials)[number]['name'] = 'eleven') {
  const file = join(dir, trial + '.json');
  const lock = forwardCommand(['freeze-smart-' + trial, file]);
  vi.setSystemTime(end);
  const receipt = checkForward(file, lock.manifestSha256, pages);
  expect(receipt).toMatchObject({ warmupHours: 502, scoredHoursAvailable: 672, missingHours: 0 });
  expect(receipt).not.toHaveProperty('windows');
  const report = checkForward(file, lock.manifestSha256, pages, receipt.evidenceSha256);
  if (!('windows' in report)) throw new Error('No launch results');
  return report.windows.map((entry) => {
    if (!('reviews' in entry)) throw new Error('Scored a legacy trial');
    return entry;
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(cutoff - 10 * 60_000);
  dir = mkdtempSync(join(tmpdir(), 'super-smart-forward-'));
  path = join(dir, 'manifest.json');
  digest = freezeForward(path).manifestSha256;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

describe('offline forward study', () => {
  it.each(launchTrials)('locks $name after the earlier warmup and rejects a substituted manifest', (trial) => {
    const file = join(dir, trial.name + '.json');
    const prior = join(dir, trial.prior + '.json');
    const inspectedThrough = Date.UTC(2026, 11, 16, trial.hour);
    vi.setSystemTime(inspectedThrough - 1);
    expect(() => freezeForward(file, trial.name)).toThrow(/freeze time/);
    vi.setSystemTime(inspectedThrough + 1);
    const previous = forwardCommand(['freeze-smart-' + trial.prior, prior]);
    const current = forwardCommand(['freeze-smart-' + trial.name, file]);
    expect(current.manifestSha256).not.toBe(previous.manifestSha256);
    expect(() => checkForward(file, previous.manifestSha256, [])).toThrow(/SHA-256/);
    expect(() => checkForward(prior, current.manifestSha256, [])).toThrow(/SHA-256/);
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    expect(manifest).toMatchObject({
      study: 'sora-v2-xor-dai-smart-' + trial.name + '-forward-v1',
      lastInspectedAt: inspectedThrough,
      inspectedHour: { timestamp: launch.close.timestamp },
      firstScoredClose: inspectedThrough + 2 * H,
      lastScoredClose: inspectedThrough + 673 * H,
      feeObservationAt: launch.fees.queriedAt,
      grantHours: 336,
      reviewHours: 336,
      impactCeilingPercent: 5,
    });
    expect(manifest.candidates.map((c: { quotePolicy: string }) => c.quotePolicy)).toEqual(trial.policies);
    // A retained checkout needs every imported sizing module, including earlier controls.
    for (const name of new Set(['crowd-risk', ...launchTrials.map((entry) => entry.source)])) {
      const dependency = 'src/features/bot-trading/' + name + '.ts';
      expect(manifest.files[dependency]).toBe(sha(readFileSync(dependency, 'utf8')));
    }
    const source = 'src/features/bot-trading/' + trial.source + '.ts';
    const receipt = checkForward(file, current.manifestSha256, []);
    expect(receipt).toMatchObject({ missingHours: 1174, scoredHoursAvailable: 0 });
    expect(() => checkForward(file, current.manifestSha256, [], receipt.evidenceSha256)).toThrow(/partial panel/);
    manifest.files[source] = '0'.repeat(64);
    const altered = JSON.stringify(manifest);
    writeFileSync(file, altered);
    expect(() => checkForward(file, sha(altered), [])).toThrow(/Frozen study changed/);
  });

  it.each(launchTrials)(
    'scores $name on the same two grants and first-week checkpoints as its controls',
    async (trial) => {
      // The recorded grant uses only the archived clock, independent of the synthetic evidence and fake time.
      const compare = ['seventeen', 'eighteen', 'nineteen', 'twenty', 'twenty-one', 'twenty-two'].includes(trial.name);
      const [[recent], windows] = await Promise.all([
        replayRecent(compare ? [['--' + trial.name]] : []),
        Promise.resolve().then(() => scoreGrants(grantPages(), trial.name)),
      ]);
      expect(windows.map((w) => w.hours)).toEqual([168, 336, 168, 336]);
      for (const [i, window] of windows.entries()) {
        expect(window.reviews).toEqual(windows[i - (i % 2)].reviews);
        expect(window.expiresAt).toBe(window.firstClose + 336 * H);
        for (const cost of ['ordinary', 'higher']) {
          const group = window.outcomes.filter((row) => row.cost === cost);
          expect(group.filter((row) => row.scenario === 'direct').map((row) => row.policy)).toEqual(trial.policies);
          const next = group.filter((row) => row.policy === trial.policies[2]);
          expect(next).toHaveLength(14);
          expect(next.filter((row) => row.scenario === 'thin-exit').map((row) => row.exitDepthPercent)).toEqual([
            50, 25, 15, 14, 13, 10,
          ]);
        }
      }
      const controls = windows[3].outcomes.filter((row) => row.cost === 'ordinary' && row.scenario === 'direct');
      const recorded = {
        'smart-v10': { fills: 14, cashXor: '11.917041053472438589' },
        'smart-v11': { fills: 10, cashXor: '11.557712067552747454' },
        'smart-v12': { fills: 8, cashXor: '11.311870450121076674' },
        'smart-v13': { fills: 8, cashXor: '11.014718853657514263' },
        'smart-v14': { fills: 8, cashXor: '10.927373822568537502' },
        'smart-v15': { fills: 8, cashXor: '10.887454446529063162' },
        'smart-v16': { fills: 8, cashXor: '10.859059783530237297' },
        'smart-v17': { fills: 8, cashXor: '10.841434557367418694' },
        'smart-v18': { fills: 8, cashXor: '10.830531530996117792' },
        'smart-v19': { fills: 6, cashXor: '10.753746918969620692' },
        'smart-v20': { fills: 6, cashXor: '10.77292768685029319' },
        'smart-v21': { fills: 6, cashXor: '10.762903215418519141' },
        'smart-v22': { fills: 6, cashXor: '10.763861671465102738' },
      };
      for (const policy of trial.policies) {
        expect(controls.find((row) => row.policy === policy)).toMatchObject(recorded[policy]);
        if (policy === trial.policies[2] && compare) {
          // The second synthetic grant ends on the same reserve sequence as the
          // historical launch. Compare actual fills and cash across all sale depths.
          const expected = recent
            .filter((row) => row.policy === policy && row.scoredHours === 336 && row.quoteMinute === 0)
            .filter((row) => row.scenario === 'direct' || row.scenario === 'thin-exit')
            .map(({ scenario, exitDepthPercent, fills, cashXor, heldDai, networkFeesXor, poolFeesXor }) => ({
              scenario,
              exitDepthPercent,
              fills,
              cashXor,
              heldDai,
              networkFeesXor,
              poolFeesXor,
            }));
          const outcomes = windows[3].outcomes.filter(
            (row) =>
              row.policy === policy &&
              row.cost === 'ordinary' &&
              (row.scenario === 'direct' || row.scenario === 'thin-exit')
          );
          expect(expected).toHaveLength(7);
          expect(outcomes).toMatchObject(expected);
        }
      }
    }
  );

  it('binds the last inspected fee and finalized close and excludes all pre-freeze data from scoring', () => {
    const file = join(dir, 'eleven.json');
    vi.setSystemTime(launch.fees.queriedAt - 1);
    expect(() => freezeForward(file, 'eleven')).toThrow(/freeze time/);
    vi.setSystemTime(launch.fees.queriedAt);
    const lock = forwardCommand(['freeze-smart-eleven', file]);
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    expect(manifest.candidates.map((c: { quotePolicy: string }) => c.quotePolicy)).toEqual([
      'smart-v9',
      'smart-v10',
      'smart-v11',
    ]);
    expect(manifest).toMatchObject({
      study: 'sora-v2-xor-dai-smart-eleven-forward-v1',
      lastInspectedAt: launch.close.timestamp,
      feeObservationAt: launch.fees.queriedAt,
      feeBlockHash: launch.fees.blockHash,
      grantHours: 336,
      reviewHours: 336,
      impactCeilingPercent: 5,
      firstScoredClose: launch.close.timestamp + 2 * H,
      firstWarmupClose: launch.close.timestamp - 500 * H,
      costs: { ordinary: { sellSwapFeePercent: launch.fees.sellSwapFeePercent } },
    });
    const source = 'docs/reports/bots-smart-ten-hour.json';
    expect(manifest.files[source]).toBe(launch.sourceSHA256);
    expect(manifest.files['src/features/bot-trading/crowd-risk.ts']).toMatch(/^[0-9a-f]{64}$/);
    const progress = checkForward(file, lock.manifestSha256, []);
    for (const name of ['goals', 'goalAdmission']) {
      const file = 'src/features/bot-trading/' + name + '.ts';
      expect(manifest.files[file]).toBe(createHash('sha256').update(readFileSync(file)).digest('hex'));
    }
    expect(progress.missingHours).toBe(1174);
    const missing = page(0, 1, manifest.firstWarmupClose + H);
    expect(() => checkForward(file, lock.manifestSha256, [store('gap', missing)])).toThrow();
    const altered = JSON.stringify({ ...manifest, grantHours: 168 });
    writeFileSync(file, altered);
    expect(() => checkForward(file, sha(altered), [])).toThrow(/Frozen study changed/);
  });

  it('scores first weeks without shortening expiry, reconciles split inventory and charges failed swaps only once', () => {
    const windows = scoreGrants(grantPages());
    expect(windows).toHaveLength(4);
    for (const [i, window] of windows.entries()) {
      const first = cutoff + (Math.floor(i / 2) * 336 + 1) * H;
      const hours = i % 2 === 0 ? 168 : 336;
      expect(window).toMatchObject({
        firstClose: first,
        hours,
        lastClose: first + (hours - 1) * H,
        expiresAt: first + 336 * H,
      });
      expect(window.reviews).toHaveLength(6);
      expect(window.outcomes).toHaveLength(84);
      expect(window.reviews).toEqual(windows[i - (i % 2)].reviews);
      for (const policy of ['smart-v9', 'smart-v10', 'smart-v11']) {
        const rows = window.outcomes.filter((r) => r.policy === policy && r.cost === 'ordinary');
        expect(rows.filter((r) => r.scenario === 'thin-exit').map((r) => r.exitDepthPercent)).toEqual([
          50, 25, 15, 14, 13, 10,
        ]);
        expect(rows.some((r) => r.scenario === 'competing-quote')).toBe(true);
        expect(rows.some((r) => r.scenario === 'competing-inclusion')).toBe(true);
        expect(rows.some((r) => r.scenario === 'delayed-inclusion' && r.lagHours === 1)).toBe(true);
      }
    }
    const ordinary = windows.map((w) => w.outcomes.filter((r) => r.policy === 'smart-v10' && r.cost === 'ordinary'));
    expect(ordinary[0].find((r) => r.exitDepthPercent === 14)).toMatchObject({
      impactLimit: '4',
      fills: 2,
      roundTrips: 0,
      settledChangeXor: '0',
      heldDai: '4.150689953351248055',
      cashXor: '8.856689450284905191',
    });
    expect(ordinary[2].find((r) => r.scenario === 'direct')).toMatchObject({
      cashXor: '11.648767379405054809',
      fills: 8,
      roundTrips: 4,
    });
    expect(ordinary[3].find((r) => r.scenario === 'direct')).toMatchObject({
      cashXor: '11.917041053472438589',
      fills: 14,
      roundTrips: 7,
    });
    expect(ordinary[3].find((r) => r.scenario === 'missed-close')).toMatchObject({ missedCloses: 1, failedSwaps: 0 });
    expect(
      windows[3].outcomes.find((r) => r.scenario === 'fee-rise' && r.policy === 'smart-v11' && r.cost === 'ordinary')
    ).toMatchObject({
      fills: 8,
      cashXor: '11.370411976869142099',
    });
    const results = windows.flatMap((w) => w.outcomes);
    expect(results.some((r) => r.heldDai !== '0' && r.fills > 1 && r.roundTrips === 0)).toBe(true);
    const charged = results.filter((r) => r.forcedFailureAt !== undefined && r.forcedFailureAt !== null);
    expect(charged.some((r) => r.scenario === 'failed-buy')).toBe(true);
    expect(charged.some((r) => r.scenario === 'failed-sell')).toBe(true);
    for (const r of charged) {
      expect(r.failedSwaps).toBe(1);
      const fee = r.cost === 'ordinary' ? launch.fees.networkFeeXor : '0.125025765737134158';
      expect(r.failedFeesXor).toBe(fee);
      expect(BigInt(toCodec(r.networkFeesXor, 18))).toBe(BigInt(r.fills + 1) * BigInt(toCodec(fee, 18)));
    }
  });

  it('distinguishes a rejected 3 XOR launch from an admitted session with no swaps', () => {
    const windows = scoreGrants(grantPages(502));
    for (const window of windows.slice(0, 2)) {
      expect(window.reviews).toHaveLength(6);
      expect(window.reviews.every((r) => r.rejection === 'impact-limit')).toBe(true);
      expect(window.outcomes).toHaveLength(0);
    }
    expect(windows[2].outcomes.length).toBeGreaterThan(0);
  });

  it('captures only completed pages from Pi and resumes without refetching or scoring', async () => {
    const folder = join(dir, 'pages');
    const mock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(page(0, 100)))
      .mockResolvedValueOnce(Response.json(page(100, 66)));
    vi.stubGlobal('fetch', mock);
    const receipt = await captureForward(path, digest, folder);
    expect(receipt).toMatchObject({ warmupHours: 166, scoredHoursAvailable: 0, nextPageSeconds: null });
    expect(receipt).not.toHaveProperty('windows');
    expect(mock).toHaveBeenCalledWith(
      'https://pi.soramitsu.io/graphql',
      expect.objectContaining({ method: 'POST', credentials: 'omit', redirect: 'error' })
    );
    expect(JSON.parse(mock.mock.calls[0][1]!.body as string).variables.DAI.assetId.equalTo).toBe(DAI.address);
    expect(await captureForward(path, digest, folder)).toEqual(receipt);
    expect(mock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(readFileSync(join(folder, '0001.json'), 'utf8'))).toEqual(page(0, 100));
    vi.setSystemTime(cutoff);
    mock.mockResolvedValueOnce(Response.json(page(166, 1)));
    expect((await captureForward(path, digest, folder)).warmupHours).toBe(167);
  });

  it('rejects incomplete pages and wrong digests without accepting or replacing evidence', async () => {
    const folder = join(dir, 'pages');
    const mock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(page(0, 99)))
      .mockResolvedValueOnce(new Response('bad', { status: 503 }));
    vi.stubGlobal('fetch', mock);
    await expect(captureForward(path, 'x', folder)).rejects.toThrow(/SHA-256/);
    expect(mock).not.toHaveBeenCalled();
    await expect(captureForward(path, digest, folder)).rejects.toThrow(/Incomplete finalized page/);
    await expect(captureForward(path, digest, folder)).rejects.toThrow(/unavailable/);
    store('pages/0002.json', page(0, 100));
    await expect(captureForward(path, digest, folder)).rejects.toThrow(/sequence/);
  });
  it('locks policies, costs and implementation before the first wholly unseen hour', () => {
    const bytes = readFileSync(path, 'utf8');
    const manifest = JSON.parse(bytes);
    expect(digest).toBe(sha(bytes));
    expect(manifest.firstScoredClose).toBe(cutoff + H);
    expect(manifest.firstWarmupClose).toBe(start);
    expect(manifest.lastScoredClose).toBe(end);
    expect(manifest.candidates.map((c: { quotePolicy: string }) => c.quotePolicy)).toEqual([
      'super-smart-pulse',
      'super-smart-guarded',
    ]);
    expect(manifest.files['src/features/bot-trading/guarded-order.ts']).toMatch(/^[0-9a-f]{64}$/);
    expect(manifest.files['src/features/bot-trading/liquidation.ts']).toMatch(/^[0-9a-f]{64}$/);
    expect(() => freezeForward(path)).toThrow();
    expect(() => checkForward(path, '0'.repeat(64), [])).toThrow(/SHA-256/);
    manifest.costs.ordinary.networkFeeXor = '0';
    const changed = JSON.stringify(manifest);
    writeFileSync(path, changed);
    expect(() => checkForward(path, sha(changed), [])).toThrow(/Frozen study changed/);
    vi.setSystemTime(inspected.timestamp - 1);
    expect(() => freezeForward(join(dir, 'backdated'))).toThrow(/freeze time/);
  });

  it.each(trials)(
    'freezes $name after its last inspected close and rejects mixed studies',
    ({ name, pages, control }) => {
      const file = join(dir, name);
      vi.setSystemTime(inspected.timestamp + pages.length * H - 1);
      expect(() => freezeForward(file, name)).toThrow(/freeze time/);
      vi.setSystemTime(cutoff - 1);
      expect(() => forwardCommand(['freeze-' + name, file, digest])).toThrow(/Expected freeze/);
      const lock = forwardCommand(['freeze-' + name, file]);
      const manifest = JSON.parse(readFileSync(file, 'utf8'));
      expect(lock.manifestSha256).not.toBe(digest);
      expect(manifest.study).toBe('sora-v2-xor-dai-' + name + '-forward-v1');
      expect(manifest.lastInspectedAt).toBe(inspected.timestamp + pages.length * H);
      for (const page of pages) expect(manifest.files[page]).toBe(sha(readFileSync(page, 'utf8')));
      if (name === 'smart') {
        expect(manifest.inspectedHour.blockHeight).toBe(28735191);
        expect(manifest.earlierInspectedHours.map((row: { blockHeight: number }) => row.blockHeight)).toEqual([
          28734214, 28734709,
        ]);
        expect(manifest.costs.ordinary.sellSwapFeePercent).toBe('0.600000000000000009');
      } else if (name === 'orbit') {
        expect(manifest.files[orbitHour]).toBe('ab84eb1abcb48023e6b5afd4bc5211c5df5b745c741e88a68565e52dee285205');
        expect(manifest.inspectedHour.blockHeight).toBe(28734709);
        expect(manifest.earlierInspectedHours[0].blockHeight).toBe(28734214);
      } else {
        expect(manifest.files).not.toHaveProperty(orbitHour);
      }
      expect(manifest.firstEvidenceClose).toBe(start);
      expect(manifest.candidates.map((c: { quotePolicy: string }) => c.quotePolicy)).toEqual([
        control,
        name === 'smart' ? 'smart-v2' : 'super-smart-' + name,
      ]);
      expect(() => freezeForward(path, name)).toThrow();
      expect(() => checkForward(path, lock.manifestSha256, [])).toThrow(/SHA-256/);
      const original = checkForward(path, digest, []);
      const next = forwardCommand(['check', file, lock.manifestSha256]);
      expect(next.nextPageSeconds).toEqual(original.nextPageSeconds);
      expect(next).toEqual(checkForward(file, lock.manifestSha256, []));
      expect(next).not.toHaveProperty('evidenceSha256', original.evidenceSha256);
      for (const study of ['sora-v2-xor-dai-forward-v1', 'unknown']) {
        const invalid = JSON.stringify({ ...manifest, study });
        writeFileSync(file, invalid);
        expect(() => checkForward(file, sha(invalid), [])).toThrow(/Frozen study changed|Unknown forward study/);
      }
    }
  );

  it.each(trials)(
    'checks the retained anchors, then scores only the new $name interval',
    async ({ name, pages: anchors, control }) => {
      const lead = anchors.length;
      const anchor = inspected.timestamp + lead * H;
      const first = inspected.timestamp + H - 166 * H;
      const file = join(dir, name);
      vi.setSystemTime(anchor + H / 2);
      const lock = freezeForward(file, name);
      const manifest = JSON.parse(readFileSync(file, 'utf8'));
      expect(manifest.firstEvidenceClose).toBe(first);
      expect(manifest.firstWarmupClose).toBe(first + lead * H);
      expect(manifest.firstScoredClose).toBe(anchor + 2 * H);
      const previous = page(100, 66, first);
      for (const asset of Object.values(previous.data)) {
        const z = asset.edges.at(-1)!.node.closeEvidence;
        z.blockHash = inspected.blockHash;
        z.blockHeight = inspected.blockHeight;
        z.nextBlockHeight = z.blockHeight + 1;
        if (z.xorPool) [z.xorPool.baseAssetReserves, z.xorPool.targetAssetReserves] = inspected.pair;
      }
      const pages = [store('one', page(0, 100, first)), store('two', previous)];
      const verify = (files: string[], evidence?: string) => checkForward(file, lock.manifestSha256, files, evidence);
      for (const path of anchors) {
        const conflict = JSON.parse(readFileSync(path, 'utf8'));
        conflict.data.DAI.edges[0].node.closeEvidence.xorPool.baseAssetReserves = '1';
        expect(() => verify([...pages, store('conflict', conflict)])).toThrow(/inspected anchor/);
        pages.push(path);
      }
      const partial = verify(pages);
      expect(partial).toMatchObject({
        precedingHours: lead,
        warmupHours: 166,
        scoredHoursAvailable: 0,
        missingHours: 673,
        nextPageSeconds: null,
      });
      expect(partial.sources.at(-1)).toBe(manifest.files[anchors.at(-1)!]);
      expect(() => verify(pages, partial.evidenceSha256)).toThrow(/partial panel/);
      vi.setSystemTime(anchor + H);
      expect(verify(pages).nextPageSeconds).toEqual({
        greaterThanOrEqualTo: anchor / 1000,
        lessThanOrEqualTo: (anchor + H) / 1000 - 1,
      });
      const next = (offset: number, length: number) =>
        page(offset, length, first + lead * H, manifest.inspectedHour.blockHeight);
      const folder = join(dir, name + '-pages');
      mkdirSync(folder);
      pages.forEach((p, index) => copyFileSync(p, join(folder, '000' + (index + 1) + '.json')));
      const mock = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(next(166, 1)));
      vi.stubGlobal('fetch', mock);
      const resumed = await captureForward(file, lock.manifestSha256, folder);
      expect(resumed).toMatchObject({
        precedingHours: lead,
        warmupHours: 167,
        scoredHoursAvailable: 0,
        missingHours: 672,
      });
      expect(resumed.sources.slice(0, pages.length)).toEqual(partial.sources);
      expect(mock).toHaveBeenCalledTimes(1);
      pages.push(join(folder, '000' + (pages.length + 1) + '.json'));
      vi.setSystemTime(manifest.lastScoredClose);
      for (let i = 167; i < 839; i += 100) {
        pages.push(store('next-' + i, next(i, Math.min(100, 839 - i))));
      }
      const receipt = verify(pages);
      expect(receipt).toMatchObject({ warmupHours: 167, scoredHoursAvailable: 672, missingHours: 0 });
      expect(receipt).not.toHaveProperty('windows');
      const result = verify(pages, receipt.evidenceSha256);
      if (!('windows' in result)) throw new Error('No complete report');
      expect(result.windows).toHaveLength(6);
      expect(result.windows[0].firstClose).toBe(manifest.firstScoredClose);
      expect(result.windows.at(-1)!.lastClose).toBe(manifest.lastScoredClose);
      expect(result.windows[0].outcomes.slice(0, 2).map((outcome) => outcome.policy)).toEqual([
        control,
        name === 'smart' ? 'smart-v2' : 'super-smart-' + name,
      ]);
    }
  );

  it('reports progress without leaking scores or accepting a provisional or future boundary', () => {
    const empty = checkForward(path, digest, []);
    expect(empty.nextPageSeconds).toEqual({
      greaterThanOrEqualTo: (start - H) / 1000,
      lessThanOrEqualTo: (start + 99 * H) / 1000 - 1,
    });
    const pages = [store('one', page(0, 100)), store('two', page(100, 67))];
    expect(() => checkForward(path, digest, pages)).toThrow(/Future/);
    vi.setSystemTime(cutoff);
    const partial = checkForward(path, digest, pages);
    expect(partial).toMatchObject({
      warmupHours: 167,
      scoredHoursAvailable: 0,
      missingHours: 672,
      nextPageSeconds: null,
    });
    expect(partial).not.toHaveProperty('windows');
    vi.setSystemTime(cutoff + H);
    const last = page(167, 1);
    for (const x of [last.data.XOR, last.data.DAI]) x.edges[0].node.closeEvidence.nextTimestamp++;
    expect(() => checkForward(path, digest, [...pages, store('unobserved', last)])).toThrow(/successor/);
    pages.push(store('three', page(167, 1)));
    expect(checkForward(path, digest, pages).scoredHoursAvailable).toBe(1);
    expect(() => checkForward(path, digest, pages, partial.evidenceSha256)).toThrow(/partial panel/);
  });

  it('rejects skipped, repeated, reordered, cross-chain, mispaired and nonfinal hours', () => {
    const a = store('first', page(0, 1));
    const bad = [
      page(2, 1),
      page(0, 1),
      page(1, 2),
      page(1, 1),
      page(1, 1),
      page(1, 1),
      page(1, 1),
      page(1, 1),
      page(1, 1),
    ];
    bad[2].data.DAI.edges.reverse();
    bad[3].data.DAI.edges[0].node.closeEvidence.genesisHash = hash(3);
    bad[4].data.DAI.edges[0].node.closeEvidence.xorPool!.targetAssetId = XOR.address;
    bad[5].data.XOR.pageInfo.hasNextPage = true;
    for (const asset of Object.values(bad[6].data)) asset.edges[0].node.closeEvidence.blockHash = hash(100);
    bad[7].data.XOR.edges[0].node.closeEvidence.blockHash = hash(300);
    bad[8].data.DAI.edges[0].node.closeEvidence.kind = 'hour-close';
    for (const [i, data] of bad.entries()) {
      expect(() => checkForward(path, digest, [a, store('bad-' + i, data)])).toThrow();
    }
  });

  it('binds the overlapping inspected closing block and reserves', () => {
    const frozen = inspected.timestamp + H;
    vi.setSystemTime(frozen - 60_000);
    const file = join(dir, 'second');
    const lock = freezeForward(file);
    const first = frozen - 166 * H;
    const p = page(100, 66, first);
    const pages = [store('one', page(0, 100, first)), store('two', p)];
    expect(() => checkForward(file, lock.manifestSha256, pages)).toThrow(/inspected anchor/);
    for (const asset of Object.values(p.data)) {
      const z = asset.edges.at(-1)!.node.closeEvidence;
      z.blockHash = inspected.blockHash;
      z.blockHeight = inspected.blockHeight;
      z.nextBlockHeight = z.blockHeight + 1;
      if (z.xorPool) [z.xorPool.baseAssetReserves, z.xorPool.targetAssetReserves] = inspected.pair;
    }
    expect(checkForward(file, lock.manifestSha256, [pages[0], store('two', p)]).warmupHours).toBe(166);
  });

  it('scores exactly four disjoint weeks and two disjoint fortnights only for the signed-off capture', () => {
    vi.setSystemTime(end + H);
    const pages = Array.from({ length: 9 }, (_, i) => store(String(i), page(i * 100, Math.min(100, 839 - i * 100))));
    expect(() => checkForward(path, digest, [...pages, store('extra', page(839, 1))])).toThrow(/excess/);
    const receipt = checkForward(path, digest, pages);
    expect(receipt.missingHours).toBe(0);
    expect(receipt).not.toHaveProperty('windows');
    expect(() => checkForward(path, digest, pages, '0'.repeat(64))).toThrow(/reviewed evidence/);
    const report = checkForward(path, digest, pages, receipt.evidenceSha256);
    if (!('windows' in report)) throw new Error('No complete report');
    expect(report.windows).toHaveLength(6);
    for (const hours of [168, 336]) {
      const windows = report.windows.filter((w) => w.hours === hours);
      expect(windows).toHaveLength(672 / hours);
      for (const [index, w] of windows.entries()) {
        expect(w.firstClose).toBe(cutoff + (index * hours + 1) * H);
        expect(w.lastClose).toBe(cutoff + (index + 1) * hours * H);
        expect(w.outcomes).toHaveLength(12);
        expect(w.outcomes.filter((v) => v.lagHours === 2)).toHaveLength(4);
        expect(w.outcomes.filter((v) => v.exitDepthPercent === 50)).toHaveLength(4);
      }
      expect(windows[0].outcomes[0].roundTrips).toBeGreaterThan(0);
      expect(windows[0].outcomes[0].heldDai).toBe('0');
      const last = windows.at(-1)!.outcomes[0];
      expect(last).toMatchObject({
        cashLoss: true,
        markedLoss: true,
        settledChangeXor: '0',
        fills: 1,
        roundTrips: 0,
        networkFeesXor: fees.networkFeeXor,
      });
      expect(last.heldDai).not.toBe('0');
      expect(last.terminalMark).toBe('quoted');
      expect(last.poolFeesXor).not.toBe('0');
      expect(last.cashChangeXor).not.toBe(last.markedChangeXor);
    }
    writeFileSync(pages.at(-1)!, readFileSync(pages.at(-1)!, 'utf8') + '\n');
    expect(() => checkForward(path, digest, pages, receipt.evidenceSha256)).toThrow(/reviewed evidence/);
  });
});
