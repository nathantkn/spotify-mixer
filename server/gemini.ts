/**
 * Gemini suggests songs that might mix well; FreqBlog then verifies each one.
 * The prompt is built only from FreqBlog data (FreqSong). Spotify data must never reach it:
 * Spotify's Developer Policy (III.14) forbids ingesting Spotify Content into an AI model.
 * "Ask Gemini" ideas are built only from what the user typed (BPM, key, genre).
 */
import type { Idea, IdeasRequest, SongRef } from '../src/lib/apiTypes';
import { parseCamelot } from '../src/lib/camelot';
import { ConfigError, fetchWithTimeout, UpstreamError, type Deps } from './core';
import type { FreqSong } from './freqblog';

const BASE = 'https://generativelanguage.googleapis.com';
/**
 * Override with GEMINI_MODEL. Not the `gemini-flash-latest` alias: for new keys, generateContent on it
 * hangs without answering (checked 2026-10-29), while gemini-3.5-flash replies normally.
 */
const DEFAULT_MODEL = 'gemini-3.5-flash';
/** Each suggestion costs one FreqBlog lookup to verify, and the free tier is 1,000 a month. */
export const SUGGESTIONS = 10;
/** Ideas aren't verified, so they cost nothing beyond the one Gemini call. */
export const IDEAS = 10;
/** The most a suggestion call may take; /api/recommend shortens it to fit its own deadline. */
export const GEMINI_TIMEOUT_MS = 15_000;

const describe = (s: FreqSong) =>
  `"${s.title}" by ${s.artist} — ${s.bpm ? `${s.bpm} BPM` : 'tempo unknown'}, ${
    s.key ? `key ${s.key} (Camelot)` : 'key unknown'
  }${s.genres.length ? `, genres: ${s.genres.join(', ')}` : ''}`;

export function buildRecommendationPrompt(seeds: FreqSong[], count = SUGGESTIONS): string {
  const bridge = seeds.length > 1;
  return [
    `You are helping a DJ plan a mix. Suggest ${count} real, commercially released songs that would mix well ${
      bridge ? 'as a bridge between these two songs, played between them' : 'right after this song'
    }:`,
    ...seeds.map((s, i) => `${i + 1}. ${describe(s)}`),
    '',
    'Rules:',
    `- Tempo within about 6% of ${bridge ? 'both songs' : 'the song'}; half or double time is fine.`,
    '- Harmonically compatible: the same Camelot key, one step around the wheel, or the relative major/minor.',
    '- Similar genre and energy.',
    '- Only songs you are confident exist, with the primary artist as credited. No covers, remixes or the songs above.',
    'Reply with JSON only.',
  ].join('\n');
}

const RESPONSE_SCHEMA = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: { title: { type: 'STRING' }, artist: { type: 'STRING' } },
    required: ['title', 'artist'],
  },
};

/** Gemini's reply text → the objects in its list. Tolerates code fences and a wrapping object. */
function replyItems(text: string): Record<string, unknown>[] {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''));
  } catch {
    return [];
  }
  const list = Array.isArray(data)
    ? data
    : typeof data === 'object' && data !== null
      ? (Object.values(data).find(Array.isArray) ?? [])
      : [];
  return (list as unknown[]).filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null);
}

/** Items with a non-empty title and artist, trimmed. */
const named = (items: Record<string, unknown>[], max: number) =>
  items
    .filter((x) => typeof x.title === 'string' && typeof x.artist === 'string' && x.title.trim() && x.artist.trim())
    .slice(0, max)
    .map((x): Record<string, unknown> & { title: string; artist: string } => ({
      ...x,
      title: String(x.title).trim(),
      artist: String(x.artist).trim(),
    }));

/** Gemini's reply text → song references. */
export function parseSuggestions(text: string, max = SUGGESTIONS): SongRef[] {
  return named(replyItems(text), max).map((x) => ({ title: x.title, artists: x.artist }));
}

