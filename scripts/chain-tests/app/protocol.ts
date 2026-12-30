/** What the test process and the app process say to each other. No code of the app is imported here. */
import type { SignerPayloadJSON } from '@polkadot/types/types';

/** How to open the app. */
export interface SessionOptions {
  /** Loopback WebSocket address that the app uses as its only node. */
  endpoint: string;
  /** Account that trades. */
  address: string;
  /** Use the app's own wallet, protected by this password, instead of the extension. */
  builtIn?: { uri: string; password: string };
  /** Loopback HTTP address of the price history server. Without it the app has no indexer. */
  indexer?: string;
}

/** Start arguments of the app process. */
export interface ProcessOptions extends SessionOptions {
  /** Entry file of the bundle that `build.ts` wrote. */
  bundle: string;
  page: string;
  ledger: string;
  journal: string;
}

/** A live scheduled purchase of DAI with XOR. Amounts are decimal text, as typed in the form. */
export interface TestBot {
  name: string;
  allocation: string;
  feeBudget: string;
  amount: string;
  intervalMs: number;
  sessionDurationMs: number;
}

/** What the review of a Smart pair bot showed before it was confirmed. */
export interface PairLaunch {
  id: string;
  networkFeeXor: string;
  sellNetworkFeeXor: string;
  swapFeePercent: string;
  replayTrades: number;
  replayReturnPercent: string;
}

/** What the page would show. */
export interface SessionSnapshot {
  connected: boolean;
  block: number;
  account: string;
  assets: string[];
  assetsError: string;
  error: string;
  activeIds: string[];
  runs: { id: string; name: string; state: string; needsPassword: boolean }[];
}

/** Commands of the app process, with their arguments and results. */
export interface Commands {
  open: [args: [], result: SessionSnapshot];
  createBot: [args: [TestBot], result: string];
  /** What the Smart card and its review do for one token, up to the running bot. */
  launchPair: [args: [symbol: string], result: PairLaunch];
  startBot: [args: [id: string, password?: string], result: void];
  /** What the Resume button of the page does. Returns the failure that the page would show. */
  resumeBot: [args: [id: string, password?: string], result: string | null];
  stopBot: [args: [string], result: void];
  snapshot: [args: [], result: SessionSnapshot];
}

export type ToApp =
  | { kind: 'command'; id: number; name: keyof Commands; args: unknown[] }
  | { kind: 'signature'; id: number; signature?: `0x${string}`; error?: string };

export type FromApp =
  | { kind: 'result'; id: number; result?: unknown; error?: string }
  | { kind: 'sign'; id: number; payload: SignerPayloadJSON };

/** Failure text that crosses the process border, with the cause when there is one. */
export const errorText = (error: unknown): string =>
  error instanceof Error ? `${error.message}${error.cause ? ` (${errorText(error.cause)})` : ''}` : String(error);
