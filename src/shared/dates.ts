// SPDX-License-Identifier: FSL-1.1-MIT
// One date and time format everywhere (1.21.9), the prototype's: US English month names and a 12-hour clock, in the
// viewer's time zone (the browser's, unless a zone is passed). Before, some screens used the browser's locale and
// others en-US, so one page could read "20 Dec 2026, 0:52" next to "Dec 17, 2026, 8:33 AM".
type When = string | number | Date;
const at = (w: When) => (w instanceof Date ? w : new Date(w));
const zone = (timeZone?: string) => (timeZone ? { timeZone } : {});
const EN = "en-US";

// "Dec 17, 2026, 8:33 AM" (activity rows, the audit log, hover titles)
export const dateTime = (w: When, timeZone?: string) =>
  at(w).toLocaleString(EN, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", ...zone(timeZone) });

// "Dec 17"
export const shortDate = (w: When, timeZone?: string) => at(w).toLocaleDateString(EN, { month: "short", day: "numeric", ...zone(timeZone) });

// "Dec 17, 2026"
export const longDate = (w: When, timeZone?: string) => at(w).toLocaleDateString(EN, { month: "short", day: "numeric", year: "numeric", ...zone(timeZone) });

// "8:33 AM"
export const clockTime = (w: When, timeZone?: string) => at(w).toLocaleTimeString(EN, { hour: "numeric", minute: "2-digit", ...zone(timeZone) });

// "Wed", or with long "Wednesday, Dec 17" (and the year when asked)
export const dayName = (w: When, o: { long?: boolean; year?: boolean; timeZone?: string } = {}) =>
  at(w).toLocaleDateString(EN, o.long ? { weekday: "long", month: "short", day: "numeric", ...(o.year ? { year: "numeric" } : {}), ...zone(o.timeZone) } : { weekday: "short", ...zone(o.timeZone) });

// a calendar date with no time ("2026-12-20", a due date): "Dec 20" wherever the viewer is
export const calendarDate = (ymd: string) => shortDate(`${ymd.slice(0, 10)}T12:00:00Z`, "UTC");

// 1.23.0 (SPEC §11n item 8): every "since" time ("Waiting since …", "idle on this · since …"): the clock today, the
// date and clock on an earlier day this year ("Dec 18, 2:05 PM"), and the year too when it is an earlier year
// ("Dec 18, 2025, 2:05 PM"). The clock is the app's one format (clockTime above)
export function sinceTime(w: When, now: When = new Date(), timeZone?: string): string {
  const d = at(w), n = at(now);
  const ymd = (x: Date) => x.toLocaleDateString("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", ...zone(timeZone) });
  const t = clockTime(d, timeZone);
  if (ymd(d) === ymd(n)) return t;
  return `${ymd(d).slice(0, 4) === ymd(n).slice(0, 4) ? shortDate(d, timeZone) : longDate(d, timeZone)}, ${t}`;
}
