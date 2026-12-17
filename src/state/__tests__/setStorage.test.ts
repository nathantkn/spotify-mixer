import { describe, expect, it } from 'vitest';
import type { MixSet } from '../../lib/types';
import { createSetStorage, SETS_KEY } from '../setStorage';

class MemoryStorage implements Storage {
  data = new Map<string, string>();
  get length() { return this.data.size; }
  clear() { this.data.clear(); }
  getItem(k: string) { return this.data.get(k) ?? null; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  removeItem(k: string) { this.data.delete(k); }
  setItem(k: string, v: string) { this.data.set(k, v); }
}

const set = (id: string): MixSet => ({ id, title: id, tracks: [], created: 1 });

describe('setStorage', () => {
  it('saves and loads', () => {
    const ls = new MemoryStorage();
    const store = createSetStorage(() => ls);
    expect(store.load()).toEqual([]);
    store.save([set('a'), set('b')]);
    expect(createSetStorage(() => ls).load().map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('drops malformed entries and survives bad JSON', () => {
    const ls = new MemoryStorage();
    ls.setItem(SETS_KEY, JSON.stringify([set('a'), { id: 1 }, null]));
    expect(createSetStorage(() => ls).load().map((s) => s.id)).toEqual(['a']);
    ls.setItem(SETS_KEY, '{nope');
    expect(createSetStorage(() => ls).load()).toEqual([]);
  });

  it('falls back to memory when storage throws', () => {
    const store = createSetStorage(() => {
      throw new Error('blocked');
    });
    store.save([set('a')]);
    expect(store.load().map((s) => s.id)).toEqual(['a']);
  });
});
