// @vitest-environment node
/** All test observations and future clock readings are synthetic. No network or wallet. */
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { captureForward } from '../../../../scripts/bots/super-smart-capture';
import { checkForward, forwardCommand, freezeForward } from '../../../../scripts/bots/super-smart-forward';
import fees from '../../../fixtures/bot-trading/mainnetFees20260914.json';
import inspected from '../../../fixtures/bot-trading/xorDaiSuperPulse20261215.json';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const H = 3_600_000;
const guardedHour = 'docs/reports/bots-xor-dai-super-smart-guarded-hour.json';
const orbitHour = 'docs/reports/bots-xor-dai-super-smart-orbit-hour.json';
const trials = [
  { name: 'curve', pages: [guardedHour], control: 'super-smart-guarded' },
  { name: 'orbit', pages: [guardedHour, orbitHour], control: 'super-smart-curve' },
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
      if (name === 'orbit') {
        expect(manifest.files[orbitHour]).toBe('ab84eb1abcb48023e6b5afd4bc5211c5df5b745c741e88a68565e52dee285205');
        expect(manifest.inspectedHour.blockHeight).toBe(28734709);
        expect(manifest.earlierInspectedHours[0].blockHeight).toBe(28734214);
      } else {
        expect(manifest.files).not.toHaveProperty(orbitHour);
      }
      expect(manifest.firstEvidenceClose).toBe(start);
      expect(manifest.candidates.map((c: { quotePolicy: string }) => c.quotePolicy)).toEqual([
        control,
        'super-smart-' + name,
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
        'super-smart-' + name,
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
