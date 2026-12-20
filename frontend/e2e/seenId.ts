import { readFileSync } from 'node:fs';

// What's New stays closed on a device that saw this exact list:
// "<version>", or "<version>+<round>" once lines were added after release
// (components/WhatsNew, CHANGES_ID). Read from the source, so tests keep
// up with every added line.
const src = readFileSync(new URL('../src/components/WhatsNew.tsx', import.meta.url), 'utf8');
const first = src.indexOf("{ version: '");
const top = src.slice(first, src.indexOf("{ version: '", first + 1));
const version = /version: '([^']+)'/.exec(top)![1];
const round = Math.max(0, ...[...top.matchAll(/added: (\d+)/g)].map((m) => Number(m[1])));
export const SEEN_ID = round ? `${version}+${round}` : version;
