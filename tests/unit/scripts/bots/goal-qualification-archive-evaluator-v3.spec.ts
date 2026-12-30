import { BASE, doubles, evaluators, hash, MINUTE, setup } from './fixtures/goal-qualification-archive-evaluator';
import { runtimeWasmFixturePath, readRuntimeMetadataHexSync } from '../../../fixtures/bots/runtime-artifacts';
import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  openGoalQualificationArchiveEvaluator,
  openGoalQualificationArchiveEvaluatorV2,
  openGoalQualificationArchiveEvaluatorV3,
  type GoalQualificationArchiveEvaluatorOptions,
  type GoalEpisodeMarketFetchContext,
} from '../../../../scripts/bots/goal-qualification-archive-evaluator';
import * as studyStore from '../../../../scripts/bots/goal-qualification-study-store';
import {
  goalQualificationDigest as digest,
  GOAL_QUALIFICATION_PROTOCOL_V3,
  GOAL_QUALIFICATION_POLICY_V3,
  goalQualificationPolicy,
} from '@/features/bot-trading/goal-qualification';
import * as poolCodec from '../../../../scripts/bots/historical-execution-pool-codec';
import {
  GOAL_TARGET_MODEL_PROTOCOL,
  GOAL_TARGET_COST_PROTOCOL,
  GOAL_TARGET_MODEL_PROFILES,
  GOAL_TARGET_COMPRESSED_SHA256,
  GOAL_CATALOG_TARGET_MODEL_PROTOCOL,
  GOAL_CATALOG_TARGET_SOURCE_PROFILES,
  goalTargetSourceRuntimeProfiles,
  readGoalTargetExecutionModel,
} from '@/features/bot-trading/goal-target-model';
import {
  createGoalRuntimeCatalog,
  type GoalRuntimeCatalog,
} from '@/features/bot-trading/execution-codecs/runtime-catalog';

/** Real public metadata/binary identities with invented flat prices and pool accounts; no market observations. */
async function targetFixture() {
  const f = await setup();
  const metadataHex = readRuntimeMetadataHexSync(130);
  const compressed = new Uint8Array(readFileSync(runtimeWasmFixturePath(131)));
  const sourceHash = (name: string) =>
    createHash('sha256')
      .update(readFileSync(new URL(`../../../../scripts/bots/${name}`, import.meta.url)))
      .digest('hex');
  f.plan.protocol = GOAL_QUALIFICATION_PROTOCOL_V3;
  f.plan.policy = GOAL_QUALIFICATION_POLICY_V3;
  f.plan.executionModel = readGoalTargetExecutionModel({
    protocol: GOAL_TARGET_MODEL_PROTOCOL,
    sourceRuntimeProfile: GOAL_TARGET_MODEL_PROFILES.source,
    targetRuntimeProfile: GOAL_TARGET_MODEL_PROFILES.target,
    targetCompressedSha256: GOAL_TARGET_COMPRESSED_SHA256,
    implementation: {
      hostSha256: sourceHash('goal-target-runtime-host.cjs'),
      stateCodecSha256: sourceHash('goal-target-runtime-state.ts'),
      quoteCodecSha256: sourceHash('goal-target-runtime-quote.ts'),
    },
    stateModel: 'source130-exact-storage-complete-xst-v1',
    fillModel: 'minimum-output-hypothetical-no-market-feedback',
    costPolicy: { protocol: GOAL_TARGET_COST_PROTOCOL, maximumLiveFeeCodec: '2000000000000000' },
  });
  f.plan.runtimeProfiles = [...goalTargetSourceRuntimeProfiles(f.plan.executionModel)];
  if (f.plan.arrivalModel.kind !== 'modeled-finalized-callbacks') throw Error('fixture');
  f.plan.arrivalModel.checkDurationMs = MINUTE;
  f.manifest.protocol = 'goal-qualification-archive-source-v3';
  f.plan.source.manifestSha256 = digest(f.manifest);
  f.request.planSha256 = digest(f.plan);
  const source = f.manifest.partitions.training.source;
  if ('kind' in source) throw Error('legacy fixture source');
  const propertiesKey = poolCodec
    .createHistoricalExecutionPoolCodec({
      genesisHash: f.manifest.genesisHash,
      blockHash: source.schemaAnchor.hash,
      metadataHex,
      runtimeVersion: { specVersion: 130, transactionVersion: 130 },
    })
    .storageKeys().properties;
  const reservesAccountId = `0x${'11'.repeat(32)}`,
    feesAccountId = `0x${'22'.repeat(32)}`;
  const properties = `${reservesAccountId}${feesAccountId.slice(2)}`;
  const oldMarket = doubles.market.getMockImplementation()!;
  doubles.market.mockImplementation(async (...args) => {
    const reader = await oldMarket(...args);
    reader.context.schemaAnchor = source.schemaAnchor;
    const raw = reader.evidence();
    raw.blockEvidence.splice(0, 1, {
      method: 'state_getMetadata',
      params: [source.schemaAnchor.hash],
      responseBody: JSON.stringify({ result: metadataHex }),
    });
    const read = reader.readMark;
    reader.readMark = async (height: number) => {
      const result = await read(height);
      raw.storageEvidence[raw.storageEvidence.length - 1] = {
        blockHash: result.block.hash,
        responseBody: JSON.stringify({
          result: [{ block: result.block.hash, changes: [[propertiesKey, properties]] }],
        }),
      };
      result.poolEvidence.accounts = { reservesAccountId, feesAccountId };
      return result;
    };
    return reader;
  });
  const options: GoalQualificationArchiveEvaluatorOptions = { ...f.options, targetCompressedBytes: compressed };
  return { ...f, options, compressed, study: join(options.directory, 'studies', digest(f.plan)) };
}

