/** Independent protocol suites install identical offline transports and own a private journal for each case. */
import { afterEach, beforeEach, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  openGoalQualificationArchiveEvaluator,
  type GoalQualificationArchiveEvaluator,
} from '../../../../../scripts/bots/goal-qualification-archive-evaluator';
import type { GoalQualificationArchiveManifest } from '../../../../../scripts/bots/goal-qualification-archive-reader';
import {
  goalQualificationDigest as digest,
  type GoalQualificationEvaluationRequest,
} from '@/features/bot-trading/goal-qualification';
import { syntheticQualificationPlan } from '../../../features/bot-trading/goal-qualification-fixtures';

// Keep the real composition, archive source, clock, signal engine, ledger and durable store.
// Only their lower read-only market/history transports use invented deterministic responses.
const doubles = vi.hoisted(() => ({
  market: vi.fn(),
  catalogMarket: vi.fn(),
  history: vi.fn(),
  quote: vi.fn(),
  fee: vi.fn(),
}));
vi.mock('../../../../../scripts/bots/historical-goal-market-reader', () => ({
  createHistoricalGoalMarketReader: doubles.market,
  createCatalogHistoricalGoalMarketReader: doubles.catalogMarket,
  HistoricalGoalMarketReadError: class extends Error {},
}));
vi.mock('../../../../../scripts/bots/goal-qualification-history-reader', () => ({
  readGoalQualificationHistory: doubles.history,
  GoalQualificationHistoryReadError: class extends Error {},
}));
vi.mock('../../../../../scripts/bots/historical-execution-reader', () => ({
  readHistoricalExecutionQuote: doubles.quote,
  HistoricalExecutionReadError: class extends Error {},
}));
vi.mock('../../../../../scripts/bots/historical-goal-bound-fee-reader', () => ({
  readHistoricalGoalBoundFee: doubles.fee,
  HistoricalGoalBoundFeeReadError: class extends Error {},
}));

const HOUR = 3600000,
  MINUTE = 60000,
  START = 201 * HOUR,
  BASE = 20000;