export function buildIdeasPrompt({ bpm, key, genre }: IdeasRequest, count = IDEAS): string {
  const wants = [
    genre && `- Genre or style: ${genre}`,
    bpm && `- Tempo: about ${bpm} BPM (half or double time is fine)`,
    key && `- Key: ${key} (Camelot), or a compatible key: the same, one step around the wheel, or the relative major/minor`,
  ].filter(Boolean);
  return [
    `You are helping a DJ find songs to experiment with in a mix. Suggest ${count} real, commercially released songs that fit:`,
    ...wants,
    '',
    'Rules:',
    `- Fit the ${genre ? 'genre and feel' : 'requested tempo and key'} first${genre && (bpm || key) ? '; get tempo and key as close as you can' : ''}.`,
    '- Mix well-known tracks with a few less obvious picks, and vary the artists.',
    "- For each song give its usual BPM and Camelot key as best you know them (null if you don't know). Don't just repeat the requested values.",
    '- Also say in under 12 words what it sounds like and why it fits, without mentioning tempo or key.',
    '- Only songs you are confident exist, with the primary artist as credited. No covers or remixes.',
    'Reply with JSON only.',
  ].join('\n');
}

const IDEAS_SCHEMA = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: {
      title: { type: 'STRING' },
      artist: { type: 'STRING' },
      bpm: { type: 'NUMBER', nullable: true },
      key: { type: 'STRING', nullable: true },
      reason: { type: 'STRING' },
    },
    required: ['title', 'artist'],
  },
};

/** Gemini's ideas reply → ideas, keeping its BPM and key estimates only when they're plausible. */
export function parseIdeas(text: string, max = IDEAS): Idea[] {
  return named(replyItems(text), max).map((x) => {
    const bpm = Number(x.bpm);
    return {
      title: x.title,
      artists: x.artist,
      bpm: x.bpm != null && Number.isFinite(bpm) && bpm >= 40 && bpm <= 220 ? Math.round(bpm) : null,
      key: parseCamelot(x.key),
      reason: typeof x.reason === 'string' ? x.reason.trim().slice(0, 120) : '',
    };
  });
}

export function createGemini({ env, fetch }: Deps) {
  const configured = Boolean(env.GEMINI_API_KEY);
  const model = env.GEMINI_MODEL || DEFAULT_MODEL;

  /** One generateContent call; returns the answer text (thought parts left out). */
  async function generate(prompt: string, schema: object, temperature: number, timeoutMs: number): Promise<string> {
    if (!env.GEMINI_API_KEY) throw new ConfigError('GEMINI_API_KEY is not set');
    const url = `${BASE}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetchWithTimeout(fetch, 'Gemini', url, {
      method: 'POST',
      headers: { 'x-goog-api-key': env.GEMINI_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: schema,
          temperature,
          // Listing songs doesn't need deep reasoning, and latency matters inside the 25s window.
          thinkingConfig: { thinkingLevel: 'low' },
        },
      }),
    }, timeoutMs);
    if (!res.ok) {
      // Gemini's error body says why (bad key, unknown model, quota); keep it for the server log.
      const detail = await res.text().catch(() => '');
      throw new UpstreamError('Gemini', res.status, `responded with ${res.status}: ${detail.slice(0, 300)}`);
    }
    const body = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
    };
    // Thinking models can return thought parts; only the answer parts hold the JSON.
    return (body.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => !p.thought)
      .map((p) => p.text ?? '')
      .join('');
  }

  async function suggest(
    seeds: FreqSong[],
    { count = SUGGESTIONS, timeoutMs = GEMINI_TIMEOUT_MS } = {},
  ): Promise<SongRef[]> {
    const text = await generate(buildRecommendationPrompt(seeds, count), RESPONSE_SCHEMA, 0.6, timeoutMs);
    return parseSuggestions(text, count);
  }

  /** Songs to try for what the user typed. Higher temperature: these are for experimenting. */
  async function ideas(req: IdeasRequest, count = IDEAS): Promise<Idea[]> {
    return parseIdeas(await generate(buildIdeasPrompt(req, count), IDEAS_SCHEMA, 0.8, GEMINI_TIMEOUT_MS), count);
  }

  return { configured, model, suggest, ideas };
}

export type Gemini = ReturnType<typeof createGemini>;
