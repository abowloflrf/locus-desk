<script lang="ts">
  import { getLocale } from '$lib/locale';

  import Archive from '@lucide/svelte/icons/archive';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Maximize from '@lucide/svelte/icons/maximize';
  import Pin from '@lucide/svelte/icons/pin';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import SquarePen from '@lucide/svelte/icons/square-pen';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { tick, untrack } from 'svelte';

  import type { Note } from '../api/types';
  import { getMemoDrafts } from '../memo-drafts';
  import { isPlainLinkClick, pathForMemo, pathForMemoEditor, type OpenMemo } from '../routes';
  import { formatNoteTimestamp } from '../utils/date';
  import MemoEditor from './MemoEditor.svelte';
  import MarkdownContent from './MarkdownContent.svelte';
  import { Badge } from './ui/badge';
  import { Button } from './ui/button';
  import * as Dialog from './ui/dialog';
  import * as DropdownMenu from './ui/dropdown-menu';

  const { language, t } = getLocale();

  let {
    note,
    timeZone,
    mode = 'active',
    busy,
    startEditing = false,
    onSave,
    onPin,
    onArchive,
    onRestore,
    onDelete,
    onOpenMemo,
    onTag,
  }: {
    note: Note;
    timeZone: string;
    mode?: 'active' | 'archive';
    busy: boolean;
    startEditing?: boolean;
    onSave: (note: Note, content: string) => Promise<void>;
    onPin?: (note: Note) => Promise<void>;
    onArchive?: (note: Note) => Promise<void>;
    onRestore?: (note: Note) => Promise<void>;
    onDelete: (note: Note) => void;
    onOpenMemo?: OpenMemo;
    onTag?: (tag: string) => void;
  } = $props();

  let tagsExpanded = $state(false);
  const visibleTags = $derived(tagsExpanded ? note.tags : note.tags.slice(0, 3));
  const previewHeight = 240;
  let readerOpen = $state(false);
  let readerContent = $state<HTMLDivElement | null>(null);
  let readerButton = $state<HTMLButtonElement | null>(null);
  let overflowing = $state(false);

  function measurePreview(node: HTMLElement) {
    const measure = () => {
      overflowing = node.scrollHeight > previewHeight + 1;
    };
    const frame = requestAnimationFrame(measure);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(node);
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }

  function openReaderOnPreviewFocus(event: FocusEvent & { currentTarget: HTMLDivElement }) {
    const target = event.target;
    if (!overflowing || !(target instanceof HTMLElement) || target instanceof HTMLTextAreaElement) {
      return;
    }
    if (target.matches('button[command="--copy"]')) {
      if (
        target.getBoundingClientRect().bottom <= event.currentTarget.getBoundingClientRect().bottom
      ) {
        return;
      }
    }
    readerOpen = true;
  }

  let editing = $state(untrack(() => startEditing));
  let noteElement = $state<HTMLElement | null>(null);
  let editMinHeight = $state(0);
  let actionsOpen = $state(false);
  let moreButton = $state<HTMLButtonElement | null>(null);
  const drafts = getMemoDrafts();
  const savedDraft = $derived(drafts?.read(note.uid) ?? null);

  function beginEdit(): void {
    actionsOpen = false;
    // Keep the loading editor from shrinking the scroll range at the end of the list.
    editMinHeight = noteElement?.getBoundingClientRect().height ?? 0;
    editing = true;
  }

  async function closeEditor(): Promise<void> {
    editing = false;
    await tick();
    moreButton?.focus({ preventScroll: true });
  }

  async function handlePin(): Promise<void> {
    await onPin?.(note);
  }

  async function handleArchive(): Promise<void> {
    await onArchive?.(note);
  }

  async function handleRestore(): Promise<void> {
    await onRestore?.(note);
  }

  function handleDelete(): void {
    onDelete(note);
  }
</script>

<article
  bind:this={noteElement}
  class={['note-item list-action-row', { editing, 'note-pinned': note.pinned }]}
  data-actions-open={actionsOpen}
  data-focus-uid={note.uid}
  style:min-height={editing ? `${editMinHeight}px` : undefined}
  tabindex="-1"
