#!/usr/bin/env node
/** Run all local Vitest projects once, with bounded file parallelism and the usual isolation. */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempDisposableSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isChronologicalValidator, replayPhase, suitePriority } from './suite-order.mjs';
import { resolveYarnEntry } from './run-vitest-unit.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const projects = ['translation', 'unit-scripts', 'unit'];
const config = ['--config', 'vitest.config.mjs'];
const maxFiles = 200;
const workerLimits = {
  serial: 1,
  grants: 3,
  backup: 1,
  roundTrip: 1,
  fixtures: 3,
  journals: 2,
  archive: 6,
  trading: 8,
  standard: 6,
  validation: 1,
  studies: 12,
  causality: 16,
  modes: 4,
};
// Leave headroom for Vite, replay children and the filesystem. The two-project
// schedule below requires room for all 16 forks before any children are counted.
const pairedWorkers = 16;
const singleProjectLimits = {
  ...workerLimits,
  archive: 2,
  trading: 4,
  studies: 6,
  causality: 4,
  modes: 2,
};

/** Give worker pools and large snapshot builders room before starting the independent replays. */
function resourceGroup(project, file, largeHost, benchmark) {
  if (project === 'translation') return 'serial';
  if (project === 'unit') {
    // Round Trip starts up to eight replay children. Studio computes all views
    // in the foreground while its refresh timers and unmount checks run.
    if (file.endsWith('/google/backup/mapper.spec.ts')) return benchmark ? 'backup' : 'serial';
    if (file.endsWith('/bot-trading/quant-round-trip.spec.ts')) return benchmark ? 'roundTrip' : 'serial';
    if (!benchmark && file.endsWith('/bot-trading/useQuantStudio.spec.ts')) return 'serial';
    // The trading queue normally empties before the archive syncs finish. Keep the
    // connection tests with their short real timers in the smaller application pool.
    if (largeHost && file.startsWith('tests/unit/utils/') && !file.startsWith('tests/unit/utils/connection/'))
      return 'trading';
    if (benchmark && (file.startsWith('tests/unit/composables/') || file.startsWith('tests/unit/indexer/')))
      return 'trading';
    return file.startsWith('tests/unit/features/bot-trading/') ? 'trading' : 'standard';
  }
  const name = basename(file, '.spec.ts');
  // The two grant pools start five children each. Keep them clear of the eight-child UI replay.
  if (
    [
      'smart-grants',
      'smart-depth-sweep',
      'smart-grant-replays',
      'smart-viability-snapshot',
      'smart-calibrate-snapshot',
      'smart-sizing-snapshot',
      'smart-unwind-inputs',
    ].includes(name)
  )
    return benchmark ? 'grants' : 'serial';
  // These three use private inputs and launch at most five replay children between them.
  if (['super-smart-forward', 'smart-prospect-report', 'smart-unwind-ledger'].includes(name))
    return largeHost ? 'fixtures' : 'serial';
  if (
    [
      // These captures persist RPC records within real monotonic observation windows.
      'accumulation-capture',
      'accumulation-opening-capture',
      'accumulation-close-source',
      // Each of the four rejection paths persists a fresh journal and verifies a real subprocess.
      'accumulation-journal-session',
      // Real Python handoff and blocked-worker termination have strict elapsed-time checks.
      'accumulation-evidence-bridge',
      'goal-target-runtime-worker',
      // The CLI guard exercises the installed Yarn and tsx binaries under a five-second deadline.
      'embedded-glob-cli',
      // Both smoke tests launch a real TypeScript loader in a clean environment.
      'accumulation-standalone-runtime',
      'substrate-inline',
    ].includes(name)
  )
    return 'serial';
  // Each archive publishes nearly 3,000 records. Keep other journal writers
  // and the three-mode replay pools out of this phase.
  if (
    [
      'goal-qualification-archive-evaluator',
      'goal-qualification-archive-evaluator-v2',
      'goal-qualification-archive-evaluator-v3',
      'smart-execution',
      'smart-regime-switch',
      'smart-calibrate-causality',
    ].includes(name)
  )
    return 'archive';
  if (name === 'smart-lifetime-study') return benchmark ? 'causality' : 'serial';
  // The desktop profile isolates private journals. Benchmark the original
  // mixed queue so the writer workload stays comparable across runs.
  if (!benchmark && (name.startsWith('goal-') || name === 'migration-relay')) return 'journals';
  // All of these tests run patched CLIs under real deadlines. The earlier
  // sign-flip validators also need isolation from the wide replay pool.
  if (isChronologicalValidator(name)) return 'validation';
  // Each of these files can start three independent child processes.
  if (/^smart-(balance|feecover|lastchance|remainder|replacement|resubmit|retarget|revisit)-causality$/.test(name))
    return 'modes';
  if (name.endsWith('-causality')) return 'causality';
  return /^(super-)?smart-/.test(name) ? 'studies' : 'standard';
}

