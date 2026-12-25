import { describe, expect, it } from 'vitest';
import { keep, known } from './kept';

describe('kept answers', () => {
  it('gives back the same object while the answer is the same, a new one once it changes', () => {
    expect(known('/a')).toBeUndefined();
    const first = keep('/a', '[1,2]', (x: number[]) => x.map((n) => n * 2));
    expect(first).toEqual([2, 4]);
    expect(known('/a')).toBe(first);
    expect(keep('/a', '[1,2]', () => { throw new Error('worked out again'); })).toBe(first);
    const next = keep('/a', '[3]');
    expect(next).toEqual([3]);
    expect(known('/a')).toBe(next);
  });

  it('keeps the last good answer when a broken one arrives', () => {
    keep('/b', '{"ok":true}');
    expect(() => keep('/b', '<html>')).toThrow();
    expect(known('/b')).toEqual({ ok: true });
  });
});
