/** Verify discovery, scheduling and failure propagation without launching another suite. */
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  planSuite,
  runParallelBatch,
  runSuite,
  suiteEnvironment,
  withSuiteCompileCache,
} from '../../../../scripts/testing/run-vitest-suite.mjs';
import { replayPhase, suitePriority } from '../../../../scripts/testing/suite-order.mjs';

const inventory = [
  ['translation', 'translation/catalog'],
  ['unit', 'unit/example'],
  ['unit', 'unit/lib/soraneo-wallet/services/google/backup/mapper'],
  ['unit-scripts', 'unit/scripts/bots/smart-feecover-causality'],
  ['unit-scripts', 'unit/scripts/bots/smart-depth-sweep'],
  ['unit-scripts', 'unit/scripts/bots/goal-qualification-archive-evaluator'],
  ['unit-scripts', 'unit/scripts/other'],
  ['unit-scripts', 'unit/scripts/bots/goal-qualification-archive-evaluator-v2'],
  ['unit-scripts', 'unit/scripts/bots/goal-qualification-archive-evaluator-v3'],
  ['unit-scripts', 'unit/scripts/bots/smart-lastchance-causality'],
  ['unit-scripts', 'unit/scripts/bots/smart-remainder-causality'],
  ['unit-scripts', 'unit/scripts/bots/accumulation-capture'],
  ['unit-scripts', 'unit/scripts/bots/accumulation-opening-capture'],
  ['unit-scripts', 'unit/scripts/bots/smart-replacement-causality'],
  ['unit-scripts', 'unit/scripts/bots/smart-retarget-causality'],
  ['unit-scripts', 'unit/scripts/bots/smart-balance-causality'],
  ['unit-scripts', 'unit/scripts/bots/smart-revisit-causality'],
  ['unit-scripts', 'unit/scripts/bots/smart-resubmit-causality'],
  ['unit-scripts', 'unit/scripts/bots/smart-lifetime-study'],
  ['unit-scripts', 'unit/scripts/bots/smart-execution'],
  ['unit-scripts', 'unit/scripts/bots/smart-regime-switch'],
  ['unit-scripts', 'unit/scripts/bots/smart-hazard-report'],
  ['unit-scripts', 'unit/scripts/bots/super-smart-compare'],
  ['unit-scripts', 'unit/scripts/bots/smart-calibrate-causality'],
  ['unit-scripts', 'unit/scripts/bots/smart-relapse-causality'],
  ['unit-scripts', 'unit/scripts/bots/accumulation-journal-session'],
  ['unit-scripts', 'unit/scripts/bots/accumulation-evidence-bridge'],
  ['unit-scripts', 'unit/scripts/bots/goal-target-runtime-worker'],
  ['unit-scripts', 'unit/scripts/security/embedded-glob-cli'],
].map(([projectName, name]) => ({ projectName, file: resolve('tests/' + name + '.spec.ts') }));

