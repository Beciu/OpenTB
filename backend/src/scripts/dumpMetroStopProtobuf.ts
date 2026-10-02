// Diagnostic: dump the full protobuf tree from info.stb's per-(line, stop)
// timetable endpoint. Useful when fetchLineStopUpcoming returns fewer
// entries than expected — exposes any nested fields we're not parsing.
//
// Usage: tsx src/scripts/dumpMetroStopProtobuf.ts <lineId> <stopId>

import { config } from '../config.js';

// Minimal protobuf reader, mirrors stbInfo.ts:parseMessage.
type Field = { fn: number; wt: number; varint?: number; dbl?: number; bytes?: Uint8Array };

function readVarint(buf: Uint8Array, i: number) {
  let value = 0;
  let shift = 0;
  for (; i < buf.length; i++) {
    const b = buf[i];
    value |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) return { value, next: i + 1 };
    shift += 7;
  }
  return { value, next: i };
}
function readDouble(buf: Uint8Array, i: number) {
  const dv = new DataView(buf.buffer, buf.byteOffset + i, 8);
  return dv.getFloat64(0, true);
}
function parseMessage(buf: Uint8Array): Field[] {
  const out: Field[] = [];
  let i = 0;
  while (i < buf.length) {
    const tag = readVarint(buf, i);
    i = tag.next;
    const fn = tag.value >>> 3;
    const wt = tag.value & 0x7;
    if (wt === 0) {
      const v = readVarint(buf, i); i = v.next;
      out.push({ fn, wt, varint: v.value });
    } else if (wt === 1) {
      out.push({ fn, wt, dbl: readDouble(buf, i) });
      i += 8;
    } else if (wt === 2) {
      const ln = readVarint(buf, i); i = ln.next;
      out.push({ fn, wt, bytes: buf.slice(i, i + ln.value) });
      i += ln.value;
    } else if (wt === 5) {
      i += 4;
      out.push({ fn, wt });
    } else {
      break;
    }
  }
  return out;
}

const decoder = new TextDecoder('utf8');

// Heuristic: try to interpret a bytes field as either a nested message
// or a printable string. If parsing as nested fields consumes the entire
// buffer and produces > 0 fields, treat as nested. Else string.
function looksLikeNested(buf: Uint8Array): boolean {
  try {
    const fields = parseMessage(buf);
    if (fields.length === 0) return false;
    // Reconstruct byte length from parsed fields by rerunning the parse
    // — if it doesn't error and produces non-trivial structure, accept.
    return fields.some((f) => f.fn > 0 && f.fn < 1024);
  } catch { return false; }
}

function dump(fields: Field[], depth: number) {
  const pad = '  '.repeat(depth);
  for (const f of fields) {
    if (f.wt === 0) {
      console.log(`${pad}fn=${f.fn} varint=${f.varint}`);
    } else if (f.wt === 1) {
      console.log(`${pad}fn=${f.fn} double=${f.dbl}`);
    } else if (f.wt === 2 && f.bytes) {
      const b = f.bytes;
      if (b.length === 0) {
        console.log(`${pad}fn=${f.fn} bytes(0)`);
        continue;
      }
      if (looksLikeNested(b)) {
        console.log(`${pad}fn=${f.fn} message(${b.length} bytes):`);
        dump(parseMessage(b), depth + 1);
      } else {
        const s = decoder.decode(b);
        const printable = /^[\x20-\x7e\s]*$/.test(s);
        if (printable && s.trim().length > 0) {
          console.log(`${pad}fn=${f.fn} string="${s.slice(0, 80)}"`);
        } else {
          console.log(`${pad}fn=${f.fn} bytes(${b.length}) hex=${Buffer.from(b).toString('hex').slice(0, 60)}...`);
        }
      }
    } else {
      console.log(`${pad}fn=${f.fn} wt=${f.wt}`);
    }
  }
}

async function main() {
  const lineId = process.argv[2];
  const stopId = process.argv[3];
  if (!lineId || !stopId) {
    console.error('usage: dumpMetroStopProtobuf <lineId> <stopId>');
    process.exit(1);
  }
  // Mint a fresh User-Info token directly (avoid the cooldown/cache layer).
  const HEADERS = {
    'App-Id':       config.infoStb.appId,
    'App-key':      config.infoStb.appKey,
    'Source':       'ro.radcom.smartcity.web',
    'OS-Type':      'Web',
    'App-Version':  '1.0.0',
    'Device-Name':  'Chrome',
    'OS-Version':   'Linux',
    'Lang':         'ro',
    'Accept':       'application/json',
  };
  const authRes = await fetch(config.infoStb.auth, { headers: HEADERS });
  if (!authRes.ok) {
    console.error(`auth failed: HTTP ${authRes.status}`);
    process.exit(1);
  }
  const authBody = await authRes.json() as { user_info?: string };
  const userInfo = authBody.user_info;
  if (!userInfo) {
    console.error('auth returned no user_info');
    process.exit(1);
  }

  const url = `${config.infoStb.vehicles}/${lineId}/stops/${stopId}`;
  console.log(`> GET ${url}`);
  const res = await fetch(url, {
    headers: { ...HEADERS, 'Accept': 'application/protobuf', 'User-Info': userInfo },
  });
  console.log(`< HTTP ${res.status}`);
  if (!res.ok) process.exit(1);
  const buf = new Uint8Array(await res.arrayBuffer());
  console.log(`< ${buf.length} bytes`);
  console.log();
  const top = parseMessage(buf);
  dump(top, 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
