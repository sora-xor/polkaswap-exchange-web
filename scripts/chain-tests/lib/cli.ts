/** Command line of the chain test scripts. */
import { parseArgs } from 'node:util';

export interface CliOptions {
  /** WebSocket of the block producing node. */
  endpoint: string;
  /** WebSocket of the node that a test cuts off. Its RPC must allow unsafe methods. */
  observer?: string;
  run: number;
  instance: number;
  /** Test a: wanted place of the birth block in its era, from 0 to 63. */
  birthPhase?: number;
  /** New file for the evidence. */
  out: string;
}

function count(name: string, value: string | undefined, fallback?: number): number {
  if (value === undefined && fallback !== undefined) return fallback;
  if (!value || !/^\d{1,4}$/.test(value)) throw new Error(`--${name} needs a whole number`);
  return Number(value);
}

/** Reads `--endpoint --run --out [--observer] [--instance] [--birth-phase]`. Unknown options are refused. */
export function parseCli(argv: readonly string[]): CliOptions {
  const { values } = parseArgs({
    args: [...argv],
    strict: true,
    allowPositionals: false,
    options: {
      endpoint: { type: 'string' },
      observer: { type: 'string' },
      run: { type: 'string' },
      instance: { type: 'string' },
      out: { type: 'string' },
      'birth-phase': { type: 'string' },
    },
  });
  if (!values.endpoint) throw new Error('--endpoint is required, for example ws://127.0.0.1:19944');
  if (!values.out?.endsWith('.json')) throw new Error('--out needs the path of a new .json file');
  const run = count('run', values.run);
  return {
    endpoint: values.endpoint,
    ...(values.observer ? { observer: values.observer } : {}),
    run,
    instance: count('instance', values.instance, run),
    ...(values['birth-phase'] === undefined ? {} : { birthPhase: count('birth-phase', values['birth-phase']) }),
    out: values.out,
  };
}
