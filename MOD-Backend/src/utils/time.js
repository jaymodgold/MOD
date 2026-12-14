import { env } from '../config/env.js';

// Milliseconds the time zone is ahead of UTC at instant t.
function offsetMs(t, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(new Date(t))
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - (t - (t % 1000));
}

/** The business-local calendar date of an instant, as 'YYYY-MM-DD'. */
export function localDate(at, timeZone = env.APP_TIMEZONE) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** Start (inclusive) and end (exclusive) of the business-local day that contains `at`. */
export function dayRange(at, timeZone = env.APP_TIMEZONE) {
  const [y, m, d] = localDate(at, timeZone).split('-').map(Number);
  const startOf = (dd) => {
    const guess = Date.UTC(y, m - 1, dd);
    const first = guess - offsetMs(guess, timeZone);
    return new Date(guess - offsetMs(first, timeZone)); // second pass handles DST edges
  };
  return { start: startOf(d), end: startOf(d + 1) };
}
