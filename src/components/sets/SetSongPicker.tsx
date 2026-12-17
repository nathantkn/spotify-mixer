import { Plus, Search } from 'lucide-react';
import { useEffect, useState, type Ref } from 'react';
import { trackProvider } from '../../lib/provider';
import { inPlanMatcher } from '../../lib/recommend';
import type { Track } from '../../lib/types';
import shared from '../../styles/shared.module.css';
import { Art } from '../mix/Art';
import styles from './SetsSidebar.module.css';

const MAX_RESULTS = 6;
const SEARCH_DEBOUNCE_MS = 250;

type SearchState = { status: 'idle' | 'loading' | 'done' | 'error'; tracks: Track[] };

/** Inline "add songs" panel inside a set card. Shows nothing until you type; then searches like the Add song sheet. */
export function SetSongPicker({
  setTracks,
  inputRef,
  onAdd,
  onDone,
}: {
  setTracks: Track[];
  inputRef?: Ref<HTMLInputElement>;
  onAdd: (track: Track) => void;
  onDone: () => void;
}) {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState<SearchState>({ status: 'idle', tracks: [] });
  const typed = query.trim() !== '';

  useEffect(() => {
    if (!typed) {
      setSearch({ status: 'idle', tracks: [] });
      return;
    }
    const ctrl = new AbortController();
    setSearch((s) => ({ ...s, status: 'loading' }));
    const timer = setTimeout(
      () =>
        trackProvider.search(query, ctrl.signal).then(
          (tracks) => !ctrl.signal.aborted && setSearch({ status: 'done', tracks }),
          (err) => {
            if (ctrl.signal.aborted) return;
            console.error(err);
            setSearch({ status: 'error', tracks: [] });
          },
        ),
      SEARCH_DEBOUNCE_MS,
    );
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [query, typed]);

  const inSet = inPlanMatcher(setTracks);
  const results = typed ? search.tracks.filter((t) => !inSet(t)).slice(0, MAX_RESULTS) : [];

  let status: string | null = null;
  if (typed && search.status === 'error') status = 'Search isn’t available right now.';
  else if (typed && search.status === 'loading' && !results.length) status = 'Searching…';
  else if (typed && search.status === 'done' && !results.length) status = 'No matches.';

  return (
    <div className={styles.picker}>
      <label className={styles.searchWrap}>
        <Search size={14} className={styles.searchIcon} aria-hidden="true" />
        <input
          ref={inputRef}
          className={shared.field}
          placeholder="Search songs to add"
          aria-label="Search songs to add to this set"
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && query) {
              e.stopPropagation();
              setQuery('');
            }
          }}
        />
      </label>

      {status ? (
        <p className={styles.pickerStatus} aria-live="polite">
          {status}
        </p>
      ) : (
        results.length > 0 && (
          <ul className={styles.pickerList} aria-label="Search results" aria-busy={search.status === 'loading'}>
            {results.map((t) => (
              <li key={t.id} className={styles.pickRow}>
                <Art track={t} size={28} radius={5} />
                <span className={shared.info}>
                  <span className={shared.title} title={t.title}>
                    {t.title}
                  </span>
                  <span className={shared.artist} title={t.artists}>
                    {t.artists}
                  </span>
                </span>
                <button
                  type="button"
                  className={styles.rowBtn}
                  aria-label={`Add “${t.title}” to this set`}
                  title="Add to set"
                  onClick={() => onAdd(t)}
                >
                  <Plus size={15} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )
      )}

      <button type="button" className={styles.pickerDone} onClick={onDone}>
        Done adding
      </button>
    </div>
  );
}
