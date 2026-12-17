import { newId } from './format';
import type { TrackFeatures } from './provider';
import type { NoteKey, PlanState, Track } from './types';

export const DEFAULT_TITLE = 'Untitled mix';

export const noteKey = (fromId: string, toId: string): NoteKey => `${fromId}|${toId}`;

export function emptyPlan(): PlanState {
  return { id: newId('plan'), title: DEFAULT_TITLE, tracks: [], notes: {} };
}

/** Average rating over the neighbouring pairs in the current order; null when none are rated. */
export function avgMix(plan: Pick<PlanState, 'tracks' | 'notes'>): number | null {
  const rated: number[] = [];
  for (let i = 0; i < plan.tracks.length - 1; i++) {
    const r = plan.notes[noteKey(plan.tracks[i].id, plan.tracks[i + 1].id)]?.rating;
    if (r) rated.push(r);
  }
  return rated.length ? rated.reduce((a, b) => a + b, 0) / rated.length : null;
}

export const totalSeconds = (tracks: Track[]) => tracks.reduce((sum, t) => sum + (t.dur ?? 0), 0);

/** Ids are used as React keys, sortable ids and note keys, so they must be unique and pipe-free. */
export function uniqueIds<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.map((item) => {
    const base = item.id.replace(/\|/g, '_');
    let id = base;
    for (let n = 2; seen.has(id); n++) id = `${base}~${n}`;
    seen.add(id);
    return id === item.id ? item : { ...item, id };
  });
}

/** Fills a track's missing catalogue facts from a lookup; never overwrites what's there. Same object back when nothing changed. */
export function fillGaps(track: Track, patch: TrackFeatures | undefined): Track {
  if (!patch) return track;
  let next: Track | null = null;
  for (const k of ['bpm', 'key', 'dur', 'img', 'spotifyId'] as const) {
    if (track[k] == null && patch[k] != null) {
      next ??= { ...track };
      (next as Record<typeof k, unknown>)[k] = patch[k];
    }
  }
  if (!track.genres.length && patch.genres?.length) {
    next ??= { ...track };
    next.genres = patch.genres;
  }
  return next ?? track;
}