/**
 * Fill spare slots while the journals, ordinary scripts and causality replays run. Keep the original group
 * first, and leave a replay in its usual queue if moving it would create another command.
 */
function pairReplays(groups) {
  const archive = groups.get('unit-scripts/archive');
  const trading = groups.get('unit/trading');
  for (const source of ['causality', 'studies']) {
    const queue = groups.get('unit-scripts/' + source);
    if (!queue) continue;
    queue.files = queue.files.filter((file) => {
      const phase = replayPhase(file);
      if (!phase) return true;
      const target = groups.get('unit-scripts/' + phase);
      if (!target || target.files.length >= maxFiles) return true;
      if (phase === 'causality') {
        // Only reuse forks in an already wide replay queue, after its long tests have started.
        if (target.files.length < workerLimits.causality) return true;
        target.files.push(file);
        return false;
      }
      const sibling = phase === 'archive' ? workerLimits.trading : workerLimits.standard;
      if (workerLimits[phase] + target.extraWorkers + sibling >= pairedWorkers) return true;
      target.files.push(file);
      target.extraWorkers++;
      return false;
    });
    // The five single-child replays finish well before the archive writers. Reuse those
    // workers without reducing a wide source queue below its normal parallelism.
    if (!archive || archive.extraWorkers !== 2 || archive.files.length < workerLimits.archive + 2) continue;
    const candidates =
      source === 'causality'
        ? ['smart-relapse-causality']
        : ['smart-displacement-study', 'smart-idle-timing-study', 'smart-dual-margin-study'];
    // With multiple trading commands, reserve two more forks for the backlog
    // behind the writers. The smaller trading pool keeps the combined cap at 16.
    if (source === 'studies' && trading?.files.length > maxFiles && queue.files.length >= workerLimits.studies + 3) {
      const waiting = candidates.filter((name) => queue.files.includes('tests/unit/scripts/bots/' + name + '.spec.ts'));
      if (waiting.length === candidates.length && archive.files.length + waiting.length <= maxFiles) {
        archive.extraWorkers += 2;
        trading.extraWorkers -= 2;
        candidates.push('smart-backlog-replay', 'smart-second-entry-study');
      }
    }
    for (const name of candidates) {
      if (queue.files.length <= workerLimits[source] || archive.files.length >= maxFiles) break;
      const index = queue.files.indexOf('tests/unit/scripts/bots/' + name + '.spec.ts');
      if (index >= 0) archive.files.push(...queue.files.splice(index, 1));
    }
  }
}

/** Keep a single command per project active, with a shared limit of 16 forks on larger hosts. */
function parallelPhase(group, overlapStudies) {
  if (group === 'archive' || group === 'trading') return 'archive';
  if (group === 'standard' || (overlapStudies && (group === 'validation' || group === 'studies'))) return 'standard';
}

