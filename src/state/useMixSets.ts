import { useCallback, useEffect, useRef, useState } from 'react';
import { newId } from '../lib/format';
import { fillGaps, uniqueIds } from '../lib/plan';
import { trackProvider, type TrackFeatures } from '../lib/provider';
import { mergeSets } from '../lib/setsFile';
import type { MixSet, Track } from '../lib/types';
import { setStorage } from './setStorage';

const needsFeatures = (t: Track) => t.bpm == null || t.key == null || !t.genres.length;

/** Fills gaps in every set's tracks (matched by id). Returns the same array when nothing changed. */
export function fillSetTracks(sets: MixSet[], patches: Record<string, TrackFeatures>): MixSet[] {
  let changed = false;
  const next = sets.map((s) => {
    const tracks = s.tracks.map((t) => fillGaps(t, patches[t.id]));
    if (tracks.every((t, i) => t === s.tracks[i])) return s;
    changed = true;
    return { ...s, tracks };
  });
  return changed ? next : sets;
}

/** The saved sets, newest first. Every change is written straight to storage. */
export function useMixSets() {
  const [sets, setSets] = useState<MixSet[]>(() => setStorage.load());

  const update = useCallback((fn: (sets: MixSet[]) => MixSet[]) => {
    setSets((prev) => {
      const next = fn(prev);
      if (next !== prev) setStorage.save(next);
      return next;
    });
  }, []);

  const create = useCallback(
    (title: string, tracks: Track[]): MixSet => {
      const set: MixSet = { id: newId('set'), title, tracks, created: Date.now() };
      update((prev) => [set, ...prev]);
      return set;
    },
    [update],
  );

  // Songs added from search arrive without BPM, key or genres (Spotify doesn't have them), so look
  // them up the same way the main mix does: once per track, cached by the provider.
  const asked = useRef(new Set<string>());
  useEffect(() => {
    const missing = new Map<string, Track>();
    for (const s of sets) for (const t of s.tracks) if (needsFeatures(t) && !asked.current.has(t.id)) missing.set(t.id, t);
    if (!missing.size) return;
    for (const id of missing.keys()) asked.current.add(id);
    trackProvider.features([...missing.values()]).then(
      (patches) => Object.keys(patches).length && update((prev) => fillSetTracks(prev, patches)),
      (err) => console.error(err),
    );
  }, [sets, update]);

  const edit = (id: string, fn: (s: MixSet) => MixSet) => update((prev) => prev.map((s) => (s.id === id ? fn(s) : s)));

  return {
    sets,
    create,
    rename: (id: string, title: string) => edit(id, (s) => ({ ...s, title })),
    /** Inserts a song (at the end by default); ids are kept unique within the set, as they key rows and drag handles. */
    addTrack: (id: string, track: Track, index?: number) =>
      edit(id, (s) => {
        const tracks = [...s.tracks];
        tracks.splice(index ?? tracks.length, 0, track);
        return { ...s, tracks: uniqueIds(tracks) };
      }),
    moveTrack: (id: string, from: number, to: number) =>
      edit(id, (s) => {
        const n = s.tracks.length;
        if (from === to || from < 0 || to < 0 || from >= n || to >= n) return s;
        const tracks = [...s.tracks];
        const [moved] = tracks.splice(from, 1);
        tracks.splice(to, 0, moved);
        return { ...s, tracks };
      }),
    removeTrack: (id: string, trackId: string) => edit(id, (s) => ({ ...s, tracks: s.tracks.filter((t) => t.id !== trackId) })),
    /** Merges sets read from a file; see mergeSets. */
    importSets: (incoming: MixSet[]) => {
      const result = mergeSets(sets, incoming);
      if (result.added) update((prev) => mergeSets(prev, incoming).sets);
      return result;
    },
    remove: (id: string) => update((prev) => prev.filter((s) => s.id !== id)),
  };
}
