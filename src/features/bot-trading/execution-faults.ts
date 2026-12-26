/**
 * What the live executor tells the scheduler about a failure it has already stored.
 *
 * The scheduler drops a failure of a run that has ended (a pause after a sleep, Pause, Stop): whoever ended the
 * run stores the status. A failure that says something of its own must survive that. The executor then stores it
 * itself and throws this error, so the scheduler neither drops it nor stores it a second time.
 *
 * Kept in a module of its own because suites replace `live.ts` as a whole.
 */
export class BotFlagged extends Error {
  /**
   * @param message a `bots.errors.*` key: the reason.
   * @param logged true when the ledger already holds the reason as an error entry (`BotStorage.flagBot`). False
   *   when the executor could not write the reason: it stored `attention` with a full save where the record
   *   allowed that, and nothing for a paused or stopped record. The scheduler then stores the fault itself.
   */
  constructor(
    message: string,
    readonly logged = false
  ) {
    super(message);
    this.name = 'BotFlagged';
  }
}

/** The reason as the page and the log may show it: a known message key, or the general one. */
export function faultReason(failure: unknown): string {
  const message = failure instanceof Error ? failure.message : '';
  return /^bots\.(errors|events)\.[a-zA-Z]+$/.test(message) ? message : 'bots.errors.operation';
}