>
  <header class="note-header">
    <div class="note-meta">
      {#if note.pinned}<Pin size={13} aria-label={$t('Pinned')} />{/if}
      <time datetime={note.createdAt}
        >{formatNoteTimestamp(note.createdAt, timeZone, $language)}</time
      >
    </div>
    {#if !editing}
      <div aria-label={$t('Memo actions')} class="note-actions list-action-group">
        {#if mode === 'active'}
          <Button
            aria-label={note.pinned ? $t('Unpin') : $t('Pin')}
            class={note.pinned ? 'hidden text-primary md:inline-flex' : 'hidden md:inline-flex'}
            disabled={busy}
            onclick={() => void handlePin()}
            size="icon-sm"
            title={note.pinned ? $t('Unpin') : $t('Pin')}
            variant="ghost"
          >
            <Pin aria-hidden="true" />
          </Button>
        {/if}
        <Button
          aria-label={$t('Edit')}
          class="hidden md:inline-flex"
          disabled={busy}
          onclick={() => void beginEdit()}
          size="icon-sm"
          title={$t('Edit')}
          variant="ghost"
        >
          <Pencil aria-hidden="true" />
        </Button>
        <DropdownMenu.Root onOpenChange={(open) => (actionsOpen = open)} open={actionsOpen}>
          <DropdownMenu.Trigger disabled={busy}>
            {#snippet child({ props })}
              <Button
                {...props}
                aria-label={$t('More memo actions')}
                bind:ref={moreButton}
                size="icon-sm"
                variant="ghost"
              >
                <Ellipsis />
              </Button>
            {/snippet}
          </DropdownMenu.Trigger>
          {#if actionsOpen}
            <DropdownMenu.Content align="end" class="w-40" forceMount>
              <DropdownMenu.Group>
                <DropdownMenu.Item
                  onclick={(event) => {
                    if (!onOpenMemo || !isPlainLinkClick(event)) return;
                    event.preventDefault();
                    onOpenMemo(note.uid);
                  }}
                >
                  {#snippet child({ props })}
                    <a {...props} href={pathForMemo(note.uid)}>
                      <Maximize aria-hidden="true" />
                      {$t('Focus view')}
                    </a>
                  {/snippet}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  disabled={busy}
                  onclick={(event) => {
                    if (busy || !onOpenMemo || !isPlainLinkClick(event)) return;
                    event.preventDefault();
                    onOpenMemo(note.uid, 'edit');
                  }}
                >
                  {#snippet child({ props })}
                    <a {...props} href={busy ? undefined : pathForMemoEditor(note.uid)}>
                      <SquarePen aria-hidden="true" />
                      {$t('Focus edit')}
                    </a>
                  {/snippet}
                </DropdownMenu.Item>
                {#if mode === 'active'}
                  <DropdownMenu.Item
                    aria-label={note.pinned ? $t('Unpin memo') : $t('Pin memo')}
                    disabled={busy}
                    onclick={() => void handlePin()}
                  >
                    <Pin />
                    {note.pinned ? $t('Unpin') : $t('Pin')}
                  </DropdownMenu.Item>
                {/if}
                <DropdownMenu.Item
                  aria-label={$t('Edit memo')}
                  disabled={busy}
                  onclick={() => void beginEdit()}
                >
                  <Pencil />
                  {$t('Edit')}
                </DropdownMenu.Item>
                {#if mode === 'active'}
                  <DropdownMenu.Item
                    aria-label={$t('Archive memo')}
                    disabled={busy}
                    onclick={() => void handleArchive()}
                  >
                    <Archive />
                    {$t('Archive')}
                  </DropdownMenu.Item>
                {:else}
                  <DropdownMenu.Item
                    aria-label={$t('Restore memo')}
                    disabled={busy}
                    onclick={() => void handleRestore()}
                  >
                    <RotateCcw />
                    {$t('Restore')}
                  </DropdownMenu.Item>
                {/if}
              </DropdownMenu.Group>
              <DropdownMenu.Separator />
              <DropdownMenu.Item
                aria-label={$t('Delete memo')}
                disabled={busy}
                onclick={handleDelete}
                variant="destructive"
              >
                <Trash2 />
                {$t('Delete')}
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          {/if}
        </DropdownMenu.Root>
      </div>
    {/if}
  </header>
  <div class="note-body">
    {#if editing}
      <MemoEditor
        {note}
        {busy}
        onExit={closeEditor}
        onSave={(content) => onSave(note, content)}
        onSaved={closeEditor}
        onFocusEdit={onOpenMemo ? () => onOpenMemo?.(note.uid, 'expand') : undefined}
      />
    {:else}
      <div
        class={['note-preview', { collapsed: overflowing }]}
        id={`memo-content-${note.uid}`}
        style:--preview-height={`${previewHeight}px`}
        onfocusin={openReaderOnPreviewFocus}
      >
        <div {@attach measurePreview}>
          <MarkdownContent content={note.content} />
        </div>
      </div>
    {/if}
  </div>
  {#if !editing && (overflowing || note.tags.length > 0 || savedDraft !== null)}
    <footer class={['note-footer', { 'has-divider': !overflowing }]}>
      {#if note.tags.length > 0}
        <div aria-label={$t('Tags')} class="note-tags">
          {#each visibleTags as tag}
            <Button
              aria-label={$t('Filter by tag {tag}', { tag })}
              class="tag-chip px-0"
              disabled={!onTag}
              onclick={() => onTag?.(tag)}
              size="xs"
              variant="ghost"
            >
              <Badge variant="tag">#{tag}</Badge>
            </Button>
          {/each}
          {#if note.tags.length > 3}
            <Button
              aria-expanded={tagsExpanded}
              aria-label={tagsExpanded
                ? $t('Show fewer tags')
                : $t('Show all tags ({count})', { count: note.tags.length })}
              onclick={() => (tagsExpanded = !tagsExpanded)}
              size="xs"
              variant="ghost"
            >
              {tagsExpanded ? $t('Show fewer tags') : `+${note.tags.length - 3}`}
            </Button>
          {/if}
        </div>
      {/if}
      {#if savedDraft !== null}
        <Button
          class="note-draft-action"
          disabled={busy}
          onclick={beginEdit}
          size="xs"
          variant="secondary"
        >
          {$t('Resume draft')}
        </Button>
      {/if}
      {#if overflowing}
        <Button
          class="memo-expand"
          bind:ref={readerButton}
          variant="link"
          aria-haspopup="dialog"
          onclick={() => (readerOpen = true)}
        >
          {$t('Read full memo')}
          <ChevronRight data-icon="inline-end" aria-hidden="true" />
        </Button>
      {/if}
    </footer>
  {/if}
</article>

<Dialog.Root bind:open={readerOpen}>
  <Dialog.Content
    class="memo-dialog flex max-h-[calc(100dvh-2rem)] flex-col gap-4 overflow-hidden sm:max-w-[min(56rem,calc(100%-2rem))]"
    onOpenAutoFocus={(event) => {
      event.preventDefault();
      readerContent?.focus();
    }}
    onCloseAutoFocus={(event) => {
      event.preventDefault();
      readerButton?.focus();
    }}
  >
    <Dialog.Header class="shrink-0 pr-8 text-left">
      <Dialog.Title class="sr-only">{$t('Memo')}</Dialog.Title>
      <div class="flex items-center justify-between gap-2">
        <Dialog.Description
          >{formatNoteTimestamp(note.createdAt, timeZone, $language)}</Dialog.Description
        >
        <div class="flex items-center gap-1">
          {#if onOpenMemo}
            <Button
              href={pathForMemo(note.uid)}
              onclick={(event) => {
                if (!isPlainLinkClick(event)) return;
                event.preventDefault();
                readerOpen = false;
                onOpenMemo(note.uid);
              }}
              size="sm"
              variant="ghost"
            >
              <Maximize data-icon="inline-start" aria-hidden="true" />
              {$t('Focus view')}
            </Button>
          {/if}
          <Button
            disabled={busy}
            onclick={() => {
              readerOpen = false;
              beginEdit();
            }}
            size="sm"
            variant="ghost"
          >
            <Pencil data-icon="inline-start" aria-hidden="true" />
            {$t('Edit')}
          </Button>
        </div>
      </div>
    </Dialog.Header>
    <div
      class="memo-reader min-h-0 overflow-y-auto overscroll-contain pr-2"
      bind:this={readerContent}
      tabindex="-1"
      role="region"
      aria-label={$t('Full memo content')}
    >
      <MarkdownContent content={note.content} />
    </div>
  </Dialog.Content>
</Dialog.Root>

<style>
  .note-item {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px 18px 16px;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: var(--radius-xl);
    box-shadow: var(--card-shadow);
    scroll-margin-block: 16px;
    transition:
      border-color 150ms ease,
      box-shadow 150ms ease,
      background-color 150ms ease;
  }

  .note-item:has(> .note-footer) {
    padding-bottom: 12px;
  }

  .note-item:hover {
    border-color: color-mix(in oklab, var(--border) 55%, var(--foreground) 16%);
    box-shadow: var(--card-shadow-hover);
  }

  .note-item:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }

  .note-item.note-pinned {
    background: color-mix(in oklab, var(--primary) 2.5%, var(--card));
    border-color: color-mix(in oklab, var(--primary) 26%, var(--border));
  }

  .note-item.note-pinned:hover {
    border-color: color-mix(in oklab, var(--primary) 42%, var(--border));
  }

  .note-item.editing,
  .note-item.editing:hover {
    background: var(--card);
    border-color: var(--ring);
    box-shadow:
      0 0 0 3px color-mix(in oklab, var(--ring) 14%, transparent),
      var(--card-shadow);
  }

  .note-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 28px;
  }

  .note-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    color: var(--muted-foreground);
    font: 12px/1 var(--font-mono);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .note-meta :global(svg) {
    flex-shrink: 0;
    color: var(--primary);
  }

  .note-actions {
    display: flex;
    align-items: center;
    gap: 2px;
    margin-right: -6px;
    flex-shrink: 0;
    color: var(--muted-foreground);
  }

  .note-body {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .note-preview :global(.prose-content) {
    font-size: 15px;
    line-height: 1.65;
  }

  .note-preview.collapsed {
    max-height: var(--preview-height);
    overflow: clip;
    mask-image: linear-gradient(to bottom, black calc(100% - 28px), transparent);
  }

  .note-footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: 4px;
  }

  .note-footer.has-divider {
    padding-top: 10px;
    margin-top: 6px;
    border-top: 1px solid color-mix(in oklab, var(--border) 60%, transparent);
  }

  .note-footer:not(:has(.note-tags, .note-draft-action)) {
    justify-content: center;
  }

  .note-footer:has(.note-tags, .note-draft-action) :global(.memo-expand) {
    margin-inline-start: auto;
  }

  .note-tags {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }

  .note-tags :global(.tag-chip) {
    max-width: 100%;
  }

  .note-tags :global([data-slot='badge']) {
    overflow: hidden;
    text-overflow: ellipsis;
    display: block;
  }

  @container (width < 480px) {
    .note-item {
      padding: 8px 16px 14px;
      border-color: color-mix(in oklab, var(--border) 78%, transparent);
    }

    .note-item:has(> .note-footer) {
      padding-bottom: 8px;
    }

    .note-preview :global(.prose-content) {
      --prose-block-gap: 0.5em;
      font-size: 14px;
      line-height: 1.6;
    }

    .note-footer:not(.has-divider) {
      margin-top: 0;
    }
  }

  @media (max-width: 767px) {
    .note-actions {
      margin-block: -6px;
      margin-right: -10px;
    }

    .note-footer :global(.memo-expand) {
      min-height: 44px;
    }

    .note-footer:not(:has(.note-tags, .note-draft-action)) :global(.memo-expand) {
      width: 100%;
    }

    .note-actions :global(button) {
      min-height: 40px;
      min-width: 40px;
    }

    .note-preview :global(pre) {
      padding: 12px;
      font-size: 12px;
    }

    .note-tags :global(button) {
      min-height: 32px;
    }
  }
</style>
