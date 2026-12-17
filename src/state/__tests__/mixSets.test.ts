import { describe, expect, it } from 'vitest';
import { fillGaps } from '../../lib/plan';
import type { MixSet, Track } from '../../lib/types';
import { fillSetTracks } from '../useMixSets';

const track = (id: string, over: Partial<Track> = {}): Track => ({
  id, title: id, artists: 'A', bpm: null, key: null, dur: 200, genres: [], img: null, hue: 0, ...over,
});

describe('fillGaps', () => {
  it('fills only missing fields', () => {
    const t = track('a', { bpm: 120 });
    const out = fillGaps(t, { bpm: 99, key: '8A', genres: ['house'] });
    expect(out).toMatchObject({ bpm: 120, key: '8A', genres: ['house'] });
  });

  it('returns the same object when nothing changes', () => {
    const t = track('a', { bpm: 120, key: '8A', genres: ['house'] });
    expect(fillGaps(t, { bpm: 99 })).toBe(t);
    expect(fillGaps(t, undefined)).toBe(t);
  });
});

describe('fillSetTracks', () => {
  const sets: MixSet[] = [
    { id: 's1', title: 'One', created: 1, tracks: [track('a'), track('b', { bpm: 100, key: '1A', genres: ['x'] })] },
    { id: 's2', title: 'Two', created: 2, tracks: [track('a')] },
  ];

  it('fills the same track in every set it appears in', () => {
    const out = fillSetTracks(sets, { a: { bpm: 124, key: '5A' } });
    expect(out[0].tracks[0]).toMatchObject({ bpm: 124, key: '5A' });
    expect(out[1].tracks[0]).toMatchObject({ bpm: 124, key: '5A' });
    expect(out[0].tracks[1]).toBe(sets[0].tracks[1]);
  });

  it('returns the same array when nothing changes', () => {
    expect(fillSetTracks(sets, { zzz: { bpm: 1 } })).toBe(sets);
  });
});