/** Partition Vitest's inventory by project and resource needs, keeping each file intact. */
function scheduleSuite(inventory, cores, benchmark) {
  // Opt in explicitly to the historical 16-fork benchmark. Never change desktop defaults.
  if (benchmark) assert(cores >= pairedWorkers, 'The suite benchmark requires at least 16 available cores');
  const budget = benchmark ? pairedWorkers : Math.max(1, Math.floor(cores / 2));
  const largeHost = budget >= pairedWorkers;
  const limits = benchmark ? { ...workerLimits, validation: 2 } : largeHost ? workerLimits : singleProjectLimits;
  const groups = new Map();
  const seen = new Set();
  const remaining = new Set(projects);
  for (const { file, projectName: project } of inventory) {
    assert(projects.includes(project), `Unexpected Vitest project ${project}`);
    const path = relative(root, file).replaceAll('\\', '/');
    assert(path.startsWith('tests/') && !seen.has(path.toLowerCase()), `Invalid or duplicate test file ${path}`);
    seen.add(path.toLowerCase());
    remaining.delete(project);
    const group = resourceGroup(project, path, largeHost, benchmark);
    const key = project + '/' + group;
    if (!groups.has(key)) groups.set(key, { project, group, files: [], extraWorkers: 0 });
    groups.get(key).files.push(path);
  }
  assert(!remaining.size, `Missing Vitest projects ${[...remaining].join(', ')}`);
  if (largeHost) pairReplays(groups);
  // A long application queue can keep using the four spare forks throughout the
  // studies. Leave smaller runs alone so they don't delay a short script queue.
  const overlapStudies =
    largeHost &&
    groups.get('unit/standard')?.files.length > maxFiles &&
    groups.get('unit-scripts/standard')?.files.length >= workerLimits.studies &&
    groups.get('unit-scripts/studies')?.files.length >= workerLimits.studies;
  // On a full trading queue, the additional archive forks can start the private
  // fixtures while the writers sync. Ordinary replays refill those slots.
  const archive = groups.get('unit-scripts/archive');
  const fixtures = groups.get('unit-scripts/fixtures');
  const earlyArchives =
    benchmark &&
    archive &&
    fixtures &&
    archive.extraWorkers >= fixtures.files.length &&
    archive.files.length + fixtures.files.length <= maxFiles;
  if (earlyArchives) {
    archive.files.push(...fixtures.files);
    groups.delete('unit-scripts/fixtures');
  }
  const splitApplications =
    benchmark &&
    overlapStudies &&
    groups.get('unit/standard').files.length > 4 * maxFiles &&
    groups.has('unit-scripts/modes');
  // Give the long first study batch all forks. When there are follow-up
  // batches, finish the application queue there and reserve the CPU for modes.
  const lateStudies = splitApplications && groups.get('unit-scripts/studies').files.length > maxFiles;
  // Wait for both standard queues before widening the application pool. This
  // leaves four cores free for Vite and the validators' short-lived CLI children.
  const pairValidators = lateStudies && groups.get('unit-scripts/validation')?.files.length >= 4;
  if (pairValidators && earlyArchives && archive.files.length < maxFiles) {
    // Requote runs one child. A freed fixture slot can take it while the writers finish.
    const scripts = groups.get('unit-scripts/standard').files;
    const index = scripts.indexOf('tests/unit/scripts/bots/smart-requote-replay.spec.ts');
    if (index >= 0 && scripts.length > workerLimits.studies) archive.files.push(...scripts.splice(index, 1));
  }
  const batches = [],
    tail = [];
  const order = Object.keys(workerLimits);
  const sorted = [...groups.values()].sort(
    (a, b) =>
      order.indexOf(a.group) - order.indexOf(b.group) || projects.indexOf(a.project) - projects.indexOf(b.project)
  );
  for (const { project, group, files, extraWorkers } of sorted) {
    // Only widen substantial independent queues. Keep the existing limits for small machines and nested pools.
    const wide = largeHost && (group === 'studies' || group === 'causality') && files.length >= limits[group];
    const limit = wide ? limits[group] : Math.min(limits[group], 8, budget);
    let phase = largeHost && parallelPhase(group, overlapStudies);
    let workers = limit + extraWorkers;
    if (overlapStudies && group === 'standard') {
      workers = project === 'unit' ? pairedWorkers - workerLimits.studies : workerLimits.studies;
    }
    // Without Round Trip the mapper can still occupy the sole UI slot alongside the fixtures.
    if (benchmark && group === 'grants') phase = 'grants';
    if (benchmark && group === 'backup')
      phase = groups.has('unit/roundTrip') ? 'grants' : earlyArchives ? 'archive' : 'fixtures';
    if (pairValidators && group === 'validation') {
      workers = 4;
      phase = 'validation';
    }
    if (benchmark && (group === 'roundTrip' || group === 'fixtures')) phase = earlyArchives ? 'archive' : 'fixtures';
    if (splitApplications && group === 'studies') {
      workers = Math.min(files.length, pairedWorkers);
      phase = undefined;
    }
    if (splitApplications && group === 'modes') {
      if (lateStudies) workers = Math.floor(pairedWorkers / 3);
      else phase = 'modes';
    }
    // Keep the long studies together so each command doesn't have to wait for one slow replay.
    // Use evenly sized chunks for all groups, with trading fixtures spread across commands.
    const validationApps = pairValidators && project === 'unit' && group === 'standard';
    // Vue mounts share many imports. Keep them in one Vite process with the wider
    // application pool, provided the remaining files still fit in the other commands.
    const components = validationApps ? files.filter((file) => file.startsWith('tests/unit/components/')) : [];
    const reserve =
      validationApps &&
      components.length <= maxFiles &&
      components.length * Math.ceil(files.length / maxFiles) >= files.length;
    const queue = reserve ? files.filter((file) => !file.startsWith('tests/unit/components/')) : files;
    const chunks = Math.ceil(queue.length / maxFiles);
    if (chunks > 1) queue.sort((a, b) => suitePriority(b, true) - suitePriority(a, true) || a.localeCompare(b));
    for (let part = 0; part < chunks; part++) {
      const start = Math.ceil((part * queue.length) / chunks);
      const end = Math.ceil(((part + 1) * queue.length) / chunks);
      const paths = group === 'trading' ? queue.filter((_, i) => i % chunks === part) : queue.slice(start, end);
      if (lateStudies && group === 'studies' && part === 1)
        batches.push({ project, workers: workerLimits.studies, files: paths, phase: 'lateStudies' });
      else if (validationApps && !reserve && part === chunks - 2)
        batches.push({ project, workers: 8, files: paths, phase: 'validation' });
      else if (splitApplications && project === 'unit' && group === 'standard' && part === chunks - 1)
        tail.push({ project, workers, files: paths, phase: lateStudies ? 'lateStudies' : 'modes' });
      else batches.push({ project, workers, files: paths, phase });
    }
    if (reserve) batches.push({ project, workers: 8, files: components, phase: 'validation' });
  }
  if (lateStudies)
    batches.splice(
      batches.findIndex((batch) => batch.phase === 'lateStudies'),
      0,
      ...tail
    );
  else batches.push(...tail);
  return batches;
}

