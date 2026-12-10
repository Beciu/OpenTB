import fs from 'node:fs';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

// Pixel-art sprites share one scale only in spirit: some are drawn at
// 28 px of body height, others at 43, and trolleybus/tram sprites add
// poles or a pantograph on top. To render every vehicle at the same
// body height we need, per sprite, where the body starts and how tall
// it is — measured from the decoded pixels at build time.

type Opaque = { w: number; h: number; rows: boolean[][] };

// Per-row opacity of an 8-bit, non-interlaced PNG.
function decodePng(b: Buffer): Opaque | null {
  const w = b.readUInt32BE(16);
  const h = b.readUInt32BE(20);
  const depth = b[24];
  const colorType = b[25];
  if (depth !== 8 || b[28] !== 0) return null;
  const bpp = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[colorType];
  if (!bpp) return null;
  const idat: Buffer[] = [];
  let trns: Buffer | null = null;
  for (let i = 8; i < b.length; ) {
    const len = b.readUInt32BE(i);
    const type = b.toString('latin1', i + 4, i + 8);
    const data = b.subarray(i + 8, i + 8 + len);
    if (type === 'IDAT') idat.push(data);
    if (type === 'tRNS') trns = data;
    i += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * bpp;
  let prev = Buffer.alloc(stride);
  const rows: boolean[][] = [];
  for (let y = 0, p = 0; y < h; y++, p += stride + 1) {
    const filter = raw[p];
    const line = Buffer.from(raw.subarray(p + 1, p + 1 + stride));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? line[x - bpp] : 0;
      const up = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      if (filter === 1) line[x] += a;
      else if (filter === 2) line[x] += up;
      else if (filter === 3) line[x] += (a + up) >> 1;
      else if (filter === 4) {
        const pa = Math.abs(up - c), pb = Math.abs(a - c), pc = Math.abs(a + up - 2 * c);
        line[x] += pa <= pb && pa <= pc ? a : pb <= pc ? up : c;
      }
    }
    prev = line;
    rows.push(Array.from({ length: w }, (_, x) => {
      if (colorType === 6) return line[x * 4 + 3] > 0;
      if (colorType === 4) return line[x * 2 + 1] > 0;
      if (colorType === 3) return !trns || line[x] >= trns.length || trns[line[x]] > 0;
      return true;
    }));
  }
  return { w, h, rows };
}

// Per-row opacity of a GIF's first frame (LZW-decoded).
function decodeGif(b: Buffer): Opaque | null {
  const w = b.readUInt16LE(6);
  const h = b.readUInt16LE(8);
  let i = 13 + (b[10] & 0x80 ? 3 * (2 << (b[10] & 7)) : 0);
  let transparent = -1;
  while (i < b.length) {
    const block = b[i++];
    if (block === 0x21) {
      if (b[i] === 0xf9 && b[i + 2] & 1) transparent = b[i + 5];
      i++;
      while (b[i]) i += b[i] + 1;
      i++;
    } else if (block === 0x2c) {
      const [x0, y0, fw, fh, flags] = [b.readUInt16LE(i), b.readUInt16LE(i + 2), b.readUInt16LE(i + 4), b.readUInt16LE(i + 6), b[i + 8]];
      i += 9 + (flags & 0x80 ? 3 * (2 << (flags & 7)) : 0);
      const minSize = b[i++];
      const chunks: Buffer[] = [];
      while (b[i]) { chunks.push(b.subarray(i + 1, i + 1 + b[i])); i += b[i] + 1; }
      const data = Buffer.concat(chunks);
      const clear = 1 << minSize;
      let size = minSize + 1;
      let dict: number[][] = [];
      const reset = () => { dict = Array.from({ length: clear + 2 }, (_, k) => (k < clear ? [k] : [])); size = minSize + 1; };
      reset();
      const pixels: number[] = [];
      let prevEntry: number[] | null = null;
      for (let bit = 0; bit + size <= data.length * 8; ) {
        let code = 0;
        for (let k = 0; k < size; k++, bit++) code |= ((data[bit >> 3] >> (bit & 7)) & 1) << k;
        if (code === clear) { reset(); prevEntry = null; continue; }
        if (code === clear + 1) break;
        const entry: number[] | undefined = code < dict.length ? dict[code] : prevEntry ? [...prevEntry, prevEntry[0]] : undefined;
        if (!entry) break;
        pixels.push(...entry);
        if (prevEntry) {
          dict.push([...prevEntry, entry[0]]);
          if (dict.length === 1 << size && size < 12) size++;
        }
        prevEntry = entry;
      }
      const order = flags & 0x40
        ? [0, 4, 2, 1].flatMap((start, pass) => Array.from({ length: Math.ceil((fh - start) / [8, 8, 4, 2][pass]) }, (_, k) => start + k * [8, 8, 4, 2][pass]))
        : Array.from({ length: fh }, (_, k) => k);
      const rows = Array.from({ length: h }, () => new Array<boolean>(w).fill(false));
      order.forEach((row, k) => {
        for (let x = 0; x < fw; x++) rows[y0 + row][x0 + x] = pixels[k * fw + x] !== transparent;
      });
      return { w, h, rows };
    } else break;
  }
  return null;
}

type SpriteMetrics = { w: number; h: number; bodyTop: number; bodyHeight: number };

