/** Resolve after a delay, or reject on timeout when used in a promise race. */
export function delay(ms = 50, success = true): Promise<void> {
  return new Promise((resolve, reject) => setTimeout(success ? resolve : reject, ms));
}
