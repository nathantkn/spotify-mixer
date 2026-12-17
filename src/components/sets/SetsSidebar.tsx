import { ChevronRight, Copy, Download, Layers, ListPlus, PanelRightClose, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { cx } from '../../lib/cx';
import { downloadText } from '../../lib/download';
import { ImportError } from '../../lib/errors';
import { plural } from '../../lib/format';
import { DEFAULT_TITLE, totalSeconds } from '../../lib/plan';
import { parseSetsJson, serializeSets, setsFileName, toSetsFile } from '../../lib/setsFile';
import type { MixSet, Track } from '../../lib/types';
import { useMixSets } from '../../state/useMixSets';
import { usePlan } from '../../state/usePlan';
import shared from '../../styles/shared.module.css';
import { SetSongPicker } from './SetSongPicker';
import styles from './SetsSidebar.module.css';
import { SetTrackList } from './SetTrackList';

const setMeta = (s: MixSet) => {
  const min = Math.round(totalSeconds(s.tracks) / 60);
  return [plural(s.tracks.length, 'track'), min > 0 && `${min} min`].filter(Boolean).join(' · ');
};

type SetsApi = ReturnType<typeof useMixSets>;

/**
 * Right-hand sidebar of small saved sets. Sets start collapsed; opening one lists its songs,
 * which can be reordered or removed. Sets are preview-only for now: nothing goes back into the main mix.
 */
export function SetsSidebar({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { plan } = usePlan();
  const api = useMixSets();
  const { sets, create } = api;
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [renaming, setRenaming] = useState<string | null>(null);
  /** The set just made with "New set": its song picker opens straight away. */
  const [fresh, setFresh] = useState<string | null>(null);

  function startSet(title: string, tracks: Track[], pickSongs: boolean) {
    const set = create(title, tracks);
    setExpanded((e) => new Set(e).add(set.id));
    setRenaming(set.id);
    setFresh(pickSongs ? set.id : null);
  }

  const fileInput = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<{ text: string; error?: boolean; n: number } | null>(null);

  // Notices fade out on their own after a few seconds.
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  const say = (text: string, error = false) => setNotice((n) => ({ text, error, n: (n?.n ?? 0) + 1 }));

  function exportSets() {
    downloadText(serializeSets(toSetsFile(sets)), setsFileName(), 'application/json');
  }

  async function importFile(file: File) {
    try {
      let text: string;
      try {
        text = await file.text();
      } catch {
        throw new ImportError('Couldn’t read that file.');
      }
      const incoming = parseSetsJson(text);
      const { added, skipped } = api.importSets(incoming);
      if (!incoming.length) say('That file has no sets in it.');
      else if (!added) say(`You already have ${skipped === 1 ? 'that set' : skipped === 2 ? 'both sets' : `all ${skipped} sets`}.`);
      else say(`Imported ${plural(added, 'set')}${skipped ? ` (${skipped} already here)` : ''}.`);
    } catch (err) {
      if (!(err instanceof ImportError)) console.error(err);
      say(err instanceof ImportError ? err.message : 'Couldn’t import that file.', true);
    }
  }

  const nextName = () => `Set ${sets.length + 1}`;
  const mixName = () => (plan.title.trim() && plan.title !== DEFAULT_TITLE ? plan.title.trim() : nextName());

  const toggleSet = (id: string) =>
    setExpanded((e) => {
      const next = new Set(e);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  if (!open) {
    return (
      <aside className={cx(styles.side, styles.rail)} aria-label="Sets">
        <button type="button" className={styles.railBtn} onClick={onToggle} aria-label="Show sets" title="Show sets">
          <Layers size={18} aria-hidden="true" />
          {sets.length > 0 && <span className={styles.railCount}>{sets.length}</span>}
        </button>
      </aside>
    );
  }

  return (
    <aside className={styles.side} aria-label="Sets">
      <header className={styles.head}>
        <span className={styles.headTitle}>
          <Layers size={15} aria-hidden="true" />
          Sets
          {sets.length > 0 && <span className={styles.count}>{sets.length}</span>}
        </span>
        <span className={styles.headActions}>
          <button type="button" className={styles.iconBtn} onClick={() => fileInput.current?.click()} aria-label="Import sets from a file" title="Import sets">
            <Upload size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={exportSets}
            disabled={!sets.length}
            aria-label="Export all sets to a file"
            title="Export sets"
          >
            <Download size={15} aria-hidden="true" />
          </button>
          <button type="button" className={styles.iconBtn} onClick={onToggle} aria-label="Hide sets" title="Hide sets">
            <PanelRightClose size={16} aria-hidden="true" />
          </button>
        </span>
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = ''; // so picking the same file again still fires
            if (file) void importFile(file);
          }}
        />
      </header>

      <div className={cx(styles.notice, notice?.error && styles.noticeError)} role="status">
        {notice && <span key={notice.n}>{notice.text}</span>}
      </div>

      <div className={styles.newRow}>
        <button type="button" className={styles.newSet} onClick={() => startSet(nextName(), [], true)}>
          <Plus size={15} aria-hidden="true" />
          New set
        </button>
        <button
          type="button"
          className={styles.save}
          onClick={() => startSet(mixName(), plan.tracks, false)}
          disabled={!plan.tracks.length}
          title="Save a copy of the current mix as a set"
        >
          <Copy size={14} aria-hidden="true" />
          Save mix as set
        </button>
      </div>

      {sets.length ? (
        <ul className={styles.sets}>
          {sets.map((s) => (
            <SetCard
              key={s.id}
              set={s}
              api={api}
              expanded={expanded.has(s.id)}
              renaming={renaming === s.id}
              fresh={fresh === s.id}
              onToggle={() => toggleSet(s.id)}
              onRenameStart={() => setRenaming(s.id)}
              onRenameEnd={() => setRenaming(null)}
            />
          ))}
        </ul>
      ) : (
        <p className={styles.empty}>
          <b>No sets yet</b>
          Start a new set and add a few songs, or save your current mix as one.
        </p>
      )}
    </aside>
  );
}

function SetCard({
  set,
  api,
  expanded,
  renaming,
  fresh,
  onToggle,
  onRenameStart,
  onRenameEnd,
}: {
  set: MixSet;
  api: SetsApi;
  expanded: boolean;
  renaming: boolean;
  fresh: boolean;
  onToggle: () => void;
  onRenameStart: () => void;
  onRenameEnd: () => void;
}) {
  const bodyId = useId();
  const cardRef = useRef<HTMLLIElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState(fresh);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [removed, setRemoved] = useState<{ track: Track; index: number } | null>(null);

  function finishRename(title: string) {
    if (title.trim()) api.rename(set.id, title.trim());
    onRenameEnd();
    // A brand-new set goes straight on to picking songs.
    if (adding) requestAnimationFrame(() => searchRef.current?.focus());
  }

  function removeTrack(track: Track, index: number) {
    api.removeTrack(set.id, track.id);
    setRemoved({ track, index });
    // Keep keyboard focus in the list: the next song's × , or the undo button when the list is now empty.
    requestAnimationFrame(() => {
      const card = cardRef.current;
      const btns = card?.querySelectorAll<HTMLElement>('[data-remove]');
      const next = btns?.[Math.min(index, btns.length - 1)] ?? card?.querySelector<HTMLElement>('[data-undo]');
      next?.focus({ preventScroll: true });
    });
  }

  function undoRemove() {
    if (!removed) return;
    api.addTrack(set.id, removed.track, removed.index);
    setRemoved(null);
  }

  return (
    <li ref={cardRef} className={cx(styles.card, expanded && styles.cardOpen)}>
      {renaming ? (
        <RenameField initial={set.title} onDone={finishRename} />
      ) : (
        <div className={styles.cardTop}>
          <button type="button" className={styles.cardHead} aria-expanded={expanded} aria-controls={bodyId} onClick={onToggle}>
            <ChevronRight size={16} className={styles.chev} aria-hidden="true" />
            <span className={styles.cardText}>
              <span className={styles.cardTitle} title={set.title}>
                {set.title}
              </span>
              <span className={styles.cardMeta}>{setMeta(set)}</span>
            </span>
          </button>
          <button type="button" className={cx(styles.iconBtn, styles.renameBtn)} onClick={onRenameStart} aria-label={`Rename ${set.title}`} title="Rename">
            <Pencil size={14} aria-hidden="true" />
          </button>
        </div>
      )}

      {expanded && (
        <div id={bodyId} className={styles.body}>
          {set.tracks.length > 0 ? (
            <SetTrackList
              setTitle={set.title}
              tracks={set.tracks}
              onMove={(from, to) => api.moveTrack(set.id, from, to)}
              onRemove={removeTrack}
            />
          ) : (
            !adding && <p className={styles.noTracks}>No songs yet. Add a few to build this set.</p>
          )}

          {removed && (
            <div className={styles.undo} role="status">
              <span className={styles.undoText}>Removed “{removed.track.title}”</span>
              <button type="button" data-undo className={styles.undoBtn} onClick={undoRemove}>
                Undo
              </button>
            </div>
          )}

          {adding ? (
            <>
              {fresh && set.tracks.length === 0 && <p className={styles.prompt}>Add some songs to this set to get started.</p>}
              <SetSongPicker
                setTracks={set.tracks}
                inputRef={searchRef}
                onAdd={(t) => {
                  api.addTrack(set.id, t);
                  setRemoved(null);
                }}
                onDone={() => setAdding(false)}
              />
            </>
          ) : null}

          <div className={styles.actions}>
            {!adding && (
              <button
                type="button"
                className={styles.addSongs}
                onClick={() => {
                  setAdding(true);
                  requestAnimationFrame(() => searchRef.current?.focus());
                }}
                aria-label={`Add songs to ${set.title}`}
              >
                <ListPlus size={14} aria-hidden="true" />
                Add songs
              </button>
            )}
            {confirmDelete ? (
              <button type="button" className={styles.confirm} onClick={() => api.remove(set.id)} onBlur={() => setConfirmDelete(false)} autoFocus>
                Delete set?
              </button>
            ) : (
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => setConfirmDelete(true)}
                aria-label={`Delete ${set.title}`}
                title="Delete set"
              >
                <Trash2 size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

function RenameField({ initial, onDone }: { initial: string; onDone: (title: string) => void }) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const finish = (title: string) => {
    if (done.current) return;
    done.current = true;
    onDone(title);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') finish(value);
    if (e.key === 'Escape') {
      e.stopPropagation();
      finish(initial);
    }
  };

  return (
    <input
      ref={ref}
      className={cx(shared.field, styles.renameField)}
      aria-label="Set name"
      maxLength={80}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={onKeyDown}
      onBlur={() => finish(value)}
    />
  );
}
