/** Frame of every chain test script: arguments, connections, setup, calibration, evidence and exit code. */
import type { ApiPromise } from '@polkadot/api';

import { calibrate } from './calibration';
import { finalized, multiplierAt, poolReserves } from './blocks';
import { DAI } from './amounts';
import { parseCli, type CliOptions } from './cli';
import { connectLocalChain } from './connect';
import { Evidence, type RunFacts } from './evidence';
import { rpcOf, type Rpc } from './rpc';
import { prepareChain, type ChainFixture } from './setup';

export interface TestContext {
  fixture: ChainFixture;
  api: ApiPromise;
  rpc: Rpc;
  evidence: Evidence;
  options: CliOptions;
  /** Only with `--observer`. */
  observer?: ApiPromise;
}

/** Facts of the node and its chain for the head of the evidence file. */
export async function runFacts(api: ApiPromise, test: string, options: CliOptions): Promise<RunFacts> {
  const rpc = rpcOf(api);
  const [name, version, chain] = await Promise.all([
    rpc.send<string>('system_name', []),
    rpc.send<string>('system_version', []),
    rpc.send<string>('system_chain', []),
  ]);
  const { specName, specVersion, transactionVersion } = api.runtimeVersion;
  return {
    test,
    run: options.run,
    instance: options.instance,
    endpoint: options.endpoint,
    ...(options.observer ? { observer: options.observer } : {}),
    node: `${name} ${version}`,
    chain,
    genesis: api.genesisHash.toHex(),
    runtime: {
      name: specName.toString(),
      version: specVersion.toNumber(),
      transactionVersion: transactionVersion.toNumber(),
    },
  };
}

/**
 * Runs one test from the command line. The exit code is 0 when the run was completed, also when it found deviations,
 * and 1 when it was aborted. It never rejects, because the scripts cannot use a top-level `await`: without
 * `"type": "module"` in package.json, tsx runs them as CommonJS.
 */
export async function runTest(test: string, body: (context: TestContext) => Promise<void>): Promise<void> {
  const connections: ApiPromise[] = [];
  let evidence: Evidence | undefined;
  try {
    if (!Reflect.get(globalThis, Symbol.for('smart-viability-guard')))
      throw new Error('Preload scripts/bots/smart-viability-guard.mjs');
    const options = parseCli(process.argv.slice(2));
    const api = await connectLocalChain(options.endpoint);
    connections.push(api);
    const observer = options.observer ? await connectLocalChain(options.observer) : undefined;
    if (observer) connections.push(observer);
    if (observer && !observer.genesisHash.eq(api.genesisHash))
      throw new Error('--observer belongs to a different chain than --endpoint');
    evidence = new Evidence(options.out, await runFacts(api, test, options));
    const fixture = await prepareChain(api);
    const start = await finalized(rpcOf(api));
    const [xor, dai] = await poolReserves(api, DAI, start.hash);
    evidence.note(
      `Ready at block ${start.number}: multiplier ${await multiplierAt(api, start.hash)}, pool ${xor} XOR and ${dai} DAI in base units.`
    );
    await calibrate(fixture, evidence);
    await body({ fixture, api, rpc: rpcOf(api), evidence, options, ...(observer ? { observer } : {}) });
    evidence.finish();
  } catch (error) {
    evidence?.finish(error);
    process.exitCode = 1;
    console.error(error);
  } finally {
    await Promise.all(connections.map((api) => api.disconnect()));
  }
  if (!evidence) return;
  evidence.steps.forEach(({ id, verdict, observed }) => console.log(`${verdict.padEnd(12)}  ${id}: ${observed}`));
  evidence.falsified.forEach(({ what, ok, observed }) =>
    console.log(`${ok ? 'holds' : 'FALSIFIED'}: ${what}. ${observed}`)
  );
  console.log(evidence.path);
}