/** List commands independently of the runner's internal scheduling metadata. */
export function planSuite(inventory, cores = availableParallelism(), { benchmark = false } = {}) {
  return scheduleSuite(inventory, cores, benchmark).map(({ project, workers, files }) => ({ project, workers, files }));
}

/** Use at most one Vite process per project. Keep deadlines, nested pools and other phases isolated. */
export async function runSuite(invoke, log = console.log, cores = availableParallelism(), { benchmark = false } = {}) {
  const inventory = JSON.parse(invoke(['list', ...config, '--filesOnly', '--json']));
  const batches = scheduleSuite(inventory, cores, benchmark);
  const run = (index, parallel = false) => {
    const { project, workers, files } = batches[index];
    const size = `${files.length} file${files.length === 1 ? '' : 's'}`;
    const pool = `${workers} worker${workers === 1 ? '' : 's'}`;
    log(`Batch ${index + 1}/${batches.length} · ${project} · ${size} · ${pool}`);
    return invoke(
      [
        'run',
        ...config,
        '--project',
        project,
        '--reporter=default',
        '--no-cache',
        '--retry=0',
        '--pool=forks',
        ...(workers > 1 ? ['--file-parallelism'] : []),
        '--max-workers=' + workers,
        ...files,
      ],
      workers,
      parallel ? index + 1 : undefined
    );
  };

  for (let i = 0; i < batches.length;) {
    const { phase } = batches[i];
    if (!phase) {
      await run(i++);
      continue;
    }
    const queues = new Map();
    while (i < batches.length && batches[i].phase === phase) {
      const { project } = batches[i];
      if (!queues.has(project)) queues.set(project, []);
      queues.get(project).push(i++);
    }
    // Stop dispatching on the first error. Drain the other active command before removing its cache.
    let failed = false;
    const results = await Promise.allSettled(
      [...queues.values()].map(async (indices) => {
        for (const index of indices) {
          if (failed) break;
          try {
            await run(index, queues.size > 1);
          } catch (error) {
            failed = true;
            throw error;
          }
        }
      })
    );
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  }
}

