import { describe, expect, it } from 'vitest';
import { ImportError } from '../errors';
import { mergeSets, parseSetsJson, serializeSets, setsFileName, toSetsFile } from '../setsFile';
import type { MixSet, Track } from '../types';

const track = (id: string, over: Partial<Track> = {}): Track => ({
  id, title: `Song ${id}`, artists: 'A', bpm: 120, key: '8A', dur: 200, genres: ['house'], img: null, hue: 10, ...over,
});
const set = (id: string, tracks: Track[] = [track('a'), track('b')], title = `Set ${id}`): MixSet => ({ id, title, created: 5, tracks });

describe('sets file', () => {
  it('round-trips through export and import', () => {
    const sets = [set('s1'), set('s2', [track('c', { spotifyId: '4uLU6hMCjMI75M1A2tKUQC' })])];
    const file = toSetsFile(sets, 99);
    expect(file).toMatchObject({ version: 1, kind: 'mixsets', exported: 99 });
    expect(parseSetsJson(serializeSets(file))).toEqual(sets);
  });

  it('drops unknown track fields on export', () => {
    const t = { ...track('a'), extra: 'x' } as Track;
    expect(toSetsFile([set('s1', [t])]).sets[0].tracks[0]).not.toHaveProperty('extra');
  });

  it('reads forgivingly: fills ids and names, drops untitled tracks, dedupes track ids', () => {
    const json = JSON.stringify({ sets: [{ tracks: [{ id: 'x', title: 'One' }, { title: '' }, { id: 'x', title: 'Two' }] }, 'junk'] });
    const [s] = parseSetsJson(json);
    expect(s.id).toMatch(/^set/);
    expect(s.title).toBe('Imported set 1');
    expect(s.tracks.map((t) => [t.id, t.title, t.bpm])).toEqual([['x', 'One', null], ['x~2', 'Two', null]]);
  });

  it('rejects bad JSON, plan files and other files with a readable error', () => {
    expect(() => parseSetsJson('{nope')).toThrow(ImportError);
    expect(() => parseSetsJson(JSON.stringify({ version: 1, tracks: [] }))).toThrow(/mix plan file/);
    expect(() => parseSetsJson('[]')).toThrow(/sets file/);
  });

  it('names the file by date', () => {
    expect(setsFileName(new Date(2026, 0, 5))).toBe('mix-sets-2026-01-05.mixsets.json');
  });
});

describe('mergeSets', () => {
  it('adds new sets in front and leaves existing ones alone', () => {
    const existing = [set('s1')];
    const r = mergeSets(existing, [set('s2')]);
    expect(r.sets.map((s) => s.id)).toEqual(['s2', 's1']);
    expect(r.sets[1]).toBe(existing[0]);
    expect(r).toMatchObject({ added: 1, skipped: 0 });
  });

  it('skips sets that are already here unchanged', () => {
    const r = mergeSets([set('s1')], [set('s1')]);
    expect(r).toMatchObject({ added: 0, skipped: 1 });
    expect(r.sets).toHaveLength(1);
  });

  it('imports a changed set with the same id as a copy', () => {
    const r = mergeSets([set('s1')], [set('s1', [track('z')], 'Edited')]);
    expect(r.sets).toHaveLength(2);
    expect(r.sets[0].id).not.toBe('s1');
    expect(r.sets[0].title).toBe('Edited');
    expect(r.sets[1].id).toBe('s1');
  });
});