describe('local Vitest suite', () => {
  it('keeps tsx transforms local to each child and preserves caller options without mutating the parent', () => {
    const inherited = Object.freeze({
      NODE_OPTIONS: '--import=./guard.mjs',
      NODE_COMPILE_CACHE: 'shared',
      TSX_DISABLE_CACHE: '',
    });
    const discovery = suiteEnvironment('first', undefined, false, inherited);
    const replay = suiteEnvironment('second', 5, true, inherited);
    expect(discovery).toEqual({
      NODE_OPTIONS: '--import=./guard.mjs',
      NODE_COMPILE_CACHE: 'first',
      TSX_DISABLE_CACHE: '1',
      GOMAXPROCS: '2',
      POLKASWAP_SUITE_ORDER: '1',
      POLKASWAP_SUITE_BENCHMARK: '0',
      VITEST_MAX_WORKERS: '1',
    });
    expect(replay).toEqual({
      ...discovery,
      NODE_COMPILE_CACHE: 'second',
      POLKASWAP_SUITE_BENCHMARK: '1',
      VITEST_MAX_WORKERS: '5',
    });
    expect(inherited.TSX_DISABLE_CACHE).toBe('');
    expect(suiteEnvironment('third', 4, true, { GOMAXPROCS: '1' }).GOMAXPROCS).toBe('1');
  });

  it('assigns every discovered file once, preserves projects and caps parallelism', () => {
    const all = inventory.concat(
      Array.from({ length: 401 }, (_, i) => ({ projectName: 'unit', file: resolve('tests/unit/' + i + '.spec.ts') }))
    );
    const batches = planSuite(all, 32);
    const assigned = batches.flatMap(({ project, files, workers }) => {
      expect(files.length).toBeLessThanOrEqual(200);
      return files.map((file: string) => ({ projectName: project, file: resolve(file), workers }));
    });
    expect(assigned).toHaveLength(all.length);
    for (const row of all) expect(assigned.filter(({ file }) => file === row.file)).toMatchObject([row]);
    expect(inventory.map((row) => assigned.find(({ file }) => file === row.file)?.workers)).toEqual([
      1, 6, 1, 4, 1, 6, 6, 6, 6, 4, 4, 1, 1, 4, 4, 4, 4, 4, 1, 6, 6, 8, 8, 6, 8, 1, 1, 1, 1,
    ]);
    const journals = batches.filter(({ files }) =>
      files.includes('tests/unit/scripts/bots/goal-qualification-archive-evaluator.spec.ts')
    );
    expect(journals).toHaveLength(1);
    expect(journals[0].files).toEqual([
      'tests/unit/scripts/bots/goal-qualification-archive-evaluator.spec.ts',
      'tests/unit/scripts/bots/goal-qualification-archive-evaluator-v2.spec.ts',
      'tests/unit/scripts/bots/goal-qualification-archive-evaluator-v3.spec.ts',
      'tests/unit/scripts/bots/smart-execution.spec.ts',
      'tests/unit/scripts/bots/smart-regime-switch.spec.ts',
      'tests/unit/scripts/bots/smart-calibrate-causality.spec.ts',
    ]);
    expect(planSuite(all, 1).every((batch) => batch.workers === 1)).toBe(true);
    expect(planSuite(all, 8).every((batch) => batch.workers <= 4)).toBe(true);
  });

  it('separates every parallel mode from both the archives and ordinary study files', () => {
    for (const cores of [1, 8, 16, 32]) {
      const batches = planSuite(inventory, cores);
      const replay = batches.find(({ files }) =>
        files.includes('tests/unit/scripts/bots/smart-remainder-causality.spec.ts')
      );
      expect(replay?.workers).toBe(cores >= 32 ? 4 : cores === 1 ? 1 : 2);
      expect(replay?.files).toEqual([
        'tests/unit/scripts/bots/smart-feecover-causality.spec.ts',
        'tests/unit/scripts/bots/smart-lastchance-causality.spec.ts',
        'tests/unit/scripts/bots/smart-remainder-causality.spec.ts',
        'tests/unit/scripts/bots/smart-replacement-causality.spec.ts',
        'tests/unit/scripts/bots/smart-retarget-causality.spec.ts',
        'tests/unit/scripts/bots/smart-balance-causality.spec.ts',
        'tests/unit/scripts/bots/smart-revisit-causality.spec.ts',
        'tests/unit/scripts/bots/smart-resubmit-causality.spec.ts',
      ]);
      const lifetime = batches.find(({ files }) =>
        files.includes('tests/unit/scripts/bots/smart-lifetime-study.spec.ts')
      );
      expect(lifetime?.workers).toBe(1);
      expect(lifetime?.files).not.toContain('tests/unit/scripts/bots/smart-relapse-causality.spec.ts');
      const studies = batches.find(({ files }) =>
        files.includes('tests/unit/scripts/bots/smart-hazard-report.spec.ts')
      );
      expect(studies?.files).toEqual([
        'tests/unit/scripts/bots/smart-hazard-report.spec.ts',
        'tests/unit/scripts/bots/super-smart-compare.spec.ts',
      ]);
    }
  });

  it('isolates the capture clocks from competing journal writers even when worker limits coincide', () => {
    for (const cores of [1, 8, 16, 32]) {
      const batches = planSuite(inventory, cores);
      const capture = batches.find(({ files }) =>
        files.includes('tests/unit/scripts/bots/accumulation-capture.spec.ts')
      );
      expect(capture).toEqual({
        project: 'unit-scripts',
        workers: 1,
        files: [
          'tests/unit/scripts/bots/smart-depth-sweep.spec.ts',
          'tests/unit/scripts/bots/accumulation-capture.spec.ts',
          'tests/unit/scripts/bots/accumulation-opening-capture.spec.ts',
          'tests/unit/scripts/bots/smart-lifetime-study.spec.ts',
          'tests/unit/scripts/bots/accumulation-journal-session.spec.ts',
          'tests/unit/scripts/bots/accumulation-evidence-bridge.spec.ts',
          'tests/unit/scripts/bots/goal-target-runtime-worker.spec.ts',
          'tests/unit/scripts/security/embedded-glob-cli.spec.ts',
        ],
      });
    }
  });

  it('keeps disk writers out of the replay and UI pools even when both projects have a backlog', async () => {
    const journals = [
      'bots/goal-bundle-catalog-metadata',
      'bots/goal-study-bundle-export-v3',
      'bots/goal-target-runtime-replay',
      'ops/migration-relay',
    ].map((path) => 'tests/unit/scripts/' + path + '.spec.ts');
    const capture = 'tests/unit/scripts/bots/accumulation-close-source.spec.ts';
    const studio = 'tests/unit/features/bot-trading/useQuantStudio.spec.ts';
    const all = inventory.concat(
      [...journals, capture].map((file) => ({ projectName: 'unit-scripts', file: resolve(file) })),
      [{ projectName: 'unit', file: resolve(studio) }],
      Array.from({ length: 201 }, (_, i) => ({
        projectName: 'unit',
        file: resolve('tests/unit/ui-' + i + '.spec.ts'),
      })),
      Array.from({ length: 20 }, (_, i) => ({
        projectName: 'unit-scripts',
        file: resolve('tests/unit/scripts/bots/smart-' + i + '-study.spec.ts'),
      }))
    );
    for (const cores of [1, 8, 16, 31, 32]) {
      const seen: string[] = [];
      let active = 0;
      let peak = 0;
      await runSuite(
        (args: string[], workers?: number, id?: number) => {
          if (args[0] === 'list') return JSON.stringify(all);
          const files = args.filter((f) => f.endsWith('.spec.ts'));
          if (files.some((file) => journals.includes(file))) {
            expect(files).toEqual(journals);
            expect(workers).toBe(cores === 1 ? 1 : 2);
            expect(id).toBeUndefined();
            expect(active).toBe(0);
          }
          if (files.includes(capture) || files.includes(studio)) {
            expect(workers).toBe(1);
            expect(id).toBeUndefined();
            expect(active).toBe(0);
          }
          seen.push(...files);
          active += workers!;
          peak = Math.max(peak, active);
          return Promise.resolve().then(() => {
            active -= workers!;
          });
        },
        () => {},
        cores
      );
      expect(peak).toBeLessThanOrEqual(Math.max(1, Math.floor(cores / 2)));
      if (cores === 16) expect(peak).toBe(6);
      expect(seen.map((file) => resolve(file)).sort()).toEqual(all.map((row) => row.file).sort());
    }
  });

  it('runs only the three independent fixtures together between serial work and archives on large hosts', () => {
    const fixtures = ['super-smart-forward', 'smart-prospect-report', 'smart-unwind-ledger'].map(
      (name) => 'tests/unit/scripts/bots/' + name + '.spec.ts'
    );
    const grants = 'tests/unit/scripts/bots/smart-grants.spec.ts';
    const all = inventory.concat(
      [...fixtures, grants].map((file) => ({ projectName: 'unit-scripts', file: resolve(file) }))
    );
    for (const cores of [8, 15, 16, 32]) {
      const batches = planSuite(all, cores);
      const serial = batches.find((b) => b.files.includes(grants))!;
      expect(serial.workers).toBe(1);
      expect(serial.files).toContain('tests/unit/scripts/bots/accumulation-capture.spec.ts');
      const index = batches.findIndex((b) => b.files.includes(fixtures[0]));
      if (cores < 32) {
        expect(batches[index]).toBe(serial);
        expect(serial.files).toEqual(expect.arrayContaining(fixtures));
      } else {
        expect(batches[index]).toEqual({ project: 'unit-scripts', files: fixtures, workers: 3 });
        expect(batches[index - 1].workers).toBe(1);
        expect(batches[index + 1].files).toContain(
          'tests/unit/scripts/bots/goal-qualification-archive-evaluator.spec.ts'
        );
      }
    }
  });

  it('bounds the patch-heavy chronological validators separately from the other studies', () => {
    const names = [
      'anchor',
      'bid',
      'patience',
      'timing',
      'arrival',
      'confirm',
      'expiry',
      'latency',
      'margin',
      'regime',
      'resilience',
      'retry',
      'tempo',
      'wait',
    ];
    const validators = names.map((name) => 'tests/unit/scripts/bots/smart-' + name + '-validation.spec.ts');
    const all = inventory.concat(validators.map((file) => ({ projectName: 'unit-scripts', file: resolve(file) })));
    for (const cores of [1, 4, 16]) {
      const group = planSuite(all, cores).find(({ files }) => files.includes(validators[0]));
      expect(group).toEqual({ project: 'unit-scripts', files: validators, workers: 1 });
    }
    expect(validators).toHaveLength(14);
    const benchmark = planSuite(all, 16, { benchmark: true });
    expect(benchmark.find(({ files }) => files.includes(validators[0]))).toEqual({
      project: 'unit-scripts',
      files: validators,
      workers: 2,
    });
  });

  it('cleans the private Node bytecode directory on both success and failure', () => {
    const first = withSuiteCompileCache((dir: string) => {
      expect(readdirSync(dir)).toEqual([]);
      writeFileSync(join(dir, 'compiled'), 'fixture');
      return dir;
    });
    expect(existsSync(first)).toBe(false);
    let second = '';
    expect(() =>
      withSuiteCompileCache((dir: string) => {
        second = dir;
        expect(dir).not.toBe(first);
        expect(readdirSync(dir)).toEqual([]);
        throw new Error('batch failed');
      })
    ).toThrow('batch failed');
    expect(second).not.toBe('');
    expect(existsSync(second)).toBe(false);
  });

  it('fails closed on a missing project, duplicate file or unexpected path', () => {
    expect(() => planSuite(inventory.slice(1))).toThrow('Missing Vitest projects');
    expect(() => planSuite([...inventory, inventory[0]])).toThrow('duplicate');
    expect(() => planSuite([...inventory, { ...inventory[0], file: resolve('elsewhere.spec.ts') }])).toThrow('Invalid');
    expect(() => planSuite([...inventory, { ...inventory[0], projectName: 'unknown' }])).toThrow('Unexpected');
  });

  it('runs every planned batch exactly once using its assigned worker count', async () => {
    const batches = planSuite(inventory);
    const messages: string[] = [];
    const calls: string[][] = [];
    await runSuite(
      (args: string[], workers?: number) => {
        if (args[0] === 'list') return JSON.stringify(inventory);
        const batch = batches[calls.length];
        expect(workers).toBe(batch.workers);
        expect(args).toEqual([
          'run',
          '--config',
          'vitest.config.mjs',
          '--project',
          batch.project,
          '--reporter=default',
          '--no-cache',
          '--retry=0',
          '--pool=forks',
          ...(batch.workers > 1 ? ['--file-parallelism'] : []),
          '--max-workers=' + batch.workers,
          ...batch.files,
        ]);
        calls.push(args);
      },
      (line: string) => messages.push(line)
    );
    expect(calls).toHaveLength(batches.length);
    expect(messages).toHaveLength(batches.length);
    expect(messages[0]).toBe(`Batch 1/${batches.length} · translation · 1 file · 1 worker`);
  });

  it('uses the ordinary config with no retries or deadline overrides and stops at the first failing process', async () => {
    const calls: string[][] = [];
    const messages: string[] = [];
    await expect(
      runSuite(
        (args: string[]) => {
          calls.push(args);
          if (args[0] === 'list') return JSON.stringify(inventory);
          throw new Error('batch failed');
        },
        (line: string) => messages.push(line)
      )
    ).rejects.toThrow('batch failed');
    expect(messages).toHaveLength(1);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual(['list', '--config', 'vitest.config.mjs', '--filesOnly', '--json']);
    expect(calls[1]).toEqual([
      'run',
      '--config',
      'vitest.config.mjs',
      '--project',
      'translation',
      '--reporter=default',
      '--no-cache',
      '--retry=0',
      '--pool=forks',
      '--max-workers=1',
      'tests/translation/catalog.spec.ts',
    ]);
  });

  it('starts slow reports and ledgers early within their existing batch', () => {
    const ordinary = 'smart-ordinary.spec.ts';
    for (const file of [
      'smart-opening-ledger.spec.ts',
      'smart-slot-value-report.spec.ts',
      'smart-v12-windows.spec.ts',
    ]) {
      expect(suitePriority(file, true)).toBe(suitePriority(ordinary, true));
      expect(suitePriority(file)).toBeGreaterThan(suitePriority(ordinary));
      expect(suitePriority(file)).toBeLessThan(suitePriority('smart-hazard-report.spec.ts'));
    }
  });

  it('packs long studies into the first command and keeps all paths in bounded batches', () => {
    const heavy = ['smart-horizon-legs', 'smart-hazard-report', 'smart-idle-timing-study'];
    const labels = heavy.concat(Array.from({ length: 400 }, (_, i) => 'smart-ordinary-' + i));
    const studies = labels.map((name) => ({
      projectName: 'unit-scripts',
      file: resolve('tests/unit/scripts/bots/' + name + '.spec.ts'),
    }));
    const all = inventory.slice(0, 2).concat(studies);
    const chunks = planSuite(all, 32).filter((b) => b.project === 'unit-scripts');
    expect(chunks.map((b) => b.files.length)).toEqual([135, 134, 134]);
    expect(
      chunks
        .flatMap((b) => b.files)
        .map((f: string) => resolve(f))
        .sort()
    ).toEqual(studies.map((x) => x.file).sort());
    expect(chunks.map((chunk) => chunk.files.filter((f: string) => suitePriority(f) > 0).length)).toEqual([3, 0, 0]);
    const trading = studies.map(({ file }) => ({
      projectName: 'unit',
      file: file.replace('/scripts/bots/', '/features/bot-trading/'),
    }));
    const groups = planSuite(inventory.slice(0, 2).concat(trading, [inventory[6]]), 32).filter(({ files }) =>
      files[0].includes('/features/bot-trading/')
    );
    expect(groups).toHaveLength(3);
    for (const group of groups) {
      expect(group.workers).toBe(8);
      expect(group.files.filter((f: string) => suitePriority(f) > 0)).toHaveLength(1);
    }
    expect(suitePriority('smart-feecover-causality.spec.ts')).toBeGreaterThan(
      suitePriority('smart-retarget-causality.spec.ts')
    );
    expect(suitePriority('smart-lastchance-causality.spec.ts')).toBeGreaterThan(
      suitePriority('smart-remainder-causality.spec.ts')
    );
    expect(suitePriority('smart-relapse-causality.spec.ts')).toBeGreaterThan(
      suitePriority('smart-arrival-causality.spec.ts')
    );
    expect(suitePriority('smart-next-forecast.spec.ts')).toBeGreaterThan(suitePriority('smart-ordinary.spec.ts'));
    expect(suitePriority('goal-bundle-study.spec.ts')).toBeGreaterThan(
      suitePriority('goal-bundle-validation-episode.spec.ts')
    );
    expect(suitePriority('goal-bundle-validation-episode.spec.ts')).toBeGreaterThan(suitePriority('other.spec.ts'));
  });

  it('reserves the wider queues for independent studies on large hosts', () => {
    const more = ['study', 'causality'].flatMap((suffix) =>
      Array.from({ length: 18 }, (_, i) => ({
        projectName: 'unit-scripts',
        file: resolve('tests/unit/scripts/bots/smart-example' + i + '-' + suffix + '.spec.ts'),
      }))
    );
    for (const [cores, studyWorkers, causalityWorkers] of [
      [8, 4, 4],
      [12, 6, 4],
      [16, 6, 4],
      [31, 6, 4],
      [32, 12, 16],
    ]) {
      const batches = planSuite(inventory.concat(more), cores);
      const width = (name: string) =>
        batches.find((b) => b.files.some((file: string) => file.endsWith('/' + name + '.spec.ts')))?.workers;
      expect(width('smart-example0-study')).toBe(studyWorkers);
      expect(width('smart-example0-causality')).toBe(causalityWorkers);
      expect(width('smart-feecover-causality')).toBe(cores >= 32 ? 4 : 2);
      expect(width('smart-depth-sweep')).toBe(1);
      expect(width('goal-qualification-archive-evaluator')).toBe(cores >= 32 ? 6 : 2);
    }
  });

  it('fills only available script slots with single-process replays and leaves full commands intact', () => {
    const scripts = (name: string) => ({
      projectName: 'unit-scripts',
      file: resolve('tests/unit/scripts/bots/' + name + '.spec.ts'),
    });
    const archive = ['smart-recheck-causality', 'smart-unwind-causality'];
    const ordinary = ['smart-next-causality', 'smart-defer-causality', 'smart-horizon-legs', 'smart-requote-replay'];
    const all = inventory.concat([...archive, ...ordinary].map(scripts));
    for (const cores of [8, 16, 32]) {
      const batches = planSuite(all, cores);
      const archiveBatch = batches.find((b) => b.files.includes('tests/unit/scripts/bots/smart-execution.spec.ts'))!;
      const ordinaryBatch = batches.find((b) => b.files.includes('tests/unit/scripts/other.spec.ts'))!;
      expect(archiveBatch.workers).toBe(cores >= 32 ? 8 : 2);
      expect(ordinaryBatch.workers).toBe(cores >= 32 ? 10 : Math.min(6, cores / 2));
      for (const name of [...archive, ...ordinary]) {
        const file = 'tests/unit/scripts/bots/' + name + '.spec.ts';
        expect(replayPhase(file)).toBe(archive.includes(name) ? 'archive' : 'standard');
        expect(archiveBatch.files.includes(file)).toBe(cores >= 32 && archive.includes(name));
        expect(ordinaryBatch.files.includes(file)).toBe(cores >= 32 && ordinary.includes(name));
        expect(suitePriority(file)).toBeGreaterThan(suitePriority('goal-bundle-study.spec.ts'));
      }
      expect(
        batches
          .flatMap((b) => b.files)
          .map((f: string) => resolve(f))
          .sort()
      ).toEqual(all.map((row) => row.file).sort());
    }
    expect(replayPhase('tests/unit/features/bot-trading/smart-next-causality.spec.ts')).toBeUndefined();
    expect(replayPhase('tests/unit/scripts/bots/smart-feecover-causality.spec.ts')).toBeUndefined();
    const full = all.concat(Array.from({ length: 199 }, (_, i) => scripts('ordinary-' + i)));
    const batches = planSuite(full, 32);
    const standard = batches.find((b) => b.files.includes('tests/unit/scripts/other.spec.ts'))!;
    expect(standard.files).toHaveLength(200);
    expect(standard.workers).toBe(6);
    expect(
      batches
        .flatMap((b) => b.files)
        .map((f: string) => resolve(f))
        .sort()
    ).toEqual(full.map((row) => row.file).sort());
  });

  it('uses freed archive slots only after the writers and longest replays have been dispatched', () => {
    const prefix = 'tests/unit/scripts/bots/';
    const paths = (names: string[]) => names.map((name) => prefix + 'smart-' + name + '.spec.ts');
    const archive = paths(['recheck-causality', 'unwind-causality']);
    const tail = paths(['displacement-study', 'idle-timing-study', 'dual-margin-study']);
    const long = paths(['relapse-causality']);
    const extra = paths(Array.from({ length: 16 }, (_, i) => 'extra-' + i + '-causality'));
    const studies = paths(Array.from({ length: 12 }, (_, i) => 'extra-' + i + '-study'));
    for (const cores of [8, 16, 32]) {
      for (const full of [false, true]) {
        const files = [...archive, ...tail, ...(full ? [...extra, ...studies] : [])];
        const all = inventory.concat(files.map((file) => ({ file: resolve(file), projectName: 'unit-scripts' })));
        const batches = planSuite(all, cores);
        const writers = batches.find((b) => b.files.includes(prefix + 'goal-qualification-archive-evaluator.spec.ts'))!;
        expect(writers.workers).toBe(cores === 32 ? 8 : 2);
        for (const file of [...long, ...tail]) expect(writers.files.includes(file)).toBe(full && cores === 32);
        if (full && cores === 32) {
          const ordered = [...writers.files].sort((a, b) => suitePriority(b) - suitePriority(a));
          expect(ordered.slice(0, 3).every((f) => f.includes('goal-qualification-archive-evaluator'))).toBe(true);
          expect(ordered.slice(3, 8).sort()).toEqual(
            [...long, ...archive, ...paths(['execution', 'calibrate-causality'])].sort()
          );
          expect(ordered.slice(8).sort()).toEqual([...tail, ...paths(['regime-switch'])].sort());
          expect(batches.find((b) => b.files.includes(extra[0]))?.workers).toBe(16);
          expect(batches.find((b) => b.files.includes(studies[0]))?.workers).toBe(12);
        }
        expect(
          batches
            .flatMap((b) => b.files)
            .map((f) => resolve(f))
            .sort()
        ).toEqual(all.map((row) => row.file).sort());
      }
    }
  });

  it('borrows two trading forks only when a full archive queue has studies waiting', () => {
    const bots = 'tests/unit/scripts/bots/smart-';
    const trading = 'tests/unit/features/bot-trading/';
    const extra = ['backlog-replay', 'second-entry-study'];
    const companions = ['recheck-causality', 'unwind-causality', 'displacement-study', 'idle-timing-study'];
    for (const [count, ready, workers] of [
      [200, true, 8],
      [201, false, 8],
      [201, true, 10],
    ] as const) {
      const studies = [
        ...companions,
        ...(ready ? ['dual-margin-study'] : []),
        ...extra,
        ...Array.from({ length: 12 }, (_, i) => 'fixture-' + i + '-study'),
      ];
      const all = inventory.concat(
        studies.map((name) => ({ projectName: 'unit-scripts', file: resolve(bots + name + '.spec.ts') })),
        Array.from({ length: count }, (_, i) => ({ projectName: 'unit', file: resolve(trading + i + '.spec.ts') }))
      );
      const batches = planSuite(all, 32);
      const writers = batches.find((b) => b.files.includes(bots + 'execution.spec.ts'))!;
      const trades = batches.filter((b) => b.files.some((file: string) => file.startsWith(trading)));
      expect(writers.workers).toBe(workers);
      expect(trades).toHaveLength(Math.ceil(count / 200));
      for (const batch of trades) expect(batch.workers + writers.workers).toBe(16);
      for (const name of extra) expect(writers.files.includes(bots + name + '.spec.ts')).toBe(workers === 10);
      expect(batches.flatMap((b) => b.files.map((f: string) => resolve(f))).sort()).toEqual(
        all.map((row) => row.file).sort()
      );
    }
    for (const name of ['accumulation-native-journal', 'accumulation-first-admission']) {
      expect(suitePriority(name + '.spec.ts')).toBeGreaterThan(suitePriority('smart-next-causality.spec.ts'));
    }
  });

  it('queues only in-memory comparisons after the causality replays without widening or splitting a command', () => {
    const names = [
      'balance',
      'calibrate',
      'defer',
      'feecover',
      'horizon',
      'lastchance',
      'next',
      'refresh',
      'relapse',
      'remainder',
      'replacement',
      'resubmit',
      'retarget',
      'revisit',
      'shock',
      'split',
      'surge',
    ];
    const prefix = 'tests/unit/scripts/bots/smart-';
    const comparisons = names.map((name) => prefix + name + '-comparison.spec.ts');
    const disk = prefix + 'recheck-comparison.spec.ts';
    for (const file of comparisons) {
      expect(replayPhase(file)).toBe('causality');
      expect(suitePriority(file)).toBeLessThan(suitePriority(prefix + 'bid-causality.spec.ts'));
    }
    expect(replayPhase(disk)).toBeUndefined();
    expect(replayPhase('tests/unit/features/bot-trading/smart-next-comparison.spec.ts')).toBeUndefined();
    for (const [cores, size, moved] of [
      [8, 16, 0],
      [16, 16, 0],
      [32, 15, 0],
      [32, 16, 17],
      [32, 199, 1],
      [32, 200, 0],
    ]) {
      const replays = Array.from({ length: size }, (_, i) => prefix + 'example' + i + '-causality.spec.ts');
      const files = [...comparisons, disk, ...replays];
      const all = inventory
        .slice(0, 2)
        .concat(files.map((file) => ({ projectName: 'unit-scripts', file: resolve(file) })));
      const batches = planSuite(all, cores).filter((b) => b.project === 'unit-scripts');
      expect(batches).toHaveLength(2);
      expect(batches[0].files).toEqual([...comparisons.slice(moved), disk]);
      expect(batches[1].files).toEqual([...replays, ...comparisons.slice(0, moved)]);
      expect(batches[1].workers).toBe(cores < 32 ? 4 : size < 16 ? 8 : 16);
    }
  });

  it('dispatches long reports, guards and runtime acquisitions ahead of ordinary files', () => {
    for (const name of [
      'smart-survival-forks',
      'smart-viability-guard',
      'smart-idle-bound',
      'smart-first-group-report',
      'goal-runtime131-signatures',
      'goal-catalog-target-runtime-acquisition-replay',
    ]) {
      expect(suitePriority(name + '.spec.ts')).toBeGreaterThan(suitePriority('ordinary.spec.ts'));
    }
  });

  it('runs at most one ordinary batch per project concurrently and reserves private phases', async () => {
    const all = inventory.concat([
      { projectName: 'unit', file: resolve('tests/unit/features/bot-trading/goal-qualification.spec.ts') },
      { projectName: 'unit-scripts', file: resolve('tests/unit/scripts/bots/accumulation-standalone-runtime.spec.ts') },
      { projectName: 'unit-scripts', file: resolve('tests/unit/scripts/substrate-inline.spec.ts') },
      { projectName: 'unit-scripts', file: resolve('tests/unit/scripts/bots/smart-expiry-validation.spec.ts') },
    ]);
    for (const cores of [8, 16, 32]) {
      const active = new Set<string>();
      const visited: string[] = [];
      let peak = 0;
      await runSuite(
        (args: string[], workers?: number, id?: number) => {
          if (args[0] === 'list') return JSON.stringify(all);
          const project = args[args.indexOf('--project') + 1];
          const files = args.filter((f) => f.endsWith('.spec.ts'));
          expect(active.has(project)).toBe(false);
          if (
            id !== undefined &&
            files.some((f) => f.endsWith('/goal-qualification.spec.ts') || f.endsWith('/smart-execution.spec.ts'))
          ) {
            expect(cores).toBe(32);
            expect(workers).toBe(project === 'unit' ? 8 : 6);
            expect(files).toHaveLength(project === 'unit' ? 1 : 6);
          } else if (id !== undefined) {
            expect(cores).toBe(32);
            expect(workers).toBe(6);
            expect(files).toEqual([
              project === 'unit' ? 'tests/unit/example.spec.ts' : 'tests/unit/scripts/other.spec.ts',
            ]);
          } else {
            expect(active.size).toBe(0);
          }
          active.add(project);
          visited.push(...files);
          peak = Math.max(peak, active.size);
          return Promise.resolve().then(() => active.delete(project));
        },
        () => {},
        cores
      );
      expect(peak).toBe(cores === 32 ? 2 : 1);
      expect(visited.map((f) => resolve(f)).sort()).toEqual(all.map((x) => x.file).sort());
    }
  });

  it('lets long application queues use spare study forks and drains both projects before causality', async () => {
    const files = (projectName: string, prefix: string, count: number) =>
      Array.from({ length: count }, (_, i) => ({
        projectName,
        file: resolve('tests/unit/' + prefix + i + '.spec.ts'),
      }));
    const scripts = inventory.concat(
      files('unit-scripts', 'scripts/ordinary-', 11),
      files('unit-scripts', 'scripts/bots/smart-study-', 10),
      [{ projectName: 'unit-scripts', file: resolve('tests/unit/scripts/bots/smart-expiry-validation.spec.ts') }]
    );
    const all = scripts.concat(files('unit', 'app/example-', 600));
    const plan = planSuite(all, 32);
    const active = new Map<string, number>();
    const paired: number[][] = [];
    const completed: string[] = [];
    await runSuite(
      (args: string[], workers?: number, id?: number) => {
        if (args[0] === 'list') return JSON.stringify(all);
        const project = args[args.indexOf('--project') + 1];
        const paths = args.filter((f) => f.endsWith('.spec.ts'));
        expect(active.has(project)).toBe(false);
        if (id !== undefined) expect(plan[id - 1]).toEqual({ project, workers, files: paths });
        if (paths.some((f) => f.endsWith('/smart-relapse-causality.spec.ts'))) {
          expect(id).toBeUndefined();
          expect(active.size).toBe(0);
          expect(completed.filter((f) => f.startsWith('tests/unit/app/'))).toHaveLength(600);
        }
        active.set(project, workers!);
        expect([...active.values()].reduce((sum, n) => sum + n, 0)).toBeLessThanOrEqual(16);
        if (active.size === 2) paired.push([active.get('unit-scripts')!, active.get('unit')!]);
        return Promise.resolve().then(() => {
          active.delete(project);
          completed.push(...paths);
        });
      },
      () => {},
      32
    );
    expect(paired).toEqual([
      [12, 4],
      [1, 4],
      [12, 4],
    ]);
    expect(completed.map((f) => resolve(f)).sort()).toEqual(all.map((row) => row.file).sort());
    for (const [rows, cores] of [
      [scripts, 32],
      [all, 12],
    ] as const) {
      const smaller = planSuite(rows, cores);
      expect(smaller.find((b) => b.files.includes('tests/unit/example.spec.ts'))?.workers).toBe(6);
      expect(smaller.find((b) => b.files.includes('tests/unit/scripts/other.spec.ts'))?.workers).toBe(6);
    }
  });

  it('shares trading forks with utilities only on large hosts and keeps connection timers separate', () => {
    const utility = 'tests/unit/utils/index.math.spec.ts';
    const timing = 'tests/unit/utils/connection/index.spec.ts';
    const trading = 'tests/unit/features/bot-trading/goal-qualification.spec.ts';
    const all = inventory.concat(
      [utility, timing, trading].map((file) => ({ file: resolve(file), projectName: 'unit' }))
    );
    for (const cores of [8, 15, 16, 32]) {
      const batches = planSuite(all, cores);
      const group = (path: string) => batches.find((batch) => batch.files.includes(path))!;
      expect(group(utility)).toBe(group(cores >= 32 ? trading : timing));
      expect(group(timing)).toBe(group('tests/unit/example.spec.ts'));
      expect(group(timing)).not.toBe(group(trading));
      expect(group(trading).workers).toBe(cores >= 32 ? 8 : 4);
    }
  });

  it('overlaps trading with the archive writers but isolates the eight-child replay and other writers', async () => {
    const trading = 'tests/unit/features/bot-trading/';
    const roundTrip = trading + 'quant-round-trip.spec.ts';
    const all = inventory.concat(
      [roundTrip, ...Array.from({ length: 201 }, (_, i) => trading + 'example-' + i + '.spec.ts')].map((file) => ({
        projectName: 'unit',
        file: resolve(file),
      }))
    );
    const completed: string[] = [];
    const active = new Set<string>();
    await runSuite(
      (args: string[], workers?: number, id?: number) => {
        if (args[0] === 'list') return JSON.stringify(all);
        const files = args.filter((f) => f.endsWith('.spec.ts'));
        const marker = files[0];
        if (files.includes(roundTrip)) {
          expect(id).toBeUndefined();
          expect(workers).toBe(1);
          expect(active.size).toBe(0);
        } else if (marker.endsWith('goal-qualification-archive-evaluator.spec.ts')) {
          expect(completed).toContain(roundTrip);
          expect(workers).toBe(6);
          expect(id).toBeDefined();
        } else if (marker.startsWith(trading)) {
          expect(workers).toBe(8);
          expect(id).toBeDefined();
          expect([...active]).toEqual(['tests/unit/scripts/bots/goal-qualification-archive-evaluator.spec.ts']);
        } else if (files.includes('tests/unit/scripts/other.spec.ts')) {
          expect(completed).toContain('tests/unit/scripts/bots/goal-qualification-archive-evaluator.spec.ts');
          expect(completed.filter((f) => f.startsWith(trading))).toHaveLength(202);
        }
        active.add(marker);
        const finish = () => {
          active.delete(marker);
          completed.push(...files);
        };
        return marker.endsWith('goal-qualification-archive-evaluator.spec.ts')
          ? new Promise<void>((resolve) =>
              setImmediate(() => {
                finish();
                resolve();
              })
            )
          : Promise.resolve().then(finish);
      },
      () => {},
      32
    );
    expect(completed.map((f) => resolve(f)).sort()).toEqual(all.map((x) => x.file).sort());
  });

  it('drains an already running project after the other fails without starting another batch', async () => {
    const all = inventory.concat(
      Array.from({ length: 201 }, (_, i) => ({
        projectName: 'unit',
        file: resolve('tests/unit/light-' + i + '.spec.ts'),
      }))
    );
    let drained = false;
    const started: string[] = [];
    await expect(
      runSuite(
        (args: string[], workers?: number, id?: number) => {
          if (args[0] === 'list') return JSON.stringify(all);
          if (id === undefined) {
            expect(started).toHaveLength(0);
            return;
          }
          const project = args[args.indexOf('--project') + 1];
          started.push(project);
          if (project === 'unit-scripts') return Promise.reject(new Error('script failure'));
          return new Promise<void>((resolve) =>
            setImmediate(() => {
              drained = true;
              resolve();
            })
          );
        },
        () => {},
        32
      )
    ).rejects.toThrow('script failure');
    expect(started).toEqual(['unit-scripts', 'unit']);
    expect(drained).toBe(true);
  });

  it('keeps the compile directory until asynchronous commands settle, even on failure', async () => {
    let seen = '';
    await expect(
      withSuiteCompileCache(async (dir: string) => {
        seen = dir;
        await Promise.resolve();
        expect(existsSync(dir)).toBe(true);
        throw new Error('asynchronous failure');
      })
    ).rejects.toThrow('asynchronous failure');
    expect(seen).not.toBe('');
    expect(existsSync(seen)).toBe(false);
  });

  it('propagates real child exit failures and launch errors', async () => {
    await expect(runParallelBatch(process.execPath, ['--version'], {}, 3)).resolves.toBeUndefined();
    await expect(runParallelBatch(process.execPath, ['-e', 'process.exitCode = 7'], {}, 5)).rejects.toThrow(
      'batch 5 failed (7)'
    );
    await expect(runParallelBatch(resolve('missing-suite-test-executable'), [], {}, 4)).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });
});

