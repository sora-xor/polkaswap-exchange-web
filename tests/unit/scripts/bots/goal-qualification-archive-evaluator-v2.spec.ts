import { doubles, evaluators, setup } from './fixtures/goal-qualification-archive-evaluator';
import { describe, expect, it, vi } from 'vitest';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  openGoalQualificationArchiveEvaluator,
  openGoalQualificationArchiveEvaluatorV2,
  openGoalQualificationArchiveContinuationV2,
} from '../../../../scripts/bots/goal-qualification-archive-evaluator';
import * as studyStore from '../../../../scripts/bots/goal-qualification-study-store';
import {
  goalQualificationDigest as digest,
  GOAL_QUALIFICATION_PROTOCOL_V2,
  GOAL_QUALIFICATION_POLICY_V2,
} from '@/features/bot-trading/goal-qualification';

describe('explicit v2 archive composition', () => {
  it('preserves the complete final valuation and cancelled clock through durable replay', async () => {
    const f = await setup();
    f.plan.protocol = GOAL_QUALIFICATION_PROTOCOL_V2;
    f.plan.policy = GOAL_QUALIFICATION_POLICY_V2;
    if (f.plan.arrivalModel.kind !== 'modeled-finalized-callbacks') throw Error('fixture');
    f.plan.arrivalModel.checkDurationMs = 60000;
    f.options.manifest.protocol = 'goal-qualification-archive-source-v2';
    f.plan.source.manifestSha256 = digest(f.options.manifest);
    f.request.planSha256 = digest(f.plan);
    await expect(openGoalQualificationArchiveEvaluator(f.options)).rejects.toThrow('plan-version');
    await f.writeMetadata();
    const evaluator = await openGoalQualificationArchiveEvaluatorV2(f.options);
    evaluators.push(evaluator);
    expect(evaluator.protocol).toBe('finalized-xyk-execution-validation-v2');
    await evaluator.register(f.plan);
    const result = await evaluator.evaluate(f.request);
    expect(result.protocol).toBe('finalized-xyk-execution-validation-v2');
    expect(result.clock.events.at(-2)).toEqual({ kind: 'deadline-cancel', checkId: 1440, atMs: f.request.endAtMs });
    expect(result.events.filter((e) => e.kind === 'valuation')).toHaveLength(1440);
    expect(result.signals).toHaveLength(24);
    expect(result.signals[0].checkId).toBe(2);
    expect(result.deadlineCancellation).toBeNull();
    await rm(f.options.metadataPaths.training);
    expect(await evaluator.evaluate(f.request)).toEqual(result);
  }, 300_000);
});

describe('explicit acquisition continuation constructor', () => {
  async function v2Fixture() {
    const f = await setup();
    f.plan.protocol = GOAL_QUALIFICATION_PROTOCOL_V2;
    f.plan.policy = GOAL_QUALIFICATION_POLICY_V2;
    f.manifest.protocol = 'goal-qualification-archive-source-v2';
    f.plan.source.manifestSha256 = digest(f.manifest);
    return f;
  }
  it('keeps ordinary v1/v2 constructors separate and passes the exact dependency only to the continuation store', async () => {
    const f = await setup();
    const v1 = vi.spyOn(studyStore, 'openGoalQualificationStudyStore').mockRejectedValue(Error('v1 dispatched'));
    const v2 = vi.spyOn(studyStore, 'openGoalQualificationStudyStoreV2').mockRejectedValue(Error('v2 dispatched'));
    const continued = vi
      .spyOn(studyStore, 'openGoalQualificationStudyContinuationV2')
      .mockRejectedValue(Error('continuation dispatched'));
    await expect(openGoalQualificationArchiveEvaluator(f.options)).rejects.toThrow('v1 dispatched');
    const second = await v2Fixture();
    await expect(openGoalQualificationArchiveEvaluatorV2(second.options)).rejects.toThrow('v2 dispatched');
    const dependency = { preparation: {} as never, completedReplay: vi.fn() };
    await expect(
      openGoalQualificationArchiveContinuationV2(
        { ...second.options, episodeFetch: () => ({ fetch: second.options.fetch, marketFetch: second.options.fetch }) },
        dependency
      )
    ).rejects.toThrow('continuation dispatched');
    expect(v1).toHaveBeenCalledTimes(1);
    expect(v2).toHaveBeenCalledTimes(1);
    expect(continued).toHaveBeenCalledExactlyOnceWith(
      { directory: second.options.directory, sourceSha256: second.options.sourceSha256 },
      dependency
    );
    expect(dependency.completedReplay).not.toHaveBeenCalled();
    expect(doubles.market).not.toHaveBeenCalled();
  });

  it('requires dual replay and an owned continuation proof without falling back or accessing files', async () => {
    const f = await v2Fixture();
    const dependency = { preparation: {} as never, completedReplay: vi.fn() };
    const factory = vi.fn(() => ({ fetch: f.options.fetch, marketFetch: f.options.fetch }));
    await expect(openGoalQualificationArchiveContinuationV2(f.options, dependency)).rejects.toThrow(
      'continuation-episode-fetch-required'
    );
    await expect(
      openGoalQualificationArchiveContinuationV2({ ...f.options, episodeFetch: factory }, dependency)
    ).rejects.toThrow('unowned-preparation');
    await expect(
      openGoalQualificationArchiveContinuationV2({ ...f.options, episodeFetch: factory }, undefined as never)
    ).rejects.toThrow('continuation-dependency');
    const controller = new AbortController();
    controller.abort();
    await expect(
      openGoalQualificationArchiveContinuationV2(
        { ...f.options, episodeFetch: factory, signal: controller.signal },
        dependency
      )
    ).rejects.toThrow('disposed-or-aborted');
    expect(factory).not.toHaveBeenCalled();
    expect(dependency.completedReplay).not.toHaveBeenCalled();
    expect(f.options.fetch).not.toHaveBeenCalled();
    await expect(readFile(join(f.options.directory, 'owner.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
