// Snow falls in the app until the end of January 2027 (Bucharest time).
const SNOW_END = Date.parse('2027-02-01T00:00:00+02:00');

export function snowSeason(now: Date = new Date()): boolean {
  return now.getTime() < SNOW_END;
}
