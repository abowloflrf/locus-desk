<script lang="ts">
  import { getLocale } from '$lib/locale';

  import { onMount, untrack, type Snippet } from 'svelte';

  import { createNote, listTags, updateNote } from '../api/notes';
  import type { Note, SessionInfo, UpdateNoteRequest } from '../api/types';
  import type { MemoListView } from '../memo-view';
  import { createMemoList } from '../memo-list.svelte';
  import type { OpenMemo } from '../routes';
  import ConfirmDialog from '../components/ConfirmDialog.svelte';
  import NoteComposer from '../components/NoteComposer.svelte';
  import NoteTimeline from '../components/NoteTimeline.svelte';
  import ListContinuation from '../components/ListContinuation.svelte';
  import StatusMessage from '../components/StatusMessage.svelte';
  import { Button } from '../components/ui/button';
  import * as Empty from '../components/ui/empty';
  import { Spinner } from '../components/ui/spinner';
  import * as ToggleGroup from '../components/ui/toggle-group';
  const { t } = getLocale();

  let {
    session,
    listView,
    onOpenMemo,
    focusComposerOnOpen = false,
    headerActions,
  }: {
    session: SessionInfo;
    listView?: MemoListView;
    onOpenMemo?: OpenMemo;
    focusComposerOnOpen?: boolean;
    headerActions?: Snippet;
  } = $props();

  const VISIBLE_TAG_LIMIT = 6;

  let tags = $state<string[]>([]);
  let tagsExpanded = $state(false);

  let selectedTag = $state(untrack(() => listView?.tag ?? ''));
  const mobileQuery = window.matchMedia?.('(max-width: 767px)');
  let mobile = $state(mobileQuery?.matches ?? false);
  const hasHiddenTags = $derived(!mobile && tags.length > VISIBLE_TAG_LIMIT);
  const visibleTags = $derived.by(() => {
    if (tagsExpanded || !hasHiddenTags) return tags;
    const head = tags.slice(0, VISIBLE_TAG_LIMIT);
    return selectedTag && !head.includes(selectedTag) ? [...head, selectedTag] : head;
  });
  const {
    list,
    loadPage,
    resetPagination,
    invalidateListRequest,
    handleSave,
    toggleArchive,
    confirmDelete,
    requestDelete,
    cancelDelete,
    focusAfterDelete,
    markBusy,
    matchesCurrentFilter,
    sorted,
  } = createMemoList({
    session: () => session,
    view: () => listView,
    archived: false,
    filter: () => selectedTag,
    refreshTags,
  });
  let tagController: AbortController | null = null;
  let tagRequestId = 0;
  onMount(() => {
    const updateMobile = (event: MediaQueryListEvent) => (mobile = event.matches);
    mobileQuery?.addEventListener('change', updateMobile);
    return () => {
      mobileQuery?.removeEventListener('change', updateMobile);
      tagController?.abort();
    };
  });
  async function refreshTags(): Promise<void> {
    const id = ++tagRequestId;
    tagController?.abort();
    tagController = new AbortController();
    try {
      const response = await listTags(tagController.signal);
      if (id === tagRequestId) tags = response.items;
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      // Notes remain usable if tag metadata is temporarily unavailable.
    }
  }

  function trackTagScroll(bar: HTMLElement, tag: string) {
    if (!mobile) return;
    const group = bar.querySelector<HTMLElement>('.tag-filter')!;
    const updateFade = () => {
      bar.classList.toggle('has-more', bar.scrollWidth - bar.clientWidth - bar.scrollLeft > 1);
    };
    const reveal = () => {
      const active = Array.from(group.querySelectorAll('button')).find(
        (button) => (button.dataset.tag ?? '') === tag,
      );
      if (active) {
        const bounds = bar.getBoundingClientRect();
        const item = active.getBoundingClientRect();
        if (item.left < bounds.left) bar.scrollLeft += item.left - bounds.left;
        else if (item.right > bounds.right - 24) bar.scrollLeft += item.right - bounds.right + 24;
      }
      updateFade();
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(bar);
    observer.observe(group);
    bar.addEventListener('scroll', updateFade);
    reveal();
    return () => {
      observer.disconnect();
      bar.removeEventListener('scroll', updateFade);
      bar.classList.remove('has-more');
    };
  }

  function selectTag(tag: string): void {
    selectedTag = selectedTag === tag ? '' : tag;
    handleTagFilterChange();
  }

  function handleTagFilterChange(): void {
    if (listView) listView.tag = selectedTag;
    resetPagination();
    void loadPage('reset');
  }

  async function handleCreate(content: string): Promise<Note> {
    invalidateListRequest();
    list.operationError = null;
    try {
      const note = await createNote({ content });
      if (matchesCurrentFilter(note)) {
        list.notes = sorted([note, ...list.notes]);
        list.total += 1;
      }
      void refreshTags();
      void loadPage('refresh');
      return note;
    } catch (cause) {
      void loadPage('refresh');
      throw cause;
    }
  }

  async function handlePin(note: Note): Promise<void> {
    await optimisticUpdate(note, { pinned: !note.pinned });
  }

  async function optimisticUpdate(note: Note, payload: UpdateNoteRequest): Promise<void> {
    invalidateListRequest();
    const optimistic = { ...note, ...payload } as Note;
    list.notes = sorted(list.notes.map((item) => (item.uid === note.uid ? optimistic : item)));
    markBusy(note.uid, true);
    list.operationError = null;

    try {
      const updated = await updateNote(note.uid, payload);
      list.notes = sorted(list.notes.map((item) => (item.uid === note.uid ? updated : item)));
      void loadPage('refresh');
    } catch (cause) {
      list.notes = sorted(list.notes.map((item) => (item.uid === note.uid ? note : item)));
      list.operationError = $t.error(cause, 'Unable to update the memo.');
      void loadPage('refresh');
    } finally {
      markBusy(note.uid, false);
    }
  }
</script>

<div bind:this={list.pageElement} class="page notes-page">
  <header class="page-header max-md:sr-only">
    <h1
      >{$t('Memos')}{#if !list.loading && !list.loadError}<span class="page-count"
          >{list.total}</span
        >{/if}</h1
    >
    {#if headerActions}
      <div class="page-header-actions">
        {@render headerActions()}
      </div>
    {/if}
  </header>

  <NoteComposer
    focusOnOpen={focusComposerOnOpen}
    onCreate={handleCreate}
    onFocusEdit={onOpenMemo ? () => onOpenMemo?.(undefined, 'edit') : undefined}
  />

  {#if tags.length > 0}
    <div class="tag-toolbar" {@attach (bar) => trackTagScroll(bar, selectedTag)}>
      <ToggleGroup.Root
        aria-label={$t('Filter by tag')}
        bind:value={selectedTag}
        class="tag-filter min-w-0"
        onValueChange={handleTagFilterChange}
        size="xs"
        spacing={1}
        type="single"
      >
        <ToggleGroup.Item value="">{$t('All')}</ToggleGroup.Item>
        {#each visibleTags as tag (tag)}
          <ToggleGroup.Item class="min-w-0" data-tag={tag} value={tag} title={`#${tag}`}>
            <span class="truncate font-mono"><span class="mr-0.5">#</span>{tag}</span>
          </ToggleGroup.Item>
        {/each}
      </ToggleGroup.Root>
      {#if hasHiddenTags}
        <Button
          aria-expanded={tagsExpanded}
          aria-label={tagsExpanded
            ? $t('Show fewer tags')
            : $t('Show all tags ({count})', { count: tags.length })}
          class="tag-expand-toggle"
          onclick={() => (tagsExpanded = !tagsExpanded)}
          size="xs"
          variant="ghost"
        >
          {tagsExpanded ? $t('Show fewer tags') : `+${tags.length - visibleTags.length}`}
        </Button>
      {/if}
    </div>
  {/if}

  {#if list.operationError}<StatusMessage tone="error">{list.operationError}</StatusMessage>{/if}
  <div aria-atomic="true" aria-live="polite" class="sr-only" data-action-status role="status">
    {list.actionStatus ?? ''}
  </div>
  {#if list.loading && list.notes.length > 0}<span aria-live="polite" class="sr-only"
      >{$t('Updating memos…')}</span
    >{/if}

  {#if list.loading && list.notes.length === 0}
    <div aria-live="polite" class="loading-state flex items-center justify-center gap-2">
      <Spinner />
      {$t('Loading memos…')}
    </div>
  {:else if list.loadError}
    <Empty.Root>
      <Empty.Header>
        <Empty.Title>{$t('Memos are unavailable')}</Empty.Title>
        <Empty.Description>{list.loadError}</Empty.Description>
      </Empty.Header>
      <Empty.Content>
        <Button onclick={() => void loadPage('reset')} variant="secondary">{$t('Try again')}</Button
        >
      </Empty.Content>
    </Empty.Root>
  {:else if list.notes.length === 0}
    <Empty.Root>
      <Empty.Header>
        <Empty.Title
          >{selectedTag ? $t('No memos found') : $t('Your timeline is clear')}</Empty.Title
        >
        <Empty.Description
          >{selectedTag
            ? $t('Try another tag.')
            : $t('Write the first thought you want to keep.')}</Empty.Description
        >
      </Empty.Header>
    </Empty.Root>
  {:else}
    <NoteTimeline
      busyUids={list.busyUids}
      notes={list.notes}
      onArchive={toggleArchive}
      onDelete={requestDelete}
      {onOpenMemo}
      onPin={handlePin}
      onSave={handleSave}
      onTag={selectTag}
      resumeEditUid={list.resumeEditUid}
      timeZone={session.workspace.timezone}
    />
  {/if}
  <ListContinuation
    error={list.continuationError}
    hasMore={list.page > 0 && !list.loadError && list.notes.length < list.total}
    loading={list.loading}
    loadingMore={list.loadingMore}
    label={$t('Load older memos')}
    onLoad={loadPage}
  />
</div>

<ConfirmDialog
  busy={list.deleteBusy}
  confirmLabel={$t('Delete memo')}
  error={list.deleteError}
  message={$t('This memo will be permanently deleted. This action cannot be undone.')}
  onCancel={cancelDelete}
  onConfirm={confirmDelete}
  onFallbackFocus={focusAfterDelete}
  open={Boolean(list.pendingDelete)}
  title={$t('Delete this memo?')}
/>

<style>
  .notes-page {
    max-width: 860px;
  }

  .tag-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    margin-bottom: 6px;
    min-width: 0;
  }

  .tag-toolbar :global(.tag-filter) {
    width: auto;
    max-width: 100%;
    flex-wrap: wrap;
  }

  .tag-toolbar :global(.tag-expand-toggle) {
    color: var(--muted-foreground);
    flex-shrink: 0;
  }

  .tag-toolbar :global([data-slot='toggle-group-item']) {
    font-family: var(--font-mono);
    flex-shrink: 0;
    max-width: min(160px, 100%);
    border: 1px solid transparent;
  }

  .tag-toolbar :global([data-slot='toggle-group-item'][data-state='on']) {
    background: var(--card);
    color: var(--primary);
    border-color: var(--border);
    box-shadow: var(--card-shadow);
  }

  @media (max-width: 767px) {
    .tag-toolbar {
      margin-bottom: 8px;
      flex-wrap: nowrap;
      overflow-x: auto;
      overscroll-behavior-x: contain;
      scrollbar-width: none;
    }

    .tag-toolbar::-webkit-scrollbar {
      display: none;
    }

    .tag-toolbar:global(.has-more) {
      mask-image: linear-gradient(to right, black calc(100% - 24px), transparent);
    }

    .tag-toolbar :global(.tag-filter) {
      flex: none;
      max-width: none;
      flex-wrap: nowrap;
    }

    .tag-toolbar :global([data-slot='toggle-group-item']) {
      position: relative;
      min-width: 46px;
      height: 28px;
      margin-block: 4px;
      padding-inline: 10px;
      border-radius: 999px;
      font-size: 12px;
    }

    .tag-toolbar :global([data-slot='toggle-group-item'])::before {
      content: '';
      position: absolute;
      inset: -5px -1px;
    }

    .tag-toolbar :global([data-slot='toggle-group-item'][data-state='on']) {
      background: var(--accent);
      border-color: transparent;
      box-shadow: none;
    }
  }
</style>