let catalogPromise: Promise<GoalRuntimeCatalog> | undefined;
/** Metadata ownership only: this fixture never collects a block or opens a market/history source. */
function ownedCatalog() {
  return (catalogPromise ??= (async () => {
    const sourceMetadata = readRuntimeMetadataHexSync;
    return createGoalRuntimeCatalog({
      source128MetadataHex: await sourceMetadata(128),
      source129MetadataHex: await sourceMetadata(129),
      source130MetadataHex: await sourceMetadata(130),
      target131MetadataHex: readRuntimeMetadataHexSync(131),
    });
  })());
}

/** The existing V3 fixture with an explicit catalog model and both matching source kinds. */
async function catalogFixture() {
  const f = await targetFixture(),
    catalog = await ownedCatalog(),
    legacy = f.plan.executionModel!;
  f.plan.executionModel = readGoalTargetExecutionModel({
    protocol: GOAL_CATALOG_TARGET_MODEL_PROTOCOL,
    sourceRuntimeProfiles: GOAL_CATALOG_TARGET_SOURCE_PROFILES,
    targetRuntimeProfile: legacy.targetRuntimeProfile,
    targetCompressedSha256: legacy.targetCompressedSha256,
    implementation: {
      ...legacy.implementation,
      catalogCodecSha256: createHash('sha256')
        .update(
          await readFile(
            new URL('../../../../src/features/bot-trading/execution-codecs/runtime-catalog.ts', import.meta.url)
          )
        )
        .digest('hex'),
    },
    catalogSha256: catalog.catalogSha256,
    stateModel: 'catalog-source-exact-storage-complete-xst-v1',
    fillModel: legacy.fillModel,
    costPolicy: legacy.costPolicy,
  });
  f.plan.runtimeProfiles = [...goalTargetSourceRuntimeProfiles(f.plan.executionModel)];
  f.plan.policy = goalQualificationPolicy(GOAL_QUALIFICATION_PROTOCOL_V3, f.plan.executionModel);
  for (const partition of Object.values(f.manifest.partitions))
    partition.source = {
      kind: 'catalog-source-v1',
      finalizedSource: partition.source.finalizedSource,
      schemaAnchors: ([128, 129, 130] as const).map((specVersion, index) => ({
        specVersion,
        height: BASE - 3 + index,
        hash: hash(BASE - 3 + index),
      })),
    };
  f.plan.source.manifestSha256 = digest(f.manifest);
  f.request.planSha256 = digest(f.plan);
  f.options.catalog = catalog;
  return { ...f, catalog };
}