/** Share Node bytecode only across forks of this run, including discovery. */
export function withSuiteCompileCache(run) {
  const cache = mkdtempDisposableSync(join(tmpdir(), 'vitest-bytecode-'));
  try {
    const result = run(cache.path);
    if (result instanceof Promise) return result.finally(() => cache.remove());
    cache.remove();
    return result;
  } catch (error) {
    cache.remove();
    throw error;
  }
}

/** Prefix interleaved project output with its batch number and propagate both errors and signals. */
export function runParallelBatch(command, args, options, batch) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const [stream, output] of [
      [child.stdout, process.stdout],
      [child.stderr, process.stderr],
    ]) {
      const lines = createInterface({ input: stream, crlfDelay: Infinity });
      lines.on('line', (line) => output.write(`[${batch}] ${line}\n`));
    }
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`Vitest batch ${batch} failed (${signal ?? code})`));
    });
  });
}

/** Keep transforms for disposable replay paths in memory. Share Node bytecode only within this run. */
export function suiteEnvironment(cache, workers, benchmark, inherited = process.env) {
  return {
    ...inherited,
    NODE_COMPILE_CACHE: cache,
    // Every new snapshot has unique source paths. A tsx disk miss can scan the entire user cache.
    TSX_DISABLE_CACHE: '1',
    // Nested esbuild services otherwise each see the entire machine as available.
    GOMAXPROCS: inherited.GOMAXPROCS || '2',
    POLKASWAP_SUITE_ORDER: '1',
    POLKASWAP_SUITE_BENCHMARK: benchmark ? '1' : '0',
    // Each extended project otherwise inherits the single-worker setting from vitest.config.mjs.
    VITEST_MAX_WORKERS: String(workers ?? 1),
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const benchmark = process.argv.includes('--benchmark');
  const yarn = resolveYarnEntry(root);
  assert(yarn, 'Missing pinned Yarn release');
  await withSuiteCompileCache((cache) =>
    runSuite(
      (args, workers, batch) => {
        const command = [yarn, 'vitest', ...args];
        const options = {
          cwd: root,
          encoding: 'utf8',
          stdio: workers ? 'inherit' : ['ignore', 'pipe', 'inherit'],
          env: suiteEnvironment(cache, workers, benchmark),
        };
        return batch
          ? runParallelBatch(process.execPath, command, options, batch)
          : execFileSync(process.execPath, command, options);
      },
      console.log,
      availableParallelism(),
      { benchmark }
    )
  );
}
