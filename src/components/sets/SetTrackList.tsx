import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type Announcements,
  type Modifier,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { X } from 'lucide-react';
import type { KeyboardEventHandler } from 'react';
import { cx } from '../../lib/cx';
import type { Track } from '../../lib/types';
import shared from '../../styles/shared.module.css';
import { Art } from '../mix/Art';
import { KeyTag } from '../mix/KeyTag';
import styles from './SetsSidebar.module.css';

const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });

/** A set's songs: drag (or Space + arrow keys on the number) to reorder, × to remove. */
export function SetTrackList({
  setTitle,
  tracks,
  onMove,
  onRemove,
}: {
  setTitle: string;
  tracks: Track[];
  onMove: (from: number, to: number) => void;
  onRemove: (track: Track, index: number) => void;
}) {
  const ids = tracks.map((t) => t.id);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const title = (id: UniqueIdentifier) => `“${tracks.find((t) => t.id === id)?.title ?? 'song'}”`;
  const pos = (id: UniqueIdentifier) => `position ${ids.indexOf(String(id)) + 1} of ${ids.length}`;
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${title(active.id)}, ${pos(active.id)}.`,
    onDragOver: ({ active, over }) => (over ? `${title(active.id)} will move to ${pos(over.id)}.` : ''),
    onDragEnd: ({ active, over }) => (over ? `${title(active.id)} dropped at ${pos(over.id)}.` : `${title(active.id)} dropped.`),
    onDragCancel: ({ active }) => `Reordering cancelled. ${title(active.id)} stays at ${pos(active.id)}.`,
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[verticalOnly]}
      accessibility={{ announcements }}
      onDragEnd={({ active, over }) => {
        if (!over) return;
        const a = ids.indexOf(String(active.id));
        const b = ids.indexOf(String(over.id));
        if (a !== b) onMove(a, b);
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ol className={styles.rows} aria-label={`Songs in ${setTitle}`}>
          {tracks.map((t, i) => (
            <SetTrackRow
              key={t.id}
              track={t}
              index={i}
              total={tracks.length}
              setTitle={setTitle}
              onRemove={() => onRemove(t, i)}
            />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}

function SetTrackRow({
  track: t,
  index,
  total,
  setTitle,
  onRemove,
}: {
  track: Track;
  index: number;
  total: number;
  setTitle: string;
  onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: t.id });
  // Mouse and touch drag from anywhere on the row; the keyboard drags from the number.
  const { onKeyDown, ...pointerListeners } = listeners ?? {};

  return (
    <li
      ref={setNodeRef}
      className={cx(styles.row, isDragging && styles.rowDragging)}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      {...pointerListeners}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        className={styles.grip}
        {...attributes}
        onKeyDown={onKeyDown as KeyboardEventHandler | undefined}
        title="Drag to reorder"
        aria-label={`Reorder “${t.title}” in ${setTitle}, position ${index + 1} of ${total}`}
      >
        <span className={styles.n}>{index + 1}</span>
        <span className={styles.gripDots} aria-hidden="true">
          ⋮⋮
        </span>
      </button>
      <Art track={t} size={32} radius={6} />
      <span className={shared.info}>
        <span className={shared.title} title={t.title}>
          {t.title}
        </span>
        <span className={shared.artist} title={t.artists}>
          {t.artists}
        </span>
      </span>
      <span className={styles.bpm}>{t.bpm ?? '–'}</span>
      <KeyTag value={t.key} />
      <span className={styles.rowActions}>
        <button
          type="button"
          data-remove
          className={cx(styles.rowBtn, styles.remove)}
          aria-label={`Remove “${t.title}” from this set`}
          title="Remove from set"
          onClick={onRemove}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </span>
    </li>
  );
}
