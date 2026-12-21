import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// info.stb counts its request budget per App-Id (21 Dec 2026: one fixed
// App-Id got 412 after 1-2 calls on every fresh token, a random one per
// token got 10 of 12 through). Each token must come with its own App-Id,
// used both to mint it and on every call made with it.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('stbAuth App-Id', () => {
  let authIds: string[];
  beforeEach(() => {
    vi.resetModules();
    process.env.DATABASE_URL ??= 'postgresql://x:x@127.0.0.1:1/x';
    authIds = [];
    let n = 0;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { headers: Record<string, string> }) => {
      authIds.push(init.headers['App-Id']);
      return new Response(JSON.stringify({ user_info: `tok${++n}` }), { status: 200 });
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('gives each token its own random App-Id, the one it was minted with', async () => {
    const { buildHeaders, invalidateUserInfo } = await import('./stbAuth.js');
    const a = await buildHeaders({}, 'slot:0');
    const b = await buildHeaders({}, 'slot:1');
    expect(a['App-Id']).toMatch(UUID);
    expect(b['App-Id']).toMatch(UUID);
    expect(a['App-Id']).not.toBe(b['App-Id']);
    expect(authIds).toEqual([a['App-Id'], b['App-Id']]);
    // Same token, same App-Id on the next call.
    expect((await buildHeaders({}, 'slot:0'))['App-Id']).toBe(a['App-Id']);
    // A 412 kills the token: the new one gets a new App-Id.
    invalidateUserInfo('slot:0');
    const c = await buildHeaders({}, 'slot:0');
    expect(c['User-Info']).toBe('tok3');
    expect(c['App-Id']).not.toBe(a['App-Id']);
    expect(authIds[2]).toBe(c['App-Id']);
  });
});
