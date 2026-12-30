/** Date wording for Polkamarkt in the app's language. Display only; block numbers stay the source of truth. */

/** Languages without date support in the browser use English instead of the computer's own language. */
export function marketDateLocale(language?: string): string {
  const tag = (language ?? '').replace(/_/g, '-');
  try {
    return tag && Intl.DateTimeFormat.supportedLocalesOf(tag).length ? tag : 'en';
  } catch {
    return 'en';
  }
}

/** "Jan 16, 2027": the day a market is expected to close. */
export function formatMarketDay(date: Date | undefined, language?: string): string {
  if (!date || !Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat(marketDateLocale(language), { dateStyle: 'medium' }).format(date);
}

/** "Jan 16, 2027, 9:15 PM GMT+9": the close estimated from a block, with the time zone it is written in. */
export function formatMarketTime(date: Date | undefined, language?: string): string {
  if (!date || !Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat(marketDateLocale(language), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'shortOffset',
  }).format(date);
}

/** "in 22 days": hours for the last two days, then days, then months. */
export function formatTimeLeft(date: Date | undefined, language?: string, now = Date.now()): string {
  const left = (date?.getTime() ?? Number.NaN) - now;
  if (!Number.isFinite(left) || left <= 0) return '';
  const format = new Intl.RelativeTimeFormat(marketDateLocale(language), { numeric: 'always' });
  const hours = left / 3_600_000;
  if (hours < 48) return format.format(Math.max(1, Math.round(hours)), 'hour');
  const days = hours / 24;
  if (days < 90) return format.format(Math.round(days), 'day');
  return format.format(Math.round(days / 30.44), 'month');
}
