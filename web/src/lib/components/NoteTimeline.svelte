<script lang="ts">
  import { getLocale } from '$lib/locale';

  import Pin from '@lucide/svelte/icons/pin';
  import type { Note } from '../api/types';
  import type { OpenMemo } from '../routes';
  import { groupNotesByMonth, sortNotesByCreatedAt } from '../utils/date';
  import NoteItem from './NoteItem.svelte';

  const { language, t } = getLocale();

  let {
    notes,
    timeZone,
    mode = 'active',
    busyUids,
    onSave,
    onPin,
    onArchive,
    onRestore,
    onDelete,
    onOpenMemo,
    resumeEditUid,
    onTag,
  }: {
    notes: Note[];
    timeZone: string;
    mode?: 'active' | 'archive';
    busyUids: Set<string>;
    onSave: (note: Note, content: string) => Promise<void>;
    onPin?: (note: Note) => Promise<void>;
    onArchive?: (note: Note) => Promise<void>;
    onRestore?: (note: Note) => Promise<void>;
    onDelete: (note: Note) => void;
    onOpenMemo?: OpenMemo;
    resumeEditUid?: string;
    onTag?: (tag: string) => void;
  } = $props();

  let pinnedNotes = $derived(sortNotesByCreatedAt(notes.filter((note) => note.pinned)));
  let groups = $derived(
    groupNotesByMonth(
      notes.filter((note) => !note.pinned),
      timeZone,
      $language,
    ),
  );
</script>

<div class="note-timeline">
  {#if pinnedNotes.length > 0}
    <section class="note-day pinned-notes" aria-labelledby={`pinned-${mode}`}>
      <h2 class="pinned-heading" id={`pinned-${mode}`}>
        <Pin size={14} aria-hidden="true" />{$t('Pinned')}
      </h2>
      <div class="note-day-list">
        {#each pinnedNotes as note (note.uid)}
          <NoteItem
            busy={busyUids.has(note.uid)}
            {mode}
            {note}
            {onArchive}
            {onDelete}
            {onOpenMemo}
            {onPin}
            {onRestore}
            {onSave}
            {onTag}
            startEditing={note.uid === resumeEditUid}
            {timeZone}
          />
        {/each}
      </div>
    </section>
  {/if}

  {#each groups as group (group.key)}
    <section class="note-day" aria-labelledby={`day-${mode}-${group.key}`}>
      <h2 id={`day-${mode}-${group.key}`}>{group.label}</h2>
      <div class="note-day-list">
        {#each group.items as note (note.uid)}
          <NoteItem
            busy={busyUids.has(note.uid)}
            {mode}
            {note}
            {onArchive}
            {onDelete}
            {onOpenMemo}
            {onPin}
            {onRestore}
            {onSave}
            {onTag}
            startEditing={note.uid === resumeEditUid}
            {timeZone}
          />
        {/each}
      </div>
    </section>
  {/each}
</div>

<style>
  .note-timeline {
    display: flex;
    flex-direction: column;
    gap: 22px;
    padding-top: 8px;
  }

  .note-day > h2 {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 4px 2px 10px;
    margin: 0;
    color: var(--muted-foreground);
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.02em;
  }

  .note-day > h2::after {
    content: '';
    flex: 1;
    height: 1px;
    background: color-mix(in oklab, var(--border) 55%, transparent);
  }

  .note-day > .pinned-heading {
    gap: 6px;
    color: var(--primary);
  }

  .note-day > .pinned-heading::after {
    background: color-mix(in oklab, var(--primary) 24%, var(--border));
  }

  .note-day-list {
    container-type: inline-size;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  @media (max-width: 767px) {
    .note-timeline {
      gap: 18px;
      padding-top: 4px;
    }

    .note-day-list {
      gap: 10px;
    }
  }
</style>
