import { ImportError } from './errors';
import { newId } from './format';
import { uniqueIds } from './plan';
import { fileTrack, isRecord, readTracks } from './planFile';
import type { MixSet, SetsFileV1 } from './types';

export function toSetsFile(sets: MixSet[], exported = Date.now()): SetsFileV1 {
  return {
    version: 1,
    kind: 'mixsets',
    exported,
    sets: sets.map(({ id, title, created, tracks }) => ({ id, title, created, tracks: tracks.map(fileTrack) })),
  };
}

export const serializeSets = (file: SetsFileV1) => JSON.stringify(file, null, 2);

export function setsFileName(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `mix-sets-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.mixsets.json`;
}

/** Forgiving v1 reader. Untitled sets get a name, bad tracks are dropped, missing ids are filled. */
export function parseSetsJson(text: string): MixSet[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ImportError('That JSON file couldn’t be read.');
  }
  if (!isRecord(data) || !Array.isArray(data.sets)) {
    throw new ImportError(
      isRecord(data) && Array.isArray(data.tracks)
        ? 'That’s a mix plan file. Open it from the start screen instead.'
        : 'This doesn’t look like a sets file.',
    );
  }
  return data.sets.filter(isRecord).map((s, i) => ({
    id: typeof s.id === 'string' && s.id.trim() ? s.id.trim() : newId('set'),
    title: typeof s.title === 'string' && s.title.trim() ? s.title.trim() : `Imported set ${i + 1}`,
    created: typeof s.created === 'number' && Number.isFinite(s.created) ? s.created : Date.now(),
    tracks: uniqueIds(readTracks(Array.isArray(s.tracks) ? s.tracks : [])),
  }));
}

const sameSet = (a: MixSet, b: MixSet) =>
  a.title === b.title && JSON.stringify(a.tracks.map(fileTrack)) === JSON.stringify(b.tracks.map(fileTrack));

/**
 * Adds imported sets in front of the existing ones without touching them. A set that's already here
 * unchanged is skipped; one that shares an id but differs comes in as a copy with a new id.
 */
export function mergeSets(existing: MixSet[], incoming: MixSet[]): { sets: MixSet[]; added: number; skipped: number } {
  const byId = new Map(existing.map((s) => [s.id, s]));
  const added: MixSet[] = [];
  let skipped = 0;
  for (const s of incoming) {
    const match = byId.get(s.id);
    if (match && sameSet(match, s)) {
      skipped++;
      continue;
    }
    const set = match || added.some((a) => a.id === s.id) ? { ...s, id: newId('set') } : s;
    added.push(set);
  }
  return { sets: [...added, ...existing], added: added.length, skipped };
}
