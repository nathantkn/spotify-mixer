/** The /api endpoints. Shared by the Vercel functions (api/) and the Vite dev server. */
import {
  FEATURES_BATCH,
  type ApiErrorBody,
  type FeaturesRequest,
  type FeaturesResponse,
  type Idea,
  type IdeasRequest,
  type IdeasResponse,
  type RecommendRequest,
  type SongRef,
  type SpotifyDetailsRequest,
  type SpotifyDetailsResponse,
  type TracksResponse,
} from '../src/lib/apiTypes';
import { parseCamelot } from '../src/lib/camelot';
import { spotifyIdOf } from '../src/lib/spotifyId';
import type { Track } from '../src/lib/types';
import { BadRequest, ConfigError, HOUR, mapLimit, TtlCache, UpstreamError, type Deps } from './core';
import { createGemini, GEMINI_TIMEOUT_MS, type Gemini } from './gemini';
import { createFreqBlog, freqToTrack, type FreqBlog, type FreqSong } from './freqblog';
import { createSpotify, type Spotify } from './spotify';

export interface Services {
  freq: FreqBlog;
  spotify: Spotify;
  gemini: Gemini;
  recommendations: TtlCache<Track[]>;
  now: () => number;
}

export function createServices(deps: Deps): Services {
  return {
    now: deps.now ?? Date.now,
    freq: createFreqBlog(deps),
    spotify: createSpotify(deps),
    gemini: createGemini(deps),
    recommendations: new TtlCache<Track[]>(6 * HOUR, 300, deps.now),
  };
}

const SEARCH_RESULTS = 8;
/**
 * /api/recommend answers within this, partial if need be. Vercel ends an Edge function with a 504
 * if it hasn't started responding after 25s, and the steps' own timeouts add up to more than that.
 */
const RECOMMEND_BUDGET_MS = 21_000;
/** Kept back from Gemini's share of the budget for verifying its suggestions. */
const VERIFY_RESERVE_MS = 5_000;
/**
 * How many search results get BPM/key up front. 0 because FreqBlog's free tier is 1,000 lookups a month:
 * results show "–" and a song is looked up once, when it's added (via /api/features).
 */
const SEARCH_ENRICH = 0;

const json = <T>(body: T, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

/** `p`'s value, or `fallback` if it hasn't settled by `deadline`. */
function by<T>(deadline: number, now: () => number, p: Promise<T>, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => (timer = setTimeout(() => resolve(fallback), Math.max(0, deadline - now()))));
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

const fail = (status: number, error: string) => json<ApiErrorBody>({ error }, status);

async function readJson<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new BadRequest('Body must be JSON');
  }
}

function songRefs(value: unknown, max: number): SongRef[] {
  if (!Array.isArray(value)) throw new BadRequest('Expected an array of songs');
  return value
    .slice(0, max)
    .filter((s) => s && typeof s.title === 'string' && s.title.trim())
    .map((s) => ({ ...s, title: String(s.title), artists: String(s.artists ?? '') }));
}

/** FreqBlog facts onto a track; quietly keeps the track as-is if the lookup fails. */
async function withFreq(freq: FreqBlog, t: Track): Promise<Track> {
  if (!freq.configured) return t;
  const s = await freq.lookup(t).catch(() => null);
  return s ? { ...t, bpm: s.bpm, key: s.key, genres: s.genres.length ? s.genres : t.genres } : t;
}

async function search(svc: Services, q: string): Promise<Track[]> {
  if (!q.trim()) return [];
  if (svc.spotify.configured) {
    try {
      const found = (await svc.spotify.search(q, 10)).slice(0, SEARCH_RESULTS);
      const enriched = await mapLimit(found.slice(0, SEARCH_ENRICH), 3, (t) => withFreq(svc.freq, t));
      return [...enriched, ...found.slice(SEARCH_ENRICH)];
    } catch (e) {
      // 401/403: app-only Spotify access refused (Spotify is moving away from it). Fall back below.
      if (!(e instanceof UpstreamError && (e.status === 401 || e.status === 403))) throw e;
    }
  }
  // FreqBlog has no text search, so the fallback is one best-guess lookup by name.
  const hit = await svc.freq.lookup({ title: q, artists: '' }, { verify: false });
  return hit ? [freqToTrack(hit)] : [];
}

async function features(svc: Services, body: FeaturesRequest): Promise<FeaturesResponse> {
  if (!svc.freq.configured) throw new ConfigError('FREQBLOG_API_KEY is not set');
  const tracks = songRefs(body?.tracks, FEATURES_BATCH) as FeaturesRequest['tracks'];
  const found = await mapLimit(tracks, 4, (t) => svc.freq.lookup(t).catch(() => null));
  const out: FeaturesResponse['features'] = {};
  tracks.forEach((t, i) => {
    const s = found[i];
    if (s && typeof t.id === 'string') out[t.id] = { bpm: s.bpm, key: s.key, ...(s.genres.length && { genres: s.genres }) };
  });
  return { features: out };
}

/**
 * Spotify id, art and length for imported tracks. By id when the track has one (Exportify CSVs),
 * otherwise by title + artist search with the same-song check. Unmatched tracks are left out.
 */
