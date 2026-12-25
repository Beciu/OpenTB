// The last answer of the calls that seldom change (stops, lines, routes on
// the map), kept while the app is open. A page shows it at once and asks
// again behind it; an unchanged answer is the very same object, so nothing
// is read, sorted or drawn a second time.
const answers = new Map<string, { text: string; value: unknown }>();

export function keep<T>(url: string, text: string, adapt: (raw: T) => T = (raw) => raw): T {
  const last = answers.get(url);
  if (last?.text === text) return last.value as T;
  const value = adapt(JSON.parse(text) as T);
  answers.set(url, { text, value });
  return value;
}

export const known = <T>(url: string): T | undefined => answers.get(url)?.value as T | undefined;