// Body = from the first row covering at least half the widest row (so
// thin poles, pantographs and roof kit don't count) down to the last
// opaque row (the wheels). SVGs are vector art without that problem:
// their whole viewBox counts as body.
function spriteMetrics(file: string): SpriteMetrics | null {
  const b = fs.readFileSync(file);
  if (b.subarray(0, 3).toString('latin1') !== 'GIF' && b.subarray(1, 4).toString('latin1') !== 'PNG') {
    const vb = /viewBox="\s*[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*"/.exec(b.toString('utf8'));
    return vb ? { w: Number(vb[1]), h: Number(vb[2]), bodyTop: 0, bodyHeight: Number(vb[2]) } : null;
  }
  const img = b[0] === 0x47 ? decodeGif(b) : decodePng(b);
  if (!img) return null;
  const counts = img.rows.map((r) => r.filter(Boolean).length);
  const widest = Math.max(...counts);
  const top = counts.findIndex((c) => c >= widest / 2);
  let bottom = counts.length - 1;
  while (bottom > top && counts[bottom] === 0) bottom--;
  return { w: img.w, h: img.h, bodyTop: top, bodyHeight: bottom - top + 1 };
}

// Exposes every image under public/vehicles/ as `virtual:vehicle-sprites`,
// keyed by filename without extension — so a sprite named after the
// API's model (see components/vehicleImages.ts) is picked up without
// touching code. Restart the dev server after adding a sprite.
//
// The images are filed in sub-folders by where they came from (stb/ for
// STB's own art, opentb/ for art made for this project; see
// public/vehicles/SOURCES.md). The folder is part of the URL but not of
// the name, so a name must be unique across folders: a duplicate would
// make the lookup pick one at random, so it fails the build instead.
function vehicleSprites(): Plugin {
  const id = 'virtual:vehicle-sprites';
  const root = fileURLToPath(new URL('./public/vehicles/', import.meta.url));
  return {
    name: 'vehicle-sprites',
    resolveId: (source) => (source === id ? `\0${id}` : null),
    load(source) {
      if (source !== `\0${id}`) return null;
      const sprites: Record<string, SpriteMetrics & { url: string }> = {};
      const walk = (rel: string) => {
        for (const entry of fs.readdirSync(root + rel, { withFileTypes: true })) {
          if (entry.isDirectory()) { walk(`${rel}${entry.name}/`); continue; }
          const metrics = spriteMetrics(root + rel + entry.name);
          if (!metrics) continue;
          const name = entry.name.replace(/\.[^.]+$/, '');
          if (sprites[name]) {
            throw new Error(`vehicle-sprites: "${name}" exists twice (${sprites[name].url} and /vehicles/${rel}${entry.name})`);
          }
          sprites[name] = { url: `/vehicles/${rel}${entry.name}`, ...metrics };
        }
      };
      walk('');
      return `export default ${JSON.stringify(sprites)};`;
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiTarget = env.VITE_API_PROXY_TARGET || 'http://localhost:3000';

  return {
    // The app's version, from package.json, for Settings → About.
    define: { __APP_VERSION__: JSON.stringify(JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version) },
    plugins: [
      react(),
      tailwindcss(),
      vehicleSprites(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['brand/*', 'manifest-*.webmanifest'],
        // One manifest per logo style lives in public/; index.html links
        // the default and lib/brand.ts swaps it to the style chosen in
        // Settings, so the plugin must not inject its own.
        manifest: false,
        workbox: {
          // Notifications: the push and click handlers. The name must not
          // look like a push script: ad blockers' notification filter
          // lists (uBlock Origin) block files like "push-sw.js", the worker
          // then fails to start and every push is silently lost. The query
          // changes every build, so browsers always re-fetch it.
          importScripts: [`opentb-worker.js?v=${Date.now()}`],
          // One self-contained sw.js, so that import runs in the worker's
          // first, synchronous start-up rather than in a later callback.
          inlineWorkboxRuntime: true,
          // Cache the app shell + OSM tiles. We never cache /api responses
          // (real-time data — always go to network).
          runtimeCaching: [
            {
              // The guide's screenshots (pages/GuidePage): fetched when the
              // guide is opened, then kept for offline reading.
              urlPattern: ({ url }) => url.pathname.startsWith('/tour/'),
              handler: 'CacheFirst',
              options: {
                cacheName: 'guide-shots',
                expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 30 },
              },
            },
            {
              urlPattern: /^https:\/\/(?:[abc]\.)?tile\.openstreetmap\.org\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'osm-tiles',
                // Roomy enough for a good part of the city at street
                // zoom (~25 KB a tile, so ~125 MB when full). OSM's tile
                // policy asks for tiles to be kept at least 7 days.
                expiration: { maxEntries: 5000, maxAgeSeconds: 60 * 60 * 24 * 30 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
          ],
          navigateFallbackDenylist: [/^\/api\//],
        },
      }),
    ],
    server: {
      host: true,
      proxy: {
        '/api': {
          target: apiTarget,
          changeOrigin: true,
          // changeOrigin rewrites Host to the backend's; admin calls are
          // checked against the page's own address, port included.
          configure: (proxy) => proxy.on('proxyReq', (p, req) => p.setHeader('x-forwarded-host', req.headers.host ?? '')),
        },
      },
    },
  };
});