async function spotifyDetails(svc: Services, body: SpotifyDetailsRequest): Promise<SpotifyDetailsResponse> {
  if (!svc.spotify.configured) throw new ConfigError('SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET are not set');
  const tracks = songRefs(body?.tracks, FEATURES_BATCH) as SpotifyDetailsRequest['tracks'];
  const found = await mapLimit(tracks, 3, async (t) => {
    const sid = typeof t.spotifyId === 'string' ? spotifyIdOf(t.spotifyId) : spotifyIdOf(String(t.id));
    if (sid) {
      try {
        const byId = await svc.spotify.getTrack(sid);
        if (byId) return byId;
      } catch (e) {
        // 403: lookup by id refused for app-only tokens; searching still works.
        if (!(e instanceof UpstreamError && (e.status === 401 || e.status === 403))) throw e;
      }
    }
    return svc.spotify.find(t);
  });
  const details: SpotifyDetailsResponse['details'] = {};
  tracks.forEach((t, i) => {
    const s = found[i];
    if (s && typeof t.id === 'string') details[t.id] = { spotifyId: s.spotifyId, img: s.img, dur: s.dur };
  });
  return { details };
}

/**
 * Seeds → their FreqBlog entries → Gemini suggestions (from FreqBlog data only) →
 * each suggestion verified on FreqBlog (real BPM/key; invented songs drop out) → Spotify for art.
 * The app then filters and ranks these with its own key/BPM/genre score.
 */
async function recommend(svc: Services, body: RecommendRequest): Promise<Track[]> {
  if (!svc.freq.configured) throw new ConfigError('FREQBLOG_API_KEY is not set');
  if (!svc.gemini.configured) throw new ConfigError('GEMINI_API_KEY is not set');
  const deadline = svc.now() + RECOMMEND_BUDGET_MS;
  const refs = songRefs(body?.seeds, 2);
  const seeds = (await mapLimit(refs, 2, (s) => svc.freq.lookup(s))).filter((s): s is FreqSong => s !== null);
  if (!seeds.length) return []; // not in FreqBlog, so nothing trustworthy to prompt with

  const cacheKey = seeds.map((s) => s.id).join('|');
  const cached = svc.recommendations.get(cacheKey);
  if (cached) return cached;

  const geminiMs = Math.min(GEMINI_TIMEOUT_MS, deadline - VERIFY_RESERVE_MS - svc.now());
  if (geminiMs < 2_000) throw new UpstreamError('FreqBlog', 504, 'was too slow to leave time for suggestions');
  const suggestions = await svc.gemini.suggest(seeds, { timeoutMs: geminiMs });

  // Suggestions not verified by the deadline are left out, and then the result isn't cached.
  let complete = true;
  const seen = new Set(seeds.map((s) => s.id));
  const found = await mapLimit(suggestions, 4, async (ref): Promise<Track | null> => {
    if (svc.now() >= deadline) {
      complete = false; // don't spend FreqBlog quota on lookups that can't make it
      return null;
    }
    const s = await by(deadline, svc.now, svc.freq.lookup(ref).catch(() => null), undefined);
    if (s === undefined) complete = false;
    if (!s || seen.has(s.id)) return null;
    seen.add(s.id);
    const sp = svc.spotify.configured
      ? await by(deadline, svc.now, svc.spotify.find({ title: s.title, artists: s.artist }).catch(() => null), undefined)
      : null;
    if (sp === undefined) complete = false;
    return sp ? { ...sp, bpm: s.bpm, key: s.key, genres: s.genres } : freqToTrack(s);
  });
  const tracks = found.filter((t): t is Track => t !== null);
  if (complete) svc.recommendations.set(cacheKey, tracks);
  return tracks;
}

/**
 * "Ask Gemini": songs to try for a BPM, key and/or genre. Gemini's estimates only; nothing is looked up.
 * Not cached, so asking again brings new ideas.
 */
async function ideas(svc: Services, body: IdeasRequest): Promise<Idea[]> {
  if (!svc.gemini.configured) throw new ConfigError('GEMINI_API_KEY is not set');
  const bpmRaw = Number(body?.bpm);
  const req: IdeasRequest = {
    bpm: body?.bpm != null && Number.isFinite(bpmRaw) && bpmRaw >= 40 && bpmRaw <= 220 ? Math.round(bpmRaw) : null,
    key: parseCamelot(body?.key),
    genre: typeof body?.genre === 'string' ? body.genre.trim().replace(/\s+/g, ' ').slice(0, 60) : '',
  };
  if (!req.bpm && !req.key && !req.genre) throw new BadRequest('Give a BPM, key or genre');
  return svc.gemini.ideas(req);
}

export async function handleApi(request: Request, svc: Services): Promise<Response> {
  const url = new URL(request.url);
  const route = `${request.method} ${url.pathname.replace(/\/+$/, '')}`;
  try {
    switch (route) {
      case 'GET /api/search':
        return json<TracksResponse>({ tracks: await search(svc, url.searchParams.get('q') ?? '') });
      case 'POST /api/features':
        return json<FeaturesResponse>(await features(svc, await readJson(request)));
      case 'POST /api/spotify-details':
        return json<SpotifyDetailsResponse>(await spotifyDetails(svc, await readJson(request)));
      case 'POST /api/recommend':
        return json<TracksResponse>({ tracks: await recommend(svc, await readJson(request)) });
      case 'POST /api/ideas':
        return json<IdeasResponse>({ ideas: await ideas(svc, await readJson(request)) });
      default:
        return fail(404, `No route for ${route}`);
    }
  } catch (e) {
    if (e instanceof BadRequest) return fail(400, e.message);
    if (e instanceof ConfigError) return fail(503, e.message);
    if (e instanceof UpstreamError) {
      console.warn(`[api] ${route}: ${e.message}`);
      return fail(e.status === 504 ? 504 : e.status === 429 ? 503 : 502, e.message);
    }
    console.error(e);
    return fail(500, 'Something went wrong');
  }
}
