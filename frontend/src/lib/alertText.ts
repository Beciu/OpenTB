// STB's alert titles are the first 65 characters of the message, cut
// mid-word ("Liniile 1 și 10 sunt deviate în continuare. Pentru
// preluarea călă"). So an alert is shown as a headline completed from
// the message to the end of the sentence the cut fell in, then the rest
// of the message, without repeating the headline.

import type { Alert } from '../types';

export type AlertText = {
  headline: string;
  // The message after the headline, as plain text; null when the message
  // is to be shown as it came (HTML), because the title was not a cut-off
  // copy of it.
  rest: string | null;
};

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

function plain(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  // Paragraph breaks become spaces rather than running words together.
  doc.querySelectorAll('p, br, li, div').forEach((el) => el.append(' '));
  return squash(doc.body.textContent ?? '');
}

// Street and place abbreviations STB writes with a full stop: a period
// after one of these does not end a sentence ("pe Sos. Olteniței").
const ABBREV = /^(sos|șos|şos|bd|bdul|b-dul|str|cal|nr|pta|pța|piata|prel|al|ale|ing|dr|sf|cf|cfr|st|sect|jud|com|loc|intr|spl)$/i;

// Index just past the end of the sentence that contains position `from`.
function sentenceEnd(text: string, from: number): number {
  const re = /[.!?](?=\s|$)/g;
  re.lastIndex = Math.max(0, from - 1);
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const word = text.slice(0, m.index).split(/\s+/).pop() ?? '';
    // "ora 18:25." and "în 03.10.2026." end sentences; "Sos." does not.
    if (word.length <= 1 || ABBREV.test(word)) continue;
    return m.index + 1;
  }
  return text.length;
}

export function alertText(a: Pick<Alert, 'title' | 'message'>): AlertText {
  const title = squash(a.title ?? '');
  const msg = a.message ? plain(a.message) : '';
  if (!msg) return { headline: title, rest: null };
  // A cut-off title, or a short alert whose title is the whole message.
  if (!title || msg.startsWith(title)) {
    const end = sentenceEnd(msg, title.length);
    return { headline: msg.slice(0, end).trim(), rest: msg.slice(end).trim() };
  }
  return { headline: title, rest: null };
}
