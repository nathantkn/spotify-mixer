import { formatArtists } from '../lib/format';
import type { MixSet } from '../lib/types';

export const SETS_KEY = 'mixplanner.sets.v1';

const isSet = (s: unknown): s is MixSet =>
  typeof s === 'object' && s !== null && typeof (s as MixSet).id === 'string' && Array.isArray((s as MixSet).tracks);

/** localStorage-backed list of sets, falling back to memory whenever storage is missing, blocked or full. */
export function createSetStorage(getStorage: () => Storage | undefined = () => globalThis.localStorage) {
  let memory: MixSet[] = [];
  let useMemory = false;
  return {
    load(): MixSet[] {
      if (useMemory) return memory;
      try {
        const raw = getStorage()?.getItem(SETS_KEY);
        if (raw == null) return memory;
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed)) return memory;
        // Older saves may hold "A; B" artist lists.
        return parsed.filter(isSet).map((s) => ({ ...s, tracks: s.tracks.map((t) => ({ ...t, artists: formatArtists(t.artists ?? '') || 'Unknown artist' })) }));
      } catch {
        return memory;
      }
    },
    save(sets: MixSet[]) {
      memory = sets;
      try {
        const storage = getStorage();
        if (!storage) throw new Error('no storage');
        storage.setItem(SETS_KEY, JSON.stringify(sets));
      } catch {
        useMemory = true;
      }
    },
  };
}

export const setStorage = createSetStorage();
