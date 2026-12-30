import { doubles, evaluators, HOUR, setup } from './fixtures/goal-qualification-archive-evaluator';
import { describe, expect, it, vi } from 'vitest';
import { readFile, readdir, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  openGoalQualificationArchiveEvaluator,
  type GoalQualificationArchiveEvaluatorOptions,
  type GoalEpisodeMarketFetchContext,
  type GoalEpisodeFetch,
} from '../../../../scripts/bots/goal-qualification-archive-evaluator';
import { goalQualificationDigest as digest } from '@/features/bot-trading/goal-qualification';

describe('filesystem archive evaluator composition', () => {
  // All three 24-hour episodes sync 1,440 valuations to disk and verify the raw records on replay.
  it('runs the real store/source/clock/signal/ledger composition and replays with metadata removed', async () => {
    const f = await setup();
    await f.writeMetadata();
    let context: Readonly<GoalEpisodeMarketFetchContext> | undefined;
    const factory = vi.fn(async (owned: Readonly<GoalEpisodeMarketFetchContext>) => {
      context = owned;
      expect(Object.isFrozen(owned)).toBe(true);
      expect(Object.isFrozen(owned.request.candidate)).toBe(true);
      expect(owned.request).toEqual(f.request);
      expect(owned.signal.aborted).toBe(false);
      const access = JSON.parse(await readFile(join(f.study, `access-${digest(f.request)}.json`), 'utf8'));
      expect(access.request).toEqual(f.request);
      expect(await readFile(join(f.study, `raw-${digest(f.request)}`, 'composition-metadata.json'), 'utf8')).toContain(
        f.manifest.partitions.training.blocksSha256
      );
      await owned.sink.retainEvidence('synthetic-cache-binding', { requestSha256: digest(owned.request) });
      return { fetch: f.options.fetch, marketFetch: f.options.fetch };
    });
    const evaluator = await openGoalQualificationArchiveEvaluator({ ...f.options, episodeFetch: factory });
    evaluators.push(evaluator);
    const registration = await evaluator.register(f.plan);
    expect(factory).not.toHaveBeenCalled();
    expect(doubles.market).not.toHaveBeenCalled();
    const market = doubles.market.getMockImplementation()!;
    doubles.market.mockImplementationOnce(async (...args) => {
      const access = JSON.parse(await readFile(join(f.study, `access-${digest(f.request)}.json`), 'utf8'));
      expect(access.registrationSha256).toBe(registration.registrationSha256);
      return market(...args);
    });
    const result = await evaluator.evaluate(f.request);
    expect(result.events.filter((event) => event.kind === 'valuation')).toHaveLength(1440);
    expect(result.events.filter((event) => event.kind === 'minimum-output-fill')).toHaveLength(0);
    expect(result.signals).toHaveLength(24);
    expect(result.terminal.accountingAtMs).toBe(f.request.endAtMs);
    expect(result.dataSha256).toBe(f.plan.source.manifestSha256);
    expect(Object.isFrozen(result.events[0])).toBe(true);
    expect(doubles.history).toHaveBeenCalledTimes(24);
    expect(doubles.quote).not.toHaveBeenCalled();
    expect(doubles.fee).not.toHaveBeenCalled();
    expect(f.options.fetch).not.toHaveBeenCalled();
    const complete = JSON.parse(await readFile(join(f.study, `complete-${digest(f.request)}.json`), 'utf8'));
    expect(complete.rawEvidence.some((row: { name: string }) => row.name === 'composition-metadata')).toBe(true);
    expect(complete.rawEvidence.some((row: { name: string }) => row.name === 'synthetic-cache-binding')).toBe(true);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(context!.signal.aborted).toBe(true);
    const source = JSON.parse(await readFile(join(f.study, `raw-${digest(f.request)}`, 'source.json.json'), 'utf8'));
    expect(source.value.registration).toEqual(registration);
    await evaluator.dispose();
    await rm(f.paths.training);
    const reopened = await openGoalQualificationArchiveEvaluator({ ...f.options, episodeFetch: factory });
    evaluators.push(reopened);
    expect(await reopened.register(f.plan)).toEqual(registration);
    doubles.market.mockClear();
    doubles.history.mockClear();
    expect(await reopened.evaluate(f.request)).toEqual(result);
    expect(doubles.market).not.toHaveBeenCalled();
    expect(doubles.history).not.toHaveBeenCalled();
    expect(f.options.fetch).not.toHaveBeenCalled();
    expect(factory).toHaveBeenCalledTimes(1);
  }, 300_000);

  it('does not open either metadata file during construction/registration or an unsealed validation request', async () => {
    const f = await setup(),
      evaluator = await f.open();
    await evaluator.register(f.plan);
    await expect(
      evaluator.evaluate({
        ...f.request,
        phase: 'validation',
        partitionIdentitySha256: f.plan.validation.identitySha256,
        startAtMs: f.plan.validation.startAtMs,
        endAtMs: f.plan.validation.startAtMs + 24 * HOUR,
      })
    ).rejects.toThrow('unsealed-validation');
    expect(doubles.market).not.toHaveBeenCalled();
    expect((await readdir(f.study)).some((file) => file.startsWith('access-'))).toBe(false);
  });

  it.each(['missing', 'symlink', 'oversized', 'malformed', 'wrong-hash', 'wrong-block-shape'] as const)(
    'records a durable failed access for %s metadata, with no retry or alternate phase',
    async (kind) => {
      const f = await setup();
      if (kind === 'symlink') {
        await writeFile(f.paths.validation, JSON.stringify(f.blocks));
        await symlink(f.paths.validation, f.paths.training);
      } else if (kind === 'oversized') {
        await writeFile(f.paths.training, '[]');
        await truncate(f.paths.training, 32 * 1024 * 1024 + 1);
      } else if (kind === 'malformed') await writeFile(f.paths.training, '[{');
      else if (kind === 'wrong-hash') await writeFile(f.paths.training, JSON.stringify(f.blocks.slice(1)));
      else if (kind === 'wrong-block-shape')
        await writeFile(f.paths.training, JSON.stringify(f.blocks.map((b) => ({ ...b, price: 'not-permitted' }))));
      const factory = vi.fn(() => f.options.fetch);
      const evaluator = await openGoalQualificationArchiveEvaluator({ ...f.options, episodeMarketFetch: factory });
      evaluators.push(evaluator);
      await evaluator.register(f.plan);
      await expect(evaluator.evaluate(f.request)).rejects.toThrow('evaluation-failed-no-retry');
      expect(JSON.parse(await readFile(join(f.study, `failed-${digest(f.request)}.json`), 'utf8')).requestSha256).toBe(
        digest(f.request)
      );
      await f.writeMetadata();
      await expect(evaluator.evaluate(f.request)).rejects.toThrow('failed-evaluation-no-retry');
      expect(doubles.market).not.toHaveBeenCalled();
      expect(f.options.fetch).not.toHaveBeenCalled();
      expect(factory).not.toHaveBeenCalled();
    }
  );

  it('copies the fixed plan, manifest and paths synchronously before its first await', async () => {
    const f = await setup(),
      savedPlan = structuredClone(f.plan);
    const opening = openGoalQualificationArchiveEvaluator(f.options);
    f.plan.studyId = 'mutated';
    f.manifest.sourceId = 'mutated';
    f.paths.training = 'relative-mutation';
    const evaluator = await opening;
    evaluators.push(evaluator);
    expect((await evaluator.register(savedPlan)).planSha256).toBe(digest(savedPlan));
    await expect(evaluator.register(f.plan)).rejects.toThrow('different-plan');
  });

  it('rejects accessors without invoking them, source mismatches and relative paths before opening a store', async () => {
    const f = await setup(),
      getter = vi.fn(() => f.plan);
    await expect(
      openGoalQualificationArchiveEvaluator({
        ...f.options,
        get plan() {
          return getter();
        },
      })
    ).rejects.toThrow('option-fields');
    await expect(openGoalQualificationArchiveEvaluator({ ...f.options, sourceSha256: 'f'.repeat(64) })).rejects.toThrow(
      'source-binding'
    );
    await expect(
      openGoalQualificationArchiveEvaluator({ ...f.options, metadataPaths: { ...f.paths, training: 'relative.json' } })
    ).rejects.toThrow('absolute-paths');
    expect(getter).not.toHaveBeenCalled();
    await expect(readFile(join(f.options.directory, 'owner.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('aborts owned active reads on disposal, leaves failed provenance and removes only its journal lock', async () => {
    const f = await setup();
    await f.writeMetadata();
    const evaluator = await f.open();
    await evaluator.register(f.plan);
    let entered!: () => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    doubles.market.mockImplementationOnce(
      async (_input, options) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => reject(new Error('synthetic aborted')), { once: true });
          entered();
        })
    );
    const evaluation = evaluator.evaluate(f.request);
    const rejected = expect(evaluation).rejects.toThrow('evaluation-failed-no-retry');
    await ready;
    const disposal = evaluator.dispose();
    expect(evaluator.dispose()).toBe(disposal);
    await rejected;
    await disposal;
    await expect(evaluator.register(f.plan)).rejects.toThrow('disposed-or-aborted');
    await expect(readFile(join(f.options.directory, 'owner.json'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await readdir(f.study)).some((file) => file.startsWith('failed-'))).toBe(true);
    expect((await readdir(f.study)).some((file) => file.startsWith('complete-'))).toBe(false);
  });

  it('rejects an already aborted signal before acquiring any filesystem ownership', async () => {
    const f = await setup(),
      controller = new AbortController();
    controller.abort();
    await expect(openGoalQualificationArchiveEvaluator({ ...f.options, signal: controller.signal })).rejects.toThrow(
      'disposed-or-aborted'
    );
    await expect(readFile(join(f.options.directory, 'owner.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it.each(['static', 'episode'] as const)(
    'forwards the snapshotted %s market-only lane through the real source after durable access',
    async (lane) => {
      const f = await setup();
      await f.writeMetadata();
      const market = vi.fn<typeof fetch>(async () => new Response('synthetic lane'));
      const changed = vi.fn<typeof fetch>(async () => {
        throw Error('changed lane');
      });
      const options: GoalQualificationArchiveEvaluatorOptions = {
        ...f.options,
        ...(lane === 'static' ? { marketFetch: market } : { episodeMarketFetch: () => market }),
      };
      const opening = openGoalQualificationArchiveEvaluator(options);
      if (lane === 'static') options.marketFetch = changed;
      else options.episodeMarketFetch = () => changed;
      const evaluator = await opening;
      evaluators.push(evaluator);
      await evaluator.register(f.plan);
      doubles.market.mockImplementationOnce(async (_input, readOptions) => {
        const response = await readOptions.fetch('https://mof2.sora.org/', {
          method: 'POST',
          signal: readOptions.signal,
        });
        expect(await new Response(response.body).text()).toBe('synthetic lane');
        throw Error('End synthetic lane probe');
      });
      await expect(evaluator.evaluate(f.request)).rejects.toThrow('evaluation-failed-no-retry');
      expect(market).toHaveBeenCalledTimes(1);
      expect(changed).not.toHaveBeenCalled();
      expect(f.options.fetch).not.toHaveBeenCalled();
      expect((await readdir(f.study)).some((file) => file.startsWith('access-'))).toBe(true);
    }
  );

  it('rejects executable or invalid market-lane options before acquiring the store', async () => {
    const f = await setup(),
      getter = vi.fn();
    await expect(
      openGoalQualificationArchiveEvaluator({
        ...f.options,
        get marketFetch() {
          return getter();
        },
      })
    ).rejects.toThrow('option-fields');
    await expect(openGoalQualificationArchiveEvaluator({ ...f.options, marketFetch: null as never })).rejects.toThrow(
      'market-fetch'
    );
    await expect(
      openGoalQualificationArchiveEvaluator({ ...f.options, episodeMarketFetch: null as never })
    ).rejects.toThrow('episode-market-fetch');
    await expect(
      openGoalQualificationArchiveEvaluator({
        ...f.options,
        marketFetch: f.options.fetch,
        episodeMarketFetch: () => f.options.fetch,
      })
    ).rejects.toThrow('mutually-exclusive-market-fetch');
    await expect(
      openGoalQualificationArchiveEvaluator({
        ...f.options,
        get episodeMarketFetch() {
          return getter();
        },
      })
    ).rejects.toThrow('option-fields');
    expect(getter).not.toHaveBeenCalled();
    await expect(readFile(join(f.options.directory, 'owner.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it.each(['reject', 'invalid-result'] as const)('retains failed access when factory readiness is %s', async (kind) => {
    const f = await setup();
    await f.writeMetadata();
    const evaluator = await openGoalQualificationArchiveEvaluator({
      ...f.options,
      episodeMarketFetch: async () => {
        if (kind === 'reject') throw Error('synthetic preparation failure');
        return null as never;
      },
    });
    evaluators.push(evaluator);
    await evaluator.register(f.plan);
    await expect(evaluator.evaluate(f.request)).rejects.toThrow('evaluation-failed-no-retry');
    await expect(evaluator.evaluate(f.request)).rejects.toThrow('failed-evaluation-no-retry');
    expect(doubles.market).not.toHaveBeenCalled();
    expect(f.options.fetch).not.toHaveBeenCalled();
  });

  it.each(['timeout', 'dispose'] as const)(
    'fences a late factory after %s without opening market reads',
    async (kind) => {
      const f = await setup();
      await f.writeMetadata();
      let context!: Readonly<GoalEpisodeMarketFetchContext>;
      let entered!: () => void;
      let release!: (transport: typeof fetch) => void;
      const ready = new Promise<void>((resolve) => (entered = resolve));
      const evaluator = await openGoalQualificationArchiveEvaluator({
        ...f.options,
        timeoutMs: 1000,
        episodeMarketFetch: (owned) => {
          context = owned;
          entered();
          return new Promise((resolve) => (release = resolve));
        },
      });
      evaluators.push(evaluator);
      await evaluator.register(f.plan);
      const rejected = expect(evaluator.evaluate(f.request)).rejects.toThrow('evaluation-failed-no-retry');
      await ready;
      if (kind === 'dispose') await evaluator.dispose();
      await rejected;
      expect(context.signal.aborted).toBe(true);
      release(f.options.fetch);
      await Promise.resolve();
      await Promise.resolve();
      await expect(context.sink.retainEvidence('late-cache-binding', { late: true })).rejects.toThrow(
        'evidence-sink-closed'
      );
      expect(doubles.market).not.toHaveBeenCalled();
      expect(f.options.fetch).not.toHaveBeenCalled();
      expect((await readdir(f.study)).some((file) => file.startsWith('failed-'))).toBe(true);
      expect((await readdir(f.study)).some((file) => file.startsWith('complete-'))).toBe(false);
    }
  );
});

describe('owned dual-lane episode acquisition', () => {
  it('snapshots the factory and both returned functions, forwarding history and canonical market separately', async () => {
    const f = await setup();
    await f.writeMetadata();
    const ordinary = vi.fn<typeof fetch>(async () => new Response('ordinary'));
    const market = vi.fn<typeof fetch>(async () => new Response('market'));
    const changed = vi.fn<typeof fetch>();
    const lanes = { fetch: ordinary, marketFetch: market };
    const options: GoalQualificationArchiveEvaluatorOptions = { ...f.options, episodeFetch: () => lanes };
    const opening = openGoalQualificationArchiveEvaluator(options);
    options.episodeFetch = () => ({ fetch: changed, marketFetch: changed });
    const evaluator = await opening;
    evaluators.push(evaluator);
    await evaluator.register(f.plan);
    const originalMarket = doubles.market.getMockImplementation()!;
    doubles.market.mockImplementationOnce(async (input, readOptions) => {
      lanes.fetch = changed;
      lanes.marketFetch = changed;
      const response = await readOptions.fetch('https://mof2.sora.org/', {
        method: 'POST',
        signal: readOptions.signal,
      });
      expect(await new Response(response.body).text()).toBe('market');
      return originalMarket(input, readOptions);
    });
    doubles.history.mockImplementationOnce(async (_range, readOptions) => {
      const response = await readOptions.fetch('https://pi.soramitsu.io/graphql', {
        method: 'POST',
        signal: readOptions.signal,
      });
      expect(await new Response(response.body).text()).toBe('ordinary');
      throw Error('End synthetic two-lane probe');
    });
    await expect(evaluator.evaluate(f.request)).rejects.toThrow('evaluation-failed-no-retry');
    expect(ordinary).toHaveBeenCalledTimes(1);
    expect(market).toHaveBeenCalledTimes(1);
    expect(changed).not.toHaveBeenCalled();
    expect(f.options.fetch).not.toHaveBeenCalled();
  });

  it('keeps factory code unopened before metadata verification and a sealed validation access', async () => {
    const f = await setup();
    const factory = vi.fn(() => ({ fetch: f.options.fetch, marketFetch: f.options.fetch }));
    const evaluator = await openGoalQualificationArchiveEvaluator({ ...f.options, episodeFetch: factory });
    evaluators.push(evaluator);
    await evaluator.register(f.plan);
    await expect(
      evaluator.evaluate({
        ...f.request,
        phase: 'validation',
        partitionIdentitySha256: f.plan.validation.identitySha256,
        startAtMs: f.plan.validation.startAtMs,
        endAtMs: f.plan.validation.startAtMs + 24 * HOUR,
      })
    ).rejects.toThrow('unsealed-validation');
    expect((await readdir(f.study)).some((file) => file.startsWith('access-'))).toBe(false);
    await writeFile(f.paths.training, JSON.stringify(f.blocks.slice(1)));
    await expect(evaluator.evaluate(f.request)).rejects.toThrow('evaluation-failed-no-retry');
    expect(factory).not.toHaveBeenCalled();
    expect(doubles.market).not.toHaveBeenCalled();
  });

  it('rejects unsafe dual-lane options and competing factories before filesystem ownership', async () => {
    const f = await setup(),
      getter = vi.fn();
    const factory = () => ({ fetch: f.options.fetch, marketFetch: f.options.fetch });
    await expect(
      openGoalQualificationArchiveEvaluator({
        ...f.options,
        get episodeFetch() {
          return getter();
        },
      })
    ).rejects.toThrow('option-fields');
    await expect(openGoalQualificationArchiveEvaluator({ ...f.options, episodeFetch: null as never })).rejects.toThrow(
      'episode-fetch'
    );
    await expect(
      openGoalQualificationArchiveEvaluator({ ...f.options, episodeFetch: factory, marketFetch: f.options.fetch })
    ).rejects.toThrow('mutually-exclusive-episode-fetch');
    await expect(
      openGoalQualificationArchiveEvaluator({
        ...f.options,
        episodeFetch: factory,
        episodeMarketFetch: () => f.options.fetch,
      })
    ).rejects.toThrow('mutually-exclusive-episode-fetch');
    expect(getter).not.toHaveBeenCalled();
    await expect(readFile(join(f.options.directory, 'owner.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it.each(['throw', 'reject', 'null', 'missing', 'extra', 'getter', 'then-getter', 'inherited'] as const)(
    'retains a failed episode without source reads for a %s factory result',
    async (kind) => {
      const f = await setup();
      await f.writeMetadata();
      const getter = vi.fn();
      const evaluator = await openGoalQualificationArchiveEvaluator({
        ...f.options,
        episodeFetch: () => {
          if (kind === 'throw') throw Error('synthetic failure');
          if (kind === 'reject') return Promise.reject(Error('synthetic failure'));
          if (kind === 'null') return null as never;
          if (kind === 'missing') return { fetch: f.options.fetch } as never;
          if (kind === 'extra') return { fetch: f.options.fetch, marketFetch: f.options.fetch, extra: true } as never;
          if (kind === 'getter')
            return {
              fetch: f.options.fetch,
              get marketFetch() {
                return getter();
              },
            };
          if (kind === 'then-getter')
            return {
              fetch: f.options.fetch,
              marketFetch: f.options.fetch,
              get then() {
                return getter();
              },
            } as never;
          return Object.create({ fetch: f.options.fetch, marketFetch: f.options.fetch });
        },
      });
      evaluators.push(evaluator);
      await evaluator.register(f.plan);
      await expect(evaluator.evaluate(f.request)).rejects.toThrow('evaluation-failed-no-retry');
      await expect(evaluator.evaluate(f.request)).rejects.toThrow('failed-evaluation-no-retry');
      expect(getter).not.toHaveBeenCalled();
      expect(doubles.market).not.toHaveBeenCalled();
      expect(f.options.fetch).not.toHaveBeenCalled();
      expect((await readdir(f.study)).some((file) => file.startsWith('failed-'))).toBe(true);
    }
  );

  it.each(['timeout', 'dispose', 'external-abort'] as const)(
    'fences a late dual-lane result after %s and closes its evidence sink',
    async (kind) => {
      const f = await setup();
      await f.writeMetadata();
      const controller = new AbortController();
      let context!: Readonly<GoalEpisodeMarketFetchContext>;
      let entered!: () => void;
      let release!: (lanes: GoalEpisodeFetch) => void;
      const ready = new Promise<void>((resolve) => (entered = resolve));
      const evaluator = await openGoalQualificationArchiveEvaluator({
        ...f.options,
        signal: controller.signal,
        timeoutMs: 1000,
        episodeFetch: (owned) => {
          context = owned;
          entered();
          return new Promise((resolve) => (release = resolve));
        },
      });
      evaluators.push(evaluator);
      await evaluator.register(f.plan);
      const rejected = expect(evaluator.evaluate(f.request)).rejects.toThrow('evaluation-failed-no-retry');
      await ready;
      if (kind === 'dispose') await evaluator.dispose();
      else if (kind === 'external-abort') controller.abort();
      await rejected;
      expect(context.signal.aborted).toBe(true);
      release({ fetch: f.options.fetch, marketFetch: f.options.fetch });
      await Promise.resolve();
      await Promise.resolve();
      await expect(context.sink.retainEvidence('late-replay', { late: true })).rejects.toThrow('evidence-sink-closed');
      expect(doubles.market).not.toHaveBeenCalled();
      expect(f.options.fetch).not.toHaveBeenCalled();
      expect((await readdir(f.study)).some((file) => file.startsWith('complete-'))).toBe(false);
    }
  );
});