describe('catalog admission before one-shot archive registration', () => {
  it.each(['missing', 'cloned'] as const)('rejects a %s catalog before opening the store', async (kind) => {
    const f = await catalogFixture(),
      store = vi.spyOn(studyStore, 'openGoalQualificationStudyStoreV3');
    if (kind === 'missing') delete f.options.catalog;
    else f.options.catalog = { ...f.catalog };
    await expect(openGoalQualificationArchiveEvaluatorV3(f.options)).rejects.toThrow();
    expect(store).not.toHaveBeenCalled();
    await expect(readdir(f.options.directory)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(f.options.fetch).not.toHaveBeenCalled();
    expect(doubles.catalogMarket).not.toHaveBeenCalled();
    expect(doubles.history).not.toHaveBeenCalled();
  });

  it('rejects an owned catalog supplied to the old source130 model before opening the store', async () => {
    const f = await targetFixture(),
      store = vi.spyOn(studyStore, 'openGoalQualificationStudyStoreV3');
    f.options.catalog = await ownedCatalog();
    await expect(openGoalQualificationArchiveEvaluatorV3(f.options)).rejects.toThrow('catalog-model');
    expect(store).not.toHaveBeenCalled();
    await expect(readdir(f.options.directory)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(f.options.fetch).not.toHaveBeenCalled();
    expect(doubles.market).not.toHaveBeenCalled();
  });

  it.each(['training', 'validation'] as const)(
    'rejects a mismatched %s source before opening the store, even with a genuine catalog',
    async (phase) => {
      const f = await catalogFixture(),
        store = vi.spyOn(studyStore, 'openGoalQualificationStudyStoreV3');
      f.manifest.partitions[phase].source = {
        finalizedSource: f.manifest.partitions[phase].source.finalizedSource,
        schemaAnchor: { height: BASE - 1, hash: hash(BASE - 1) },
      };
      // Keep the untrusted manifest self-consistent; the model/source mismatch itself must reject.
      f.plan.source.manifestSha256 = digest(f.manifest);
      await expect(openGoalQualificationArchiveEvaluatorV3(f.options)).rejects.toThrow('metadata-source-model');
      expect(store).not.toHaveBeenCalled();
      await expect(readdir(f.options.directory)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(f.options.fetch).not.toHaveBeenCalled();
      expect(doubles.catalogMarket).not.toHaveBeenCalled();
      expect(doubles.history).not.toHaveBeenCalled();
    }
  );

  it('opens and disposes a legitimate catalog composition without registration or economic reads', async () => {
    const f = await catalogFixture(),
      store = vi.spyOn(studyStore, 'openGoalQualificationStudyStoreV3');
    const evaluator = await openGoalQualificationArchiveEvaluatorV3(f.options);
    evaluators.push(evaluator);
    expect(store).toHaveBeenCalledTimes(1);
    expect(evaluator.protocol).toBe('finalized-xyk-execution-validation-v3');
    expect(await readdir(join(f.options.directory, 'studies'))).toEqual([]);
    await evaluator.dispose();
    expect(f.options.fetch).not.toHaveBeenCalled();
    for (const double of Object.values(doubles)) expect(double).not.toHaveBeenCalled();
    await expect(readFile(f.paths.training)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(f.paths.validation)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('V3 archive publication capacity forwarding', () => {
  it.each([0, -1, 1.5, NaN, Infinity, 512 * 1024 * 1024 + 1, Number.MAX_SAFE_INTEGER])(
    'rejects invalid capacity %s before opening the store',
    async (limit) => {
      const f = await targetFixture(),
        store = vi.spyOn(studyStore, 'openGoalQualificationStudyStoreV3');
      await expect(
        openGoalQualificationArchiveEvaluatorV3({ ...f.options, maximumRawEvidenceBytesPerEpisode: limit })
      ).rejects.toThrow();
      expect(store).not.toHaveBeenCalled();
      await expect(readdir(f.options.directory)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(f.options.fetch).not.toHaveBeenCalled();
    }
  );

  it.each([1, 2] as const)('keeps the V3 option out of the v%s constructor', async (version) => {
    const f = await setup(),
      open = version === 1 ? openGoalQualificationArchiveEvaluator : openGoalQualificationArchiveEvaluatorV2;
    await expect(open({ ...f.options, maximumRawEvidenceBytesPerEpisode: 1024 })).rejects.toThrow('option-fields');
    await expect(readdir(f.options.directory)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(f.options.fetch).not.toHaveBeenCalled();
  });

  it('snapshots and enforces the ceiling on composition evidence before any factory or market read', async () => {
    const f = await targetFixture(),
      store = vi.spyOn(studyStore, 'openGoalQualificationStudyStoreV3'),
      factory = vi.fn(async () => f.options.fetch!),
      options = { ...f.options, maximumRawEvidenceBytesPerEpisode: 1, episodeMarketFetch: factory };
    const pending = openGoalQualificationArchiveEvaluatorV3(options);
    options.maximumRawEvidenceBytesPerEpisode = 512 * 1024 * 1024;
    const evaluator = await pending;
    evaluators.push(evaluator);
    expect(store).toHaveBeenCalledWith(expect.objectContaining({ maximumRawEvidenceBytesPerEpisode: 1 }));
    await evaluator.register(f.plan);
    await f.writeMetadata();
    await expect(evaluator.evaluate(f.request)).rejects.toThrow('evaluation-failed-no-retry');
    expect(factory).not.toHaveBeenCalled();
    expect(doubles.market).not.toHaveBeenCalled();
    expect(f.options.fetch).not.toHaveBeenCalled();
    expect(await readdir(join(f.study, `raw-${digest(f.request)}`))).toEqual([]);
    expect(await readdir(f.study)).toContain(`failed-${digest(f.request)}.json`);
    expect(await readdir(f.study)).not.toContain(`complete-${digest(f.request)}.json`);
  });

  it('uses the same retained-byte ceiling for cache factory evidence', async () => {
    const f = await targetFixture(),
      factory = vi.fn(async ({ sink }: GoalEpisodeMarketFetchContext) => {
        await sink.retainEvidence('synthetic-cache', { text: 'x'.repeat(8192) });
        return f.options.fetch!;
      });
    const evaluator = await openGoalQualificationArchiveEvaluatorV3({
      ...f.options,
      maximumRawEvidenceBytesPerEpisode: 4096,
      episodeMarketFetch: factory,
    });
    evaluators.push(evaluator);
    await evaluator.register(f.plan);
    await f.writeMetadata();
    await expect(evaluator.evaluate(f.request)).rejects.toThrow('evaluation-failed-no-retry');
    expect(factory).toHaveBeenCalledTimes(1);
    expect(doubles.market).not.toHaveBeenCalled();
    expect(f.options.fetch).not.toHaveBeenCalled();
    expect(await readdir(join(f.study, `raw-${digest(f.request)}`))).toEqual(['composition-metadata.json']);
    expect(await readdir(f.study)).toContain(`failed-${digest(f.request)}.json`);
  });
});

describe('explicit v3 archive evaluator composition', () => {
  it('copies the binary before the first await and runs a full invented hold episode through actual v3 store/source/clock', async () => {
    const f = await targetFixture();
    await f.writeMetadata();
    const replayBinary = new Uint8Array(f.compressed);
    const derivePool = vi.spyOn(poolCodec, 'createHistoricalExecutionPoolCodec');
    const v3Store = vi.spyOn(studyStore, 'openGoalQualificationStudyStoreV3');
    const v2Store = vi.spyOn(studyStore, 'openGoalQualificationStudyStoreV2');
    const v1Store = vi.spyOn(studyStore, 'openGoalQualificationStudyStore');
    const iterator = vi.fn(() => {
      throw Error('caller iterator must not execute');
    });
    const slice = vi.fn(() => {
      throw Error('caller slice must not execute');
    });
    Object.defineProperties(f.compressed, { [Symbol.iterator]: { value: iterator }, slice: { value: slice } });
    const opening = openGoalQualificationArchiveEvaluatorV3(f.options);
    // Source construction rechecks the binary pin after async store and metadata I/O.
    f.compressed.fill(0);
    const evaluator = await opening;
    evaluators.push(evaluator);
    expect(v3Store).toHaveBeenCalledTimes(1);
    expect(v2Store).not.toHaveBeenCalled();
    expect(v1Store).not.toHaveBeenCalled();
    expect(iterator).not.toHaveBeenCalled();
    expect(slice).not.toHaveBeenCalled();
    expect(evaluator.protocol).toBe('finalized-xyk-execution-validation-v3');
    const registration = await evaluator.register(f.plan);
    expect(doubles.market).not.toHaveBeenCalled();
    const readMarket = doubles.market.getMockImplementation()!;
    doubles.market.mockImplementationOnce(async (...args) => {
      const access = JSON.parse(await readFile(join(f.study, `access-${digest(f.request)}.json`), 'utf8'));
      expect(access.registrationSha256).toBe(registration.registrationSha256);
      return readMarket(...args);
    });
    const result = await evaluator.evaluate(f.request);
    expect(result.protocol).toBe('finalized-xyk-execution-validation-v3');
    expect(result.events.filter((event) => event.kind === 'valuation')).toHaveLength(1440);
    expect(result.events.filter((event) => event.kind === 'minimum-output-fill')).toHaveLength(0);
    expect(result.signals).toHaveLength(24);
    expect(result.clock.events.at(-2)).toEqual({ kind: 'deadline-cancel', checkId: 1440, atMs: f.request.endAtMs });
    expect(result.deadlineCancellation).toBeNull();
    expect(result.terminal.accountingAtMs).toBe(f.request.endAtMs);
    const rawDirectory = join(f.study, `raw-${digest(f.request)}`);
    const openingEvidence = JSON.parse(await readFile(join(rawDirectory, 'opening.json.json'), 'utf8'));
    expect(openingEvidence.value.runtimeProfile).toEqual(GOAL_TARGET_MODEL_PROFILES.source);
    expect(result.opening.evidenceSha256).toBe(digest(openingEvidence.value));
    // Every 64-state shard retains its own metadata despite sharing one immutable schema.
    const shards = Math.ceil((1440 + 2) / 64);
    expect(doubles.market).toHaveBeenCalledTimes(shards);
    expect(derivePool).toHaveBeenCalledTimes(1);
    const files = new Set(await readdir(rawDirectory));
    for (let i = 1; i <= shards; i++) expect(files.has(`market-schema-${i}.json.json`)).toBe(true);
    expect(doubles.history).toHaveBeenCalledTimes(24);
    expect(doubles.quote).not.toHaveBeenCalled();
    expect(doubles.fee).not.toHaveBeenCalled();
    expect(f.options.fetch).not.toHaveBeenCalled();
    const complete = JSON.parse(await readFile(join(f.study, `complete-${digest(f.request)}.json`), 'utf8'));
    expect(complete.evidence).toEqual(result);
    expect(complete.rawEvidence.some((row: { name: string }) => row.name === 'composition-metadata')).toBe(true);
    const originalRecord = await readFile(join(f.study, 'registration.json'), 'utf8');
    await evaluator.dispose();
    await rm(f.paths.training);
    doubles.market.mockClear();
    doubles.history.mockClear();
    const replay = await openGoalQualificationArchiveEvaluatorV3({ ...f.options, targetCompressedBytes: replayBinary });
    evaluators.push(replay);
    expect(await replay.register(f.plan)).toEqual(registration);
    expect(await replay.evaluate(f.request)).toEqual(result);
    expect(doubles.market).not.toHaveBeenCalled();
    expect(doubles.history).not.toHaveBeenCalled();
    expect(f.options.fetch).not.toHaveBeenCalled();
    expect(await readFile(join(f.study, 'registration.json'), 'utf8')).toBe(originalRecord);
  }, 300_000);

  it.each([1, 2] as const)(
    'the v%s constructor rejects a v3 plan and target-only option before store access',
    async (version) => {
      const f = await targetFixture();
      const open = version === 1 ? openGoalQualificationArchiveEvaluator : openGoalQualificationArchiveEvaluatorV2;
      await expect(open(f.options)).rejects.toThrow('option-fields');
      const oldOptions = { ...f.options };
      delete oldOptions.targetCompressedBytes;
      await expect(open(oldOptions)).rejects.toThrow('plan-version');
      await expect(readdir(f.options.directory)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(doubles.market).not.toHaveBeenCalled();
      expect(f.options.fetch).not.toHaveBeenCalled();
    }
  );

  it.each(['missing-binary', 'changed-binary', 'shared-binary', 'source', 'manifest'] as const)(
    'rejects %s before store, metadata or transport access',
    async (kind) => {
      const f = await targetFixture();
      if (kind === 'missing-binary') delete f.options.targetCompressedBytes;
      if (kind === 'changed-binary') f.compressed[0] ^= 1;
      if (kind === 'shared-binary') {
        const shared = new Uint8Array(new SharedArrayBuffer(f.compressed.byteLength));
        shared.set(f.compressed);
        f.options.targetCompressedBytes = shared;
      }
      if (kind === 'source') f.options.sourceSha256 = 'f'.repeat(64);
      if (kind === 'manifest') f.manifest.sourceId = 'wrong-manifest';
      await expect(openGoalQualificationArchiveEvaluatorV3(f.options)).rejects.toThrow();
      await expect(readdir(f.options.directory)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(doubles.market).not.toHaveBeenCalled();
      expect(doubles.history).not.toHaveBeenCalled();
      expect(f.options.fetch).not.toHaveBeenCalled();
    }
  );

  it.each(['missing-model', 'target-role', 'zero-cap'] as const)(
    'rejects %s at registration before a durable access or transport read',
    async (kind) => {
      const f = await targetFixture();
      if (kind === 'missing-model') delete f.plan.executionModel;
      if (kind === 'target-role') f.plan.runtimeProfiles = [GOAL_TARGET_MODEL_PROFILES.target];
      if (kind === 'zero-cap')
        f.plan.executionModel = {
          ...f.plan.executionModel!,
          costPolicy: { ...f.plan.executionModel!.costPolicy, maximumLiveFeeCodec: '0' },
        };
      const evaluator = await openGoalQualificationArchiveEvaluatorV3(f.options);
      evaluators.push(evaluator);
      await expect(evaluator.register(f.plan)).rejects.toThrow();
      expect(await readdir(join(f.options.directory, 'studies'))).toEqual([]);
      expect(doubles.market).not.toHaveBeenCalled();
      expect(doubles.history).not.toHaveBeenCalled();
      expect(f.options.fetch).not.toHaveBeenCalled();
    }
  );

  it('rejects a changed implementation pin before market data, preserving the attempted access as failed', async () => {
    const f = await targetFixture();
    const model = f.plan.executionModel;
    if (!model || model.protocol !== GOAL_TARGET_MODEL_PROTOCOL) throw Error('legacy fixture model');
    f.plan.executionModel = {
      ...model,
      implementation: {
        ...model.implementation,
        stateCodecSha256: '0'.repeat(64),
      },
    };
    f.request.planSha256 = digest(f.plan);
    const study = join(f.options.directory, 'studies', digest(f.plan));
    await f.writeMetadata();
    const evaluator = await openGoalQualificationArchiveEvaluatorV3(f.options);
    evaluators.push(evaluator);
    await evaluator.register(f.plan);
    await expect(evaluator.evaluate(f.request)).rejects.toThrow('evaluation-failed-no-retry');
    expect(doubles.market).not.toHaveBeenCalled();
    expect(doubles.history).not.toHaveBeenCalled();
    expect(f.options.fetch).not.toHaveBeenCalled();
    expect(await readdir(study)).toContain(`failed-${digest(f.request)}.json`);
    expect(await readdir(study)).not.toContain(`complete-${digest(f.request)}.json`);
  });
});
