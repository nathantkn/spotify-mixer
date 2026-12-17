import { ArrowUp, Check, LoaderCircle, Plus, Sparkles, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { Idea, IdeasRequest } from '../../lib/apiTypes';
import { ALL_KEYS } from '../../lib/camelot';
import { formatArtists, hueOf, newId } from '../../lib/format';
import { trackProvider } from '../../lib/provider';
import { inPlanMatcher } from '../../lib/recommend';
import type { CamelotKey } from '../../lib/types';
import { usePlan } from '../../state/usePlan';
import shared from '../../styles/shared.module.css';
import styles from './AskGemini.module.css';

type Turn = { id: number; ask: IdeasRequest; reply: 'loading' | 'error' | Idea[] };

const summary = ({ bpm, key, genre }: IdeasRequest) => [bpm && `${bpm} BPM`, key, genre].filter(Boolean).join(' · ');

/**
 * Floating "Ask Gemini" chat: type a BPM, key and/or genre, get songs to experiment with.
 * BPM and key in the replies are Gemini's estimates; adding a song looks up the real ones.
 */
export function AskGemini() {
  const { plan, dispatch } = usePlan();
  const [open, setOpen] = useState(false);
  const [bpm, setBpm] = useState('');
  const [key, setKey] = useState<CamelotKey | ''>('');
  const [genre, setGenre] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const nextId = useRef(0);
  const panelId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const firstField = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    firstField.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      // While a sheet is open the page (and this chat) is inert, and Escape belongs to the sheet.
      if (e.key === 'Escape' && !toggle.current?.closest('[inert]')) close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  // Keep the newest question in view, with its answer below it.
  useEffect(() => {
    const last = log.current?.querySelector<HTMLElement>('[data-turn]:last-of-type');
    if (log.current && last) log.current.scrollTop = last.offsetTop - 16;
  }, [turns, open]);

  const bpmValue = Math.round(Number(bpm));
  const bpmOk = bpm.trim() === '' || (bpmValue >= 40 && bpmValue <= 220);
  const busy = turns.some((t) => t.reply === 'loading');
  const canAsk = !busy && bpmOk && (bpmValue > 0 || key !== '' || genre.trim() !== '');
  const inPlan = inPlanMatcher(plan.tracks);

  function close() {
    setOpen(false);
    toggle.current?.focus();
  }

  function ask(e: FormEvent) {
    e.preventDefault();
    if (!canAsk) return;
    const req: IdeasRequest = { bpm: bpmValue > 0 ? bpmValue : null, key: key || null, genre: genre.trim() };
    const id = nextId.current++;
    const settle = (reply: Turn['reply']) => setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, reply } : t)));
    setTurns((ts) => [...ts, { id, ask: req, reply: 'loading' }]);
    trackProvider.ideas(req).then(settle, (err) => {
      console.error(err);
      settle('error');
    });
  }

  function add(idea: Idea) {
    // BPM and key left empty on purpose: enrichment looks up the real ones, and Spotify matching adds art.
    dispatch({
      type: 'add',
      track: { id: newId('g'), title: idea.title, artists: formatArtists(idea.artists) || 'Unknown artist', bpm: null, key: null, dur: null, genres: [], img: null, hue: hueOf(idea.title) },
    });
  }

  return (
    <>
      {open && (
        <section
          id={panelId}
          className={styles.panel}
          role="dialog"
          aria-label="Ask Gemini"
        >
          <header className={styles.head}>
            <span className={styles.headTitle}>
              <Sparkles size={15} aria-hidden="true" />
              Ask Gemini
            </span>
            <button type="button" className={styles.close} aria-label="Close" onClick={close}>
              <X size={16} aria-hidden="true" />
            </button>
          </header>

          <div ref={log} className={styles.log} aria-live="polite">
            <p className={styles.intro}>
              Give me a tempo, key or genre and I’ll suggest songs to try. BPM and key shown are my estimates; the
              real ones are looked up when you add a song.
            </p>
            {turns.map((t) => (
              <div key={t.id} className={styles.turn} data-turn>
                <div className={styles.you}>{summary(t.ask)}</div>
                {t.reply === 'loading' ? (
                  <div className={styles.status} aria-busy="true">
                    <LoaderCircle size={14} className={styles.spin} aria-hidden="true" />
                    Thinking…
                  </div>
                ) : t.reply === 'error' ? (
                  <div className={styles.status}>Couldn’t get ideas right now. Try again.</div>
                ) : !t.reply.length ? (
                  <div className={styles.status}>No ideas this time. Try a broader genre.</div>
                ) : (
                  <ul className={styles.ideas} aria-label={`Ideas for ${summary(t.ask)}`}>
                    {t.reply.map((idea, i) => {
                      const added = inPlan(idea);
                      return (
                        <li key={i} className={styles.idea}>
                          <div className={shared.info}>
                            <span className={shared.title} title={idea.title}>
                              {idea.title}
                            </span>
                            <span className={shared.artist} title={formatArtists(idea.artists)}>
                              {formatArtists(idea.artists)}
                            </span>
                            <span className={styles.meta}>
                              <span title="Gemini’s estimate">
                                ≈ {idea.key ?? '–'} · {idea.bpm ?? '–'} BPM
                              </span>
                              {idea.reason && <> · {idea.reason}</>}
                            </span>
                          </div>
                          <button
                            type="button"
                            className={styles.add}
                            // aria-disabled, not disabled, so keyboard focus stays put after adding.
                            aria-disabled={added}
                            title={added ? 'In your mix' : 'Add to end of mix'}
                            aria-label={added ? `“${idea.title}” is in your mix` : `Add “${idea.title}” to end of mix`}
                            onClick={() => !added && add(idea)}
                          >
                            {added ? <Check size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ))}
          </div>

          <form className={styles.form} onSubmit={ask} noValidate>
            <div className={styles.row}>
              <label>
                <span className={styles.lbl}>BPM</span>
                <input
                  ref={firstField}
                  className={shared.field}
                  type="number"
                  inputMode="decimal"
                  min={40}
                  max={220}
                  placeholder="124"
                  aria-invalid={!bpmOk}
                  value={bpm}
                  onChange={(e) => setBpm(e.target.value)}
                />
              </label>
              <label>
                <span className={styles.lbl}>Key</span>
                <select className={shared.field} value={key} onChange={(e) => setKey(e.target.value as CamelotKey | '')}>
                  <option value="">Any</option>
                  {ALL_KEYS.map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className={styles.genre}>
              <span className={styles.lbl}>Ideal genre</span>
              <span className={styles.send}>
                <input
                  className={shared.field}
                  placeholder="e.g. deep house"
                  maxLength={60}
                  value={genre}
                  onChange={(e) => setGenre(e.target.value)}
                />
                <button type="submit" className={styles.sendBtn} disabled={!canAsk} aria-label="Ask Gemini" title="Ask Gemini">
                  {busy ? <LoaderCircle size={16} className={styles.spin} aria-hidden="true" /> : <ArrowUp size={16} aria-hidden="true" />}
                </button>
              </span>
            </label>
            {!bpmOk && <p className={styles.err}>BPM should be between 40 and 220.</p>}
          </form>
        </section>
      )}

      <button
        ref={toggle}
        type="button"
        className={styles.fab}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {open ? <X size={16} aria-hidden="true" /> : <Sparkles size={16} aria-hidden="true" />}
        Ask Gemini
      </button>
    </>
  );
}
