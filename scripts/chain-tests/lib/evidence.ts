/**
 * Recorder for the JSON evidence of a test run. The file is written again after every step, so an aborted run still
 * leaves what it saw. An existing file is never overwritten.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { judge, type Check, type Verdict } from './verdict';

/** Where and on what the run happened. */
export interface RunFacts {
  test: string;
  run: number;
  instance: number;
  endpoint: string;
  node: string;
  chain: string;
  genesis: string;
  runtime: { name: string; version: number; transactionVersion: number };
  [extra: string]: unknown;
}

export interface Step {
  id: string;
  title: string;
  /** What the plan expects, in words. */
  expected: string;
  /** What happened, in words. */
  observed: string;
  checks: Check[];
  verdict: Verdict;
  /** Blocks, balances, nonces, transactions, status events and errors. */
  [data: string]: unknown;
}

export type StepInput = Omit<Step, 'verdict' | 'title' | 'expected' | 'observed' | 'id' | 'checks'> & {
  title: string;
  expected: string;
  observed: string;
  /** Leave empty when the situation could not be arranged. */
  checks: Check[];
};

/** `bigint` becomes a string of digits, because JSON numbers lose digits. */
export const toJson = (value: unknown): string =>
  `${JSON.stringify(value, (_, part) => (typeof part === 'bigint' ? part.toString() : part), 1)}\n`;

export class Evidence {
  readonly steps: Step[] = [];
  readonly falsified: Check[] = [];
  readonly notes: string[] = [];
  private readonly startedAt = new Date().toISOString();
  private finishedAt: string | null = null;
  private failure: string | null = null;

  constructor(
    readonly path: string,
    private readonly facts: RunFacts
  ) {
    mkdirSync(dirname(path), { recursive: true });
    this.write('wx');
  }

  /** Records a step and returns its verdict. */
  step(id: string, input: StepInput): Verdict {
    const { title, expected, observed, checks, ...data } = input;
    const verdict = judge(checks);
    this.steps.push({ ...data, id, title, expected, observed, checks, verdict });
    this.write();
    return verdict;
  }

  /** Records one "Falsified if" condition of the plan. `ok` means that it did not occur. */
  falsification(check: Check): void {
    this.falsified.push(check);
    this.write();
  }

  note(text: string): void {
    this.notes.push(text);
    this.write();
  }

  /** Closes the record. An error marks the run as aborted, which is not the same as a deviation. */
  finish(error?: unknown): void {
    this.finishedAt = new Date().toISOString();
    if (error !== undefined) this.failure = error instanceof Error ? (error.stack ?? error.message) : String(error);
    this.write();
  }

  /** Number of steps per verdict. */
  summary(): Record<Verdict, number> {
    const counts: Record<Verdict, number> = { 'as expected': 0, deviates: 0, 'not arranged': 0 };
    this.steps.forEach(({ verdict }) => counts[verdict]++);
    return counts;
  }

  toJSON() {
    return {
      ...this.facts,
      startedAt: this.startedAt,
      finishedAt: this.finishedAt,
      completed: this.finishedAt !== null && this.failure === null,
      failure: this.failure,
      summary: this.summary(),
      falsified: this.falsified.some(({ ok }) => !ok),
      falsificationChecks: this.falsified,
      notes: this.notes,
      steps: this.steps,
    };
  }

  private write(flag: 'w' | 'wx' = 'w'): void {
    writeFileSync(this.path, toJson(this), { flag });
  }
}
