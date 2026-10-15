// Which timetable a Bucharest service day runs: STB keeps one for
// weekdays, one for Saturdays and one for Sundays, and runs the Sunday
// one on public holidays (sărbători legale).

export type DayType = 'weekday' | 'saturday' | 'sunday';

// Orthodox Easter Sunday (Gregorian date): Meeus' Julian computus plus
// the 13 days between the calendars (right from 1900 to 2099).
function orthodoxEaster(year: number): Date {
  const a = year % 4;
  const b = year % 7;
  const c = year % 19;
  const d = (19 * c + 15) % 30;
  const e = (2 * a + 4 * b - d + 34) % 7;
  const month = Math.floor((d + e + 114) / 31);
  const day = ((d + e + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day + 13));
}

const ymd = (d: Date) => `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
const plusDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

// Romania's public holidays (Codul muncii, art. 139), by year.
const holidayCache = new Map<number, Set<string>>();
function holidays(year: number): Set<string> {
  let set = holidayCache.get(year);
  if (set) return set;
  const fixed = ['0101', '0102', '0106', '0107', '0124', '0501', '0601', '0815', '1130', '1201', '1225', '1226'];
  const easter = orthodoxEaster(year);
  set = new Set([
    ...fixed.map((md) => `${year}${md}`),
    // Good Friday, Easter Sunday and Monday, Whit (Rusalii) Sunday and Monday.
    ...[-2, 0, 1, 49, 50].map((n) => ymd(plusDays(easter, n))),
  ]);
  holidayCache.set(year, set);
  return set;
}

/** The timetable a day (YYYYMMDD, Bucharest) runs. */
export function dayTypeOf(day: string): DayType {
  const y = parseInt(day.slice(0, 4), 10);
  if (holidays(y).has(day)) return 'sunday';
  const dow = new Date(Date.UTC(y, parseInt(day.slice(4, 6), 10) - 1, parseInt(day.slice(6, 8), 10))).getUTCDay();
  return dow === 0 ? 'sunday' : dow === 6 ? 'saturday' : 'weekday';
}
