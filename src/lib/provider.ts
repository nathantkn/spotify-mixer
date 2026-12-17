import type { Idea, IdeasRequest } from './apiTypes';
import { apiProvider } from './apiProvider';
import { mockProvider } from './mockProvider';
import type { Track } from './types';

/** Catalogue facts a provider can fill in for a track that's missing them. */
export type TrackFeatures = Partial<Pick<Track, 'bpm' | 'key' | 'dur' | 'img' | 'genres' | 'spotifyId'>>;

export interface TrackProvider {
  /** Add-song search. */
  search(query: string, signal?: AbortSignal): Promise<Track[]>;
  /** Tracks that may mix well with the seeds. The app filters and ranks them itself (recommend.ts). */
  candidates(seeds: Track[], signal?: AbortSignal): Promise<Track[]>;
  /** Candidates already fetched for these seeds this session, without asking again; null if none. */
  cachedCandidates(seeds: Track[]): Track[] | null;
  /** Features for tracks the provider knows, keyed by track id. Unknown tracks are left out. */
  features(tracks: Track[]): Promise<Record<string, TrackFeatures>>;
  /** "Ask Gemini": songs to try for a BPM, key and/or genre, with Gemini's own estimates. */
  ideas(req: IdeasRequest): Promise<Idea[]>;
  /** Spotify id, album art and length for tracks, keyed by track id. Unmatched tracks are left out. */
  spotifyDetails(tracks: Track[]): Promise<Record<string, TrackFeatures>>;
}

// All app code goes through this. Set VITE_TRACK_PROVIDER=mock to work offline.
export const trackProvider: TrackProvider = import.meta.env.VITE_TRACK_PROVIDER === 'mock' ? mockProvider : apiProvider;
