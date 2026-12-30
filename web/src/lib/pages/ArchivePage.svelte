<script lang="ts">
  import { getLocale } from '$lib/locale';

  import SearchField from '../components/SearchField.svelte';
  import { onMount, untrack } from 'svelte';

  import type { SessionInfo } from '../api/types';
  import type { MemoListView } from '../memo-view';
  import { createMemoList } from '../memo-list.svelte';
  import type { OpenMemo } from '../routes';
  import ConfirmDialog from '../components/ConfirmDialog.svelte';
  import NoteTimeline from '../components/NoteTimeline.svelte';
  import ListContinuation from '../components/ListContinuation.svelte';
  import StatusMessage from '../components/StatusMessage.svelte';
  import { Button } from '../components/ui/button';
  import * as Empty from '../components/ui/empty';
  import { Spinner } from '../components/ui/spinner';
  const { t } = getLocale();

  let {
    session,
    listView,
    onOpenMemo,
  }: {
    session: SessionInfo;
    listView?: MemoListView;
    onOpenMemo?: OpenMemo;
  } = $props();

  let query = $state(untrack(() => listView?.query ?? ''));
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
  } = createMemoList({
    session: () => session,
    view: () => listView,
    archived: true,
    filter: () => query,
  });
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  onMount(() => () => {
    if (searchTimer) clearTimeout(searchTimer);
  });
  function handleSearch(event: Event): void {
    query = (event.currentTarget as HTMLInputElement).value;
    if (listView) listView.query = query;
    resetPagination();
    if (searchTimer) clearTimeout(searchTimer);
    invalidateListRequest();
    list.loading = true;
    searchTimer = setTimeout(() => void loadPage('reset'), 250);
  }
</script>

<div bind:this={list.pageElement} class="page archive-page">
  <header class="page-header">
    <h1 class="max-md:sr-only">{$t('Archive')}</h1>
    <SearchField
      label={$t('Search archived memos')}
      placeholder={$t('Search archive')}
      value={query}
      oninput={handleSearch}
    />
  </header>

  {#if list.operationError}<StatusMessage tone="error">{list.operationError}</StatusMessage>{/if}
  <div aria-atomic="true" aria-live="polite" class="sr-only" data-action-status role="status">
    {list.actionStatus ?? ''}
  </div>
  <div class="list-toolbar">
    <span
      >{$t(list.total === 1 ? '{count} archived memo' : '{count} archived memos', {
        count: list.total,
      })}</span
    >
    {#if list.loading && list.notes.length > 0}<span aria-live="polite">{$t('Updating…')}</span
      >{/if}
  </div>

  {#if list.loading && list.notes.length === 0}
    <div aria-live="polite" class="loading-state flex items-center justify-center gap-2">
      <Spinner />
      {$t('Loading archive…')}
    </div>
  {:else if list.loadError}
    <Empty.Root>
      <Empty.Header>
        <Empty.Title>{$t('Archive unavailable')}</Empty.Title>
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
          >{query ? $t('No archived memos found') : $t('Nothing archived yet')}</Empty.Title
        >
        <Empty.Description
          >{query
            ? $t('Try another keyword.')
            : $t('Archived memos will stay available here.')}</Empty.Description
        >
      </Empty.Header>
    </Empty.Root>
  {:else}
    <NoteTimeline
      busyUids={list.busyUids}
      mode="archive"
      notes={list.notes}
      onDelete={requestDelete}
      {onOpenMemo}
      onRestore={toggleArchive}
      onSave={handleSave}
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
  message={$t('This archived memo will be permanently deleted.')}
  onCancel={cancelDelete}
  onConfirm={confirmDelete}
  onFallbackFocus={focusAfterDelete}
  open={Boolean(list.pendingDelete)}
  title={$t('Delete this memo?')}
/>

<style>
  .archive-page {
    max-width: 860px;
  }

  .list-toolbar {
    gap: 8px;
    flex-wrap: wrap;
    font-size: 12px;
  }
</style>