const hash = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
const jsonSha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const directories: string[] = [];
const evaluators: GoalQualificationArchiveEvaluator[] = [];
const blockAt = (timestampMs: number) => {
  const height = BASE + (timestampMs - START) / MINUTE;
  return { height, hash: hash(height), parentHash: hash(height - 1), timestampMs };
};
/** Prepare a complete 24-hour training episode with a separate, initially unopened validation path. */
async function setup() {
  const directory = await mkdtemp(join(tmpdir(), 'goal-archive-evaluator-'));
  directories.push(directory);
  const plan = syntheticQualificationPlan();
  plan.training = { ...plan.training, startAtMs: START, endAtMs: START + 116 * HOUR };
  plan.validation = { ...plan.validation, startAtMs: START + 118 * HOUR, endAtMs: START + 167 * HOUR };
  plan.candidates[0].strategy = {
    ...plan.candidates[0].strategy,
    kind: 'threshold',
    threshold: '999',
    direction: 'above',
  };
  delete plan.candidates[0].strategy.signalTiming;
  const blocks = Array.from({ length: 1443 }, (_, i) => blockAt(START + (i - 1) * MINUTE));
  const partition = {
    identitySha256: plan.training.identitySha256,
    blocksSha256: jsonSha(blocks),
    receiptSha256: 'a'.repeat(64),
    source: {
      finalizedSource: { height: 100000, hash: hash(100000), receiptSha256: 'b'.repeat(64) },
      schemaAnchor: { height: BASE - 1, hash: hash(BASE - 1) },
    },
  };
  const manifest: GoalQualificationArchiveManifest = {
    protocol: 'goal-qualification-archive-source-v1',
    sourceId: plan.source.sourceId,
    genesisHash: plan.candidates[0].genesisHash,
    denominator: '1',
    warmupHours: 200,
    captureModel: {
      kind: 'fixed-pinned-capture-delays-v1',
      historyReadMs: 1000,
      indexerPublicationDelayMs: 0,
      markReadMs: 100,
      quoteAndFeeReadMs: 100,
    },
    partitions: { training: partition, validation: { ...partition, identitySha256: plan.validation.identitySha256 } },
    accessAuditSha256: 'c'.repeat(64),
    operationalIngestionSha256: ['d'.repeat(64)],
    maximumHttpRequests: 10000,
    maximumResponseBytes: 268435456,
  };
  plan.source = { ...plan.source, manifestSha256: digest(manifest) };
  const paths = {
    training: join(directory, 'training.json'),
    validation: join(directory, 'validation-not-opened.json'),
  };
  const options = {
    directory: join(directory, 'store'),
    plan,
    manifest,
    metadataPaths: paths,
    sourceSha256: plan.source.evaluatorSha256,
    fetch: vi.fn<typeof fetch>(() => Promise.reject(new Error('No network in synthetic composition'))),
  };
  const request: GoalQualificationEvaluationRequest = {
    planSha256: digest(plan),
    candidate: plan.candidates[0],
    candidateSha256: digest(plan.candidates[0]),
    phase: 'training',
    partitionIdentitySha256: plan.training.identitySha256,
    startAtMs: START,
    endAtMs: START + 24 * HOUR,
    episodeIndex: 0,
  };
  const study = join(options.directory, 'studies', digest(plan));
  const open = async () => {
    const evaluator = await openGoalQualificationArchiveEvaluator(options);
    evaluators.push(evaluator);
    return evaluator;
  };
  const writeMetadata = () => writeFile(paths.training, `${JSON.stringify(blocks)}\n`);
  doubles.market.mockImplementation(async () => {
    const blockEvidence: unknown[] = [{ synthetic: true }],
      storageEvidence: unknown[] = [];
    return {
      context: {
        genesisHash: manifest.genesisHash,
        schema: {
          metadataSha256: plan.runtimeProfiles[0].metadataSha256,
          codeHash: plan.runtimeProfiles[0].codeHash,
          runtimeVersion: { specVersion: 130, transactionVersion: 130 },
        },
      },
      evidence: () => ({
        blockEvidence,
        storageEvidence,
        blockReads: storageEvidence.length,
        markReads: storageEvidence.length,
      }),
      readMark: async (height: number) => {
        const block = blockAt(START + (height - BASE) * MINUTE);
        blockEvidence.push({ height, syntheticHeader: true });
        storageEvidence.push({ height, syntheticStorage: true });
        return {
          block,
          poolEvidence: { status: 'present' },
          mark: {
            timestampMs: block.timestampMs,
            blockHash: block.hash,
            kusdReserveCodec: '100000000000000000000000',
            xorReserveCodec: '100000000000000000000000',
          },
        };
      },
    };
  });
  doubles.history.mockImplementation(async (range) => {
    const timestamps = Array.from({ length: 201 }, (_, i) => range.startAtMs + (i + 1) * HOUR);
    return {
      history: {
        history: {
          candles: timestamps.map((timestamp) => ({ timestamp, close: '1', feeClose: '1' })),
          missing: 0,
          denominationVerified: true,
          identity: { genesisHash: manifest.genesisHash, denominator: '1' },
        },
        boundaries: timestamps.map((timestamp) => ({
          kind: 'indexed-finalized-hour-boundary',
          completedAtMs: timestamp,
          genesisHash: manifest.genesisHash,
          denominator: '1',
          closing: {
            height: blockAt(timestamp - MINUTE).height,
            hash: blockAt(timestamp - MINUTE).hash,
            timestampSeconds: (timestamp - MINUTE) / 1000,
          },
          successor: {
            height: blockAt(timestamp).height,
            hash: blockAt(timestamp).hash,
            timestampSeconds: timestamp / 1000,
          },
          arrivalTimeKnown: false,
        })),
      },
      rpcEvidence: [{ syntheticHistory: true }],
    };
  });
  return { directory, plan, manifest, blocks, options, request, study, paths, open, writeMetadata };
}
beforeEach(() => vi.clearAllMocks());
afterEach(async () => {
  for (const evaluator of evaluators.splice(0)) await evaluator.dispose().catch(() => undefined);
  // Each full episode leaves thousands of files. Native recursive removal avoids a JS callback per entry.
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
  vi.restoreAllMocks();
});

export { BASE, HOUR, MINUTE, doubles, evaluators, hash, setup };