describe('explicit full-suite benchmark', () => {
  it('uses the wide application pool for a full component group and keeps excess mounts in bounded commands', () => {
    const group = (projectName: string, prefix: string, length: number) =>
      Array.from({ length }, (_, i) => ({ projectName, file: resolve('tests/unit/' + prefix + i + '.spec.ts') }));
    const base = inventory.concat(
      group('unit', 'application-', 660),
      group('unit', 'features/bot-trading/trade-', 210),
      group('unit', 'indexer/query-', 32),
      group('unit-scripts', 'scripts/ordinary-', 18),
      group('unit-scripts', 'scripts/bots/smart-secondary-', 405),
      [
        'prospect-report',
        'unwind-ledger',
        'recheck-causality',
        'unwind-causality',
        'requote-replay',
        'displacement-study',
        'idle-timing-study',
        'dual-margin-study',
        'second-entry-study',
        'backlog-replay',
        'anchor-validation',
        'arrival-validation',
        'bid-validation',
        'timing-validation',
      ].map((name) => ({
        projectName: 'unit-scripts',
        file: resolve('tests/unit/scripts/bots/smart-' + name + '.spec.ts'),
      }))
    );
    for (const count of [150, 192, 200, 201]) {
      const all = base.concat(group('unit', 'components/mount-', count));
      const plan = planSuite(all, 16, { benchmark: true });
      const wide = plan.find((batch) => batch.project === 'unit' && batch.workers === 8)!;
      expect(wide.files.every((file: string) => file.includes('/components/'))).toBe(count >= 192 && count <= 200);
      if (count === 192 || count === 200) expect(wide.files).toHaveLength(count);
      expect(
        plan
          .filter((batch) => batch.files.some((name: string) => name.includes('/indexer/')))
          .map((batch) => batch.workers)
      ).toEqual([6, 6]);
      const archive = plan.find((batch) =>
        batch.files.includes('tests/unit/scripts/bots/goal-qualification-archive-evaluator.spec.ts')
      )!;
      expect(archive.files).toContain('tests/unit/scripts/bots/smart-requote-replay.spec.ts');
      expect(archive.workers).toBe(10);
      expect(plan.every((batch) => batch.files.length > 0 && batch.files.length <= 200)).toBe(true);
      expect(plan.flatMap((batch) => batch.files.map((file: string) => resolve(file))).sort()).toEqual(
        all.map(({ file }) => file).sort()
      );
    }
    expect(suitePriority('smart-idle-timing-study.spec.ts')).toBeGreaterThan(
      suitePriority('smart-backlog-replay.spec.ts')
    );
    expect(suitePriority('smart-displacement-study.spec.ts')).toBeGreaterThan(
      suitePriority('smart-dual-margin-study.spec.ts')
    );
  });

  it('keeps the four validators away from standard scripts and drains their application queue before studies', async () => {
    const files = (projectName: string, base: string, length: number) =>
      Array.from({ length }, (_, i) => ({ projectName, file: resolve('tests/unit/' + base + i + '.spec.ts') }));
    const all = inventory.concat(
      files('unit', 'application-', 840),
      files('unit', 'composables/helper-', 12),
      files('unit-scripts', 'scripts/standard-', 16),
      files('unit-scripts', 'scripts/bots/smart-study-', 405),
      ['arrival', 'bid', 'expiry', 'timing'].map((name) => ({
        projectName: 'unit-scripts',
        file: resolve('tests/unit/scripts/bots/smart-' + name + '-validation.spec.ts'),
      }))
    );
    const running = new Set<string>(),
      assigned: string[] = [];
    const ended = new Set<string>();
    await runSuite(
      (args: string[], workers?: number) => {
        if (args[0] === 'list') return JSON.stringify(all);
        const paths = args.filter((arg) => arg.endsWith('.spec.ts'));
        const name = paths.some((path) => path.endsWith('-validation.spec.ts'))
          ? 'validation'
          : paths.some((path) => path.includes('scripts/standard-'))
            ? 'standard'
            : paths[0];
        if (name === 'validation') {
          expect(ended.has('standard')).toBe(true);
          expect(workers).toBe(4);
          expect(paths).toHaveLength(4);
          expect([...running]).toEqual([expect.stringContaining('tests/unit/application-')]);
        }
        if (paths.some((path) => path.includes('scripts/bots/smart-study-')))
          expect(ended.has('validation')).toBe(true);
        if (paths.some((path) => path.includes('/composables/')))
          expect(paths.every((path) => path.includes('/composables/'))).toBe(true);
        running.add(name);
        assigned.push(...paths);
        return Promise.resolve().then(() => {
          running.delete(name);
          ended.add(name);
        });
      },
      () => undefined,
      16,
      { benchmark: true }
    );
    expect(running.size).toBe(0);
    expect(assigned.map((file) => resolve(file)).sort()).toEqual(all.map((row) => row.file).sort());
    const batches = planSuite(all, 16, { benchmark: true });
    const validator = batches.findIndex((batch) =>
      batch.files.some((file: string) => file.endsWith('smart-bid-validation.spec.ts'))
    );
    expect(batches[validator - 1]).toMatchObject({ project: 'unit', workers: 8 });
  });

  it('starts durable evaluations with private fixtures and leaves all fifteen mode children free of application work', async () => {
    const scripts = [
      'smart-grants',
      'smart-viability-snapshot',
      'smart-prospect-report',
      'super-smart-forward',
      'smart-unwind-ledger',
      'smart-recheck-causality',
      'smart-unwind-causality',
      'smart-dual-margin-study',
      'smart-displacement-study',
      'smart-idle-timing-study',
      'smart-backlog-replay',
      'smart-second-entry-study',
      'smart-arrival-validation',
      ...Array.from({ length: 405 }, (_, i) => 'smart-example-' + i + '-study'),
      ...Array.from({ length: 15 }, (_, i) => 'ordinary-' + i),
    ];
    const all = inventory.concat(
      scripts.map((name) => ({
        projectName: 'unit-scripts',
        file: resolve('tests/unit/scripts/bots/' + name + '.spec.ts'),
      })),
      ['quant-round-trip', ...Array.from({ length: 210 }, (_, i) => 'trade-' + i)].map((name) => ({
        projectName: 'unit',
        file: resolve('tests/unit/features/bot-trading/' + name + '.spec.ts'),
      })),
      Array.from({ length: 905 }, (_, i) => ({ projectName: 'unit', file: resolve('tests/unit/ui-' + i + '.spec.ts') }))
    );
    const active = new Map<string, number>();
    const seen: string[] = [],
      pairs: number[][] = [];
    await runSuite(
      (args: string[], workers?: number) => {
        if (args[0] === 'list') return JSON.stringify(all);
        const project = args[args.indexOf('--project') + 1];
        const files = args.filter((file) => file.endsWith('.spec.ts'));
        const has = (name: string) => files.some((file) => file.endsWith('/' + name + '.spec.ts'));
        expect(active.has(project)).toBe(false);
        active.set(project, workers!);
        seen.push(...files);
        const widths = [...active.values()];
        expect(widths.reduce((sum, n) => sum + n, 0)).toBeLessThanOrEqual(16);
        if (widths.length === 2) pairs.push(widths);
        if (has('smart-grants')) {
          expect(widths).toEqual([3]);
          expect(has('smart-depth-sweep')).toBe(true);
          expect(has('smart-viability-snapshot')).toBe(true);
        }
        if (has('goal-qualification-archive-evaluator')) {
          expect(widths).toEqual([1, 10]);
          for (const name of ['smart-prospect-report', 'smart-unwind-ledger', 'super-smart-forward'])
            expect(has(name)).toBe(true);
          expect(has('accumulation-capture')).toBe(false);
        }
        if (has('smart-feecover-causality')) {
          expect(widths).toEqual([5]);
          expect(workers! * 3).toBe(15);
          expect(files).toHaveLength(8);
          expect(has('smart-lastchance-causality')).toBe(true);
        }
        return Promise.resolve().then(() => {
          active.delete(project);
        });
      },
      () => undefined,
      16,
      { benchmark: true }
    );
    expect(pairs).toContainEqual([12, 4]);
    expect(pairs).toContainEqual([4, 12]);
    expect(pairs).toContainEqual([3, 1]);
    expect(seen.map((file) => resolve(file)).sort()).toEqual(all.map((x) => x.file).sort());
    expect(active.size).toBe(0);
  });

  it('requires sixteen available cores and keeps the default desktop schedule unchanged', () => {
    expect(() => planSuite(inventory, 15, { benchmark: true })).toThrow('at least 16 available cores');
    const normal = planSuite(inventory, 16);
    const benchmark = planSuite(inventory, 16, { benchmark: true });
    const width = (plan: typeof normal, file: string) =>
      plan.find((batch) => batch.files.some((name: string) => name.endsWith(file)))?.workers;
    expect(width(normal, 'smart-feecover-causality.spec.ts')).toBe(2);
    expect(width(benchmark, 'smart-feecover-causality.spec.ts')).toBe(4);
    expect(planSuite(inventory, 16)).toEqual(normal);
  });

  it('pairs independent work, drains each phase and runs every discovered case file once', async () => {
    const all = inventory.concat(
      Array.from({ length: 900 }, (_, i) => ({
        projectName: 'unit',
        file: resolve('tests/unit/ui-' + i + '.spec.ts'),
      })),
      Array.from({ length: 16 }, (_, i) => ({
        projectName: 'unit-scripts',
        file: resolve('tests/unit/scripts/tool-' + i + '.spec.ts'),
      })),
      [
        'smart-prospect-report',
        'smart-unwind-ledger',
        'super-smart-forward',
        'smart-arrival-validation',
        ...Array.from({ length: 48 }, (_, i) => 'smart-' + i + '-study'),
      ].map((name) => ({ projectName: 'unit-scripts', file: resolve('tests/unit/scripts/bots/' + name + '.spec.ts') }))
    );
    const active = new Map<string, number>();
    const seen: string[] = [],
      pairs: number[][] = [];
    await runSuite(
      (args: string[], workers?: number) => {
        if (args[0] === 'list') return JSON.stringify(all);
        expect(args).toEqual(expect.arrayContaining(['--no-cache', '--retry=0', '--pool=forks']));
        expect(args.some((arg) => /timeout/i.test(arg))).toBe(false);
        const project = args[args.indexOf('--project') + 1];
        const files = args.filter((arg) => arg.endsWith('.spec.ts'));
        seen.push(...files);
        expect(active.has(project)).toBe(false);
        active.set(project, workers!);
        expect([...active.values()].reduce((sum, n) => sum + n, 0)).toBeLessThanOrEqual(16);
        if (active.size > 1) pairs.push([...active.values()]);
        if (files.some((file) => file.endsWith('smart-0-study.spec.ts'))) expect([...active.values()]).toEqual([16]);
        if (files.some((file) => file.endsWith('smart-arrival-validation.spec.ts'))) expect(workers).toBe(2);
        if (files.some((file) => file.endsWith('accumulation-capture.spec.ts')))
          expect([...active.values()]).toEqual([1]);
        return Promise.resolve().then(() => {
          active.delete(project);
        });
      },
      () => undefined,
      16,
      { benchmark: true }
    );
    expect(pairs).toContainEqual([1, 3]);
    expect(pairs).toContainEqual([12, 4]);
    expect(pairs).toContainEqual([4, 4]);
    expect(seen.map((file) => resolve(file)).sort()).toEqual(all.map((x) => x.file).sort());
    expect(active.size).toBe(0);
  });
});
