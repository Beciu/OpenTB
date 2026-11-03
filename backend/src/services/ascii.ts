// Plain ASCII for the public weekly files (fleet workbook, AC report CSVs):
// no diacritics or typographic punctuation, so any program or database
// reads them the same way, whatever encoding it assumes.

const PUNCT: Record<string, string> = {
  '–': '-', '—': '-', '‒': '-', '−': '-',
  '„': '"', '“': '"', '”': '"', '«': '"', '»': '"',
  '‘': "'", '’': "'", '‚': "'",
  '…': '...', '·': '-', '•': '-', '→': '->', '×': 'x',
  ' ': ' ', ' ': ' ', ' ': ' ', // no-break and thin spaces
};

export function ascii(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // ă â î ș ț and the rest lose their marks
    .replace(/[^\x00-\x7f]/g, (c) => PUNCT[c] ?? '');
}

/** The value with every string in it made ASCII (dates and numbers untouched). */
export function asciiValue<T>(v: T): T {
  return (typeof v === 'string' ? ascii(v) : v) as T;
}
