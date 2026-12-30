<script lang="ts">
  import { createLibraryProcessing } from '../library-processing.svelte';
  import { getLocale } from '$lib/locale';

  import Archive from '@lucide/svelte/icons/archive';
  import BookOpenCheck from '@lucide/svelte/icons/book-open-check';
  import Check from '@lucide/svelte/icons/check';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import Link from '@lucide/svelte/icons/link';
  import LibraryFilters from '../components/LibraryFilters.svelte';
  import { createLibraryList } from '../library-list.svelte';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import SearchField from '../components/SearchField.svelte';
  import Star from '@lucide/svelte/icons/star';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { onMount, tick, untrack } from 'svelte';

  import {
    acceptLibraryRefreshCandidate,
    createLibraryItem,
    deleteLibraryItem,
    discardLibraryRefreshCandidate,
    getLibraryItem,
    updateLibraryItem,
  } from '../api/library';
  import type {
    CreateLibraryItemRequest,
    LibraryItem,
    LibraryItemStatus,
    SessionInfo,
    UpdateLibraryItemRequest,
  } from '../api/types';
  import ConfirmDialog from '../components/ConfirmDialog.svelte';
  import LibraryCaptureForm from '../components/LibraryCaptureForm.svelte';
  import LibraryEditDialog from '../components/LibraryEditDialog.svelte';
  import LibraryInlineCapture from '../components/LibraryInlineCapture.svelte';
  import ListContinuation from '../components/ListContinuation.svelte';
  import StatusMessage from '../components/StatusMessage.svelte';
  import { Badge } from '../components/ui/badge';
  import { Button } from '../components/ui/button';
  import * as DropdownMenu from '../components/ui/dropdown-menu';
  import * as Empty from '../components/ui/empty';
  import { Spinner } from '../components/ui/spinner';
  import { librarySourceUrl } from '../library-content';
  import { pathForLibraryItem } from '../routes';
  import { copyTextToClipboard, dedupeStatusAnnouncement } from '../utils/clipboard';
  import { captureListFocus, restoreListFocus } from '../utils/focus';
  import { formatCompactDate } from '../utils/date';
  import { autoHideScrollbar } from '../utils/scrollbar';

  const { language, t } = getLocale();

  let {
    onImmersiveChange = () => {},
    articleUid,
    onOpenArticle,
    onLeaveArticle,
    session,
    focusItemUid = null,
    onFocusItemHandled,
  }: {
    onImmersiveChange?: (open: boolean) => void;
    articleUid?: string;
    onOpenArticle?: (uid: string) => void;
    onLeaveArticle?: () => void;
    session: SessionInfo;
    focusItemUid?: string | null;
    onFocusItemHandled?: () => void;
  } = $props();

  const {
    list,
    loadItems,
    invalidateListRequest,
    handleSearch,
    applyFilters,
    clearFilters,
    matchesFilters,
    matchesQuery,
    removeItem,
  } = createLibraryList({
    root: () => pageElement,
    onLoaded: syncSelection,
    onFilterChange: () => void closeDetail(false),
  });
  let unreadCount = $derived(list.items.filter((entry) => !entry.readAt).length);
  let starredCount = $derived(list.items.filter((entry) => entry.starred).length);
  let availableTags = $derived(
    [...new Set(list.items.flatMap((entry) => entry.tags))].sort().slice(0, 12),
  );
  let operationError = $state<string | null>(null);
  let actionStatus = $state<string | null>(null);
  let busyUids = $state<Set<string>>(new Set());
  let selectedUid = $state<string | null>(null);
  let selectedItem = $state<LibraryItem | null>(null);
  let readerItem = $state<LibraryItem | null>(null);
  let articleLoading = $state(false);
  let articleError = $state<string | null>(null);
  let detailLoading = $state(false);
  let detailError = $state<string | null>(null);
  let editingItem = $state<LibraryItem | null>(null);
  let pendingDelete = $state<LibraryItem | null>(null);
  let deleteDialogTitle = $state('');
  let deleteBusy = $state(false);
  let deleteError = $state<string | null>(null);
  let actionMenuUid = $state<string | null>(null);
  let copyFeedback = $state<{
    uid: string;
    result: 'success' | 'error';
    message: string;
  } | null>(null);
  let deleteFocusSnapshot = $state<ReturnType<typeof captureListFocus> | null>(null);
  let listOnlyLayout = $state(false);
  let immersiveReader = $state(false);
  let pageElement = $state<HTMLElement>();
  let focusController: AbortController | null = null;
  let detailController: AbortController | null = null;
  let copyResetTimer: ReturnType<typeof setTimeout> | null = null;
  let copyAttempt = 0;
  let disposed = false;
  let detailRequestId = 0;

  const processing = createLibraryProcessing({
    selectedUid: () => selectedUid,
    replaceItem,
    onRetry: () => {
      operationError = null;
      actionStatus = null;
    },
    onQueued: () => {
      actionStatus = $t('Content capture queued.');
    },
  });
  const { startPolling, retryCapture } = processing;

  let LibraryReader = $state.raw<typeof import('../components/LibraryReader.svelte').default>();
  let readerLoadFailed = $state(false);

  // Keep the loaded component synchronous when returning to the preview to restore focus.
  $effect(() => {
    if (LibraryReader || !(readerItem || selectedItem)) return;
    readerLoadFailed = false;
    void import('../components/LibraryReader.svelte').then(
      (module) => {
        if (!disposed) LibraryReader = module.default;
      },
      () => {
        if (!disposed) readerLoadFailed = true;
      },
    );
  });

  const READER_HISTORY_KEY = 'locusLibraryReader';
  const MAX_CONFIRM_TITLE_CHARS = 48;

  onMount(() => {
    const listOnlyMedia = window.matchMedia('(max-width: 1023px)');
    const updateMedia = () => {
      const nextListOnlyLayout = listOnlyMedia.matches;
      if (nextListOnlyLayout && !listOnlyLayout && selectedUid && !readerItem) {
        void closeDetail();
      }
      listOnlyLayout = nextListOnlyLayout;
    };
    const handlePopState = () => {
      if (immersiveReader && window.location.pathname === '/library') void closeReader();
    };
    updateMedia();
    listOnlyMedia.addEventListener('change', updateMedia);
    window.addEventListener('popstate', handlePopState);
    void loadItems('reset');

    return () => {
      disposed = true;
      listOnlyMedia.removeEventListener('change', updateMedia);
      window.removeEventListener('popstate', handlePopState);
      if (immersiveReader) onImmersiveChange(false);
      focusController?.abort();
      detailRequestId++;
      detailController?.abort();

      copyAttempt += 1;
      if (copyResetTimer) clearTimeout(copyResetTimer);
    };
  });

  $effect(() => {
    const uid = articleUid;
    const currentReader = untrack(() => readerItem);
    if (!uid) {
      articleLoading = false;
      articleError = null;
      if (currentReader && onLeaveArticle) void closeReader();
      return;
    }
    focusController?.abort();
    if (currentReader?.uid === uid) return;
    if (currentReader) void closeReader();
    const controller = new AbortController();
    articleLoading = true;
    articleError = null;
    void getLibraryItem(uid, controller.signal)
      .then((item) => {
        if (controller.signal.aborted) return;
        selectedUid = item.uid;
        selectedItem = item;
        openReader(item, true, false);
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          articleError = $t.error(cause, 'Unable to open this article.');
      })
      .finally(() => {
        if (!controller.signal.aborted) articleLoading = false;
      });
    return () => controller.abort();
  });

  $effect(() => {
    const targetUid = focusItemUid;
    if (!targetUid) return;
    focusController?.abort();
    onFocusItemHandled?.();
    const existing = untrack(() => list.items.find((entry) => entry.uid === targetUid));
    if (existing) {
      untrack(() => void openDetail(existing));
      return;
    }
    // The parent clears focusItemUid immediately after acknowledging it.
    const controller = new AbortController();
    focusController = controller;
    void getLibraryItem(targetUid, controller.signal)
      .then((found) => {
        if (!controller.signal.aborted) {
          focusController = null;
          void openDetail(found);
        }
      })
      .catch(() => {
        if (focusController === controller) focusController = null;
      });
  });

  function syncSelection() {
    if (selectedUid) {
      const visible = list.items.find((item) => item.uid === selectedUid);
      if (!visible) closeDetail(false);
      else if (!detailLoading) {
        selectedItem = {
          ...visible,
          captures: selectedItem?.uid === visible.uid ? selectedItem.captures : visible.captures,
        };
        startPolling(visible);
      }
    }
  }

  async function handleCreate(payload: CreateLibraryItemRequest): Promise<LibraryItem> {
    invalidateListRequest();
    operationError = null;
    actionStatus = null;
    try {
      const item = await createLibraryItem(payload);
      if (disposed) return item;
      focusController?.abort();
      const alreadyVisible = list.items.some((entry) => entry.uid === item.uid);
      if (matchesFilters(item) && matchesQuery(item)) {
        list.items = [item, ...list.items.filter((entry) => entry.uid !== item.uid)];
        if (!alreadyVisible) list.total += 1;
      }
      selectedUid = item.uid;
      selectedItem = item;
      detailError = null;
      processing.reset();
      startPolling(item);
      actionStatus = $t('Link saved to Library.');
      return item;
    } finally {
      void loadItems('refresh');
    }
  }

  async function openDetail(item: LibraryItem): Promise<void> {
    processing.reset();
    focusController?.abort();
    const id = ++detailRequestId;
    detailController?.abort();
    detailController = new AbortController();
    selectedUid = item.uid;
    selectedItem = item;
    detailLoading = true;
    detailError = null;

    if (listOnlyLayout) {
      openReader(item, true);
      return;
    }

    try {
      const detail = await getLibraryItem(item.uid, detailController.signal);
      if (id === detailRequestId && selectedUid === item.uid) {
        selectedItem = detail;
        startPolling(detail);
      }
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      if (id === detailRequestId && selectedUid === item.uid) {
        detailError = $t.error(cause, 'Unable to load item details.');
        startPolling(selectedItem);
      }
    } finally {
      if (id === detailRequestId) detailLoading = false;
    }
  }

  async function closeDetail(restoreFocus = true): Promise<void> {
    const uid = selectedUid;
    focusController?.abort();
    detailRequestId += 1;
    detailController?.abort();
    detailController = null;
    processing.reset();
    selectedUid = null;
    selectedItem = null;
    detailLoading = false;
    detailError = null;

    if (!restoreFocus || !uid) return;
    await tick();
    [...(pageElement?.querySelectorAll<HTMLButtonElement>('[data-library-select]') ?? [])]
      .find((button) => button.dataset.librarySelect === uid)
      ?.focus();
  }

  async function toggleRead(item: LibraryItem): Promise<void> {
    const nextRead = !item.readAt;
    await optimisticUpdate(
      item,
      { read: nextRead },
      { ...item, readAt: nextRead ? new Date().toISOString() : null },
      nextRead ? $t('Marked as read.') : $t('Marked as unread.'),
    );
  }

  function openReader(item: LibraryItem, immersive = false, navigate = true): void {
    if (!immersive && (item.processingStatus !== 'READY' || !item.contentAvailable)) return;
    focusController?.abort();
    detailRequestId += 1;
    detailController?.abort();
    detailController = null;
    detailLoading = false;
    startPolling(item);
    operationError = null;
    actionStatus = null;
    immersiveReader = immersive;
    if (navigate && onOpenArticle) onOpenArticle(item.uid);
    if (immersive) {
      if (!onOpenArticle && window.history.state?.[READER_HISTORY_KEY] !== item.uid) {
        window.history.pushState(
          { ...(window.history.state ?? {}), [READER_HISTORY_KEY]: item.uid },
          '',
          window.location.href,
        );
      }
      onImmersiveChange(true);
    }
    readerItem = item;
  }

  function leaveReader(): void {
    if (articleUid && onLeaveArticle) {
      onLeaveArticle();
      return;
    }
    const returnThroughHistory =
      immersiveReader && window.history.state?.[READER_HISTORY_KEY] === readerItem?.uid;
    void closeReader();
    if (returnThroughHistory) window.history.back();
  }

  async function closeReader(): Promise<void> {
    const uid = readerItem?.uid;
    const wasImmersive = immersiveReader;
    readerItem = null;
    immersiveReader = false;
    if (wasImmersive) onImmersiveChange(false);

    if (wasImmersive) {
      processing.reset();
      selectedUid = null;
      selectedItem = null;
      await tick();
      if (!uid) return;
      [...(pageElement?.querySelectorAll<HTMLButtonElement>('[data-library-select]') ?? [])]
        .find((button) => button.dataset.librarySelect === uid)
        ?.focus();
      return;
    }

    if (selectedItem) startPolling(selectedItem);
    await tick();
    if (!uid) return;
    const expandButton = [
      ...(pageElement?.querySelectorAll<HTMLButtonElement>('[data-library-expand]') ?? []),
    ].find((button) => button.dataset.libraryExpand === uid);
    if (expandButton) {
      expandButton.focus();
    }
  }

  async function toggleStar(item: LibraryItem): Promise<void> {
    const starred = !item.starred;
    await optimisticUpdate(
      item,
      { starred },
      { ...item, starred },
      starred ? $t('Added to starred items.') : $t('Removed from starred items.'),
    );
  }

  async function copyOriginalLink(item: LibraryItem, locus = false): Promise<void> {
    const url = locus
      ? new URL(pathForLibraryItem(item.uid), window.location.origin).href
      : librarySourceUrl(item);
    if (!url) return;
    const attempt = ++copyAttempt;
    const copied = await copyTextToClipboard(url);
    if (disposed || attempt !== copyAttempt) return;
    if (copyResetTimer) clearTimeout(copyResetTimer);
    copyFeedback = {
      uid: item.uid,
      result: copied ? 'success' : 'error',
      message: dedupeStatusAnnouncement(copied ? $t('Copied') : $t('Copy failed')),
    };
    copyResetTimer = setTimeout(() => {
      copyFeedback = null;
      copyResetTimer = null;
    }, 2000);
  }

  async function resolveRefreshCandidate(item: LibraryItem, accept: boolean): Promise<void> {
    if (busyUids.has(item.uid)) return;
    markBusy(item.uid, true);
    operationError = null;
    actionStatus = null;
    try {
      const updated = accept
        ? await acceptLibraryRefreshCandidate(item.uid)
        : await discardLibraryRefreshCandidate(item.uid);
      replaceItem(updated);
      actionStatus = accept ? $t('Refreshed version saved.') : $t('Saved version kept.');
    } catch (cause) {
      operationError = $t.error(cause, 'Unable to resolve the refreshed version.');
    } finally {
      markBusy(item.uid, false);
    }
  }

  async function toggleArchive(item: LibraryItem): Promise<void> {
    if (busyUids.has(item.uid)) return;
    const nextStatus: LibraryItemStatus = item.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE';
    const inReader = readerItem?.uid === item.uid;
    const index = list.items.findIndex((entry) => entry.uid === item.uid);
    const focusSnapshot = inReader ? null : captureListFocus(pageElement, item.uid);
    invalidateListRequest();
    if (!inReader) {
      removeItem(item.uid);
      if (selectedUid === item.uid) await closeDetail(false);
    }
    markBusy(item.uid, true);
    operationError = null;
    actionStatus = null;
    if (focusSnapshot) await restoreListFocus(pageElement, focusSnapshot);

    try {
      const updated = await updateLibraryItem(item.uid, { status: nextStatus });
      if (disposed) return;
      if (inReader) {
        if (matchesFilters(updated)) {
          replaceItem(updated);
        } else {
          removeItem(item.uid);
        }
        if (nextStatus === 'ARCHIVED') leaveReader();
        else if (readerItem?.uid === item.uid) readerItem = updated;
      }
      actionStatus =
        nextStatus === 'ARCHIVED' ? $t('Library item archived.') : $t('Library item restored.');
      void loadItems('refresh');
    } catch (cause) {
      if (disposed) return;
      if (
        !inReader &&
        matchesFilters(item) &&
        !list.items.some((entry) => entry.uid === item.uid)
      ) {
        const restored = [...list.items];
        restored.splice(Math.max(0, index), 0, item);
        list.items = restored;
        list.total += 1;
      }
      operationError = $t.error(
        cause,
        nextStatus === 'ARCHIVED'
          ? 'Unable to archive this Library item.'
          : 'Unable to restore this Library item.',
      );
      if (focusSnapshot) await restoreListFocus(pageElement, focusSnapshot, item.uid);
    } finally {
      markBusy(item.uid, false);
    }
  }

  function requestDelete(item: LibraryItem): void {
    deleteFocusSnapshot =
      readerItem?.uid === item.uid ? null : captureListFocus(pageElement, item.uid);
    deleteError = null;
    actionStatus = null;
    deleteDialogTitle = truncateConfirmTitle(displayTitle(item));
    pendingDelete = item;
  }

  function cancelDelete(): void {
    deleteFocusSnapshot = null;
    deleteError = null;
    pendingDelete = null;
  }

  async function confirmDelete(): Promise<void> {
    if (!pendingDelete) return;
    const item = pendingDelete;
    const deletingReader = readerItem?.uid === item.uid;
    invalidateListRequest();
    deleteBusy = true;
    deleteError = null;
    try {
      await deleteLibraryItem(item.uid);
      if (disposed) return;
      removeItem(item.uid);
      if (deletingReader) leaveReader();
      else if (selectedUid === item.uid) await closeDetail(false);
      pendingDelete = null;
      actionStatus = $t('Library item deleted.');
      void loadItems('refresh');
    } catch (cause) {
      deleteError = $t.error(cause, 'Unable to delete this Library item.');
    } finally {
      deleteBusy = false;
    }
  }

  async function focusAfterDelete(): Promise<void> {
    const snapshot = deleteFocusSnapshot;
    deleteFocusSnapshot = null;
    if (snapshot) await restoreListFocus(pageElement, snapshot);
    else document.getElementById('main-content')?.focus();
  }

  function requestEdit(item: LibraryItem) {
    editingItem = item;
  }

  async function saveEdit(item: LibraryItem, changes: UpdateLibraryItemRequest) {
    markBusy(item.uid, true);
    actionStatus = null;
    operationError = null;
    try {
      const updated = await updateLibraryItem(item.uid, changes);
      if (disposed) return;
      const refresh =
        list.loading || list.loadingMore || list.query.trim() || !matchesFilters(updated);
      invalidateListRequest();
      replaceItem(updated);
      if (selectedUid === updated.uid) startPolling(updated);
      actionStatus = $t('Article updated.');
      if (refresh) void loadItems('refresh');
    } finally {
      markBusy(item.uid, false);
    }
  }

  async function optimisticUpdate(
    item: LibraryItem,
    payload: UpdateLibraryItemRequest,
    optimistic: LibraryItem,
    successMessage: string,
  ): Promise<void> {
    if (busyUids.has(item.uid)) return;
    const focusSnapshot = captureListFocus(pageElement, item.uid);
    invalidateListRequest();
    replaceItem(optimistic);
    markBusy(item.uid, true);
    operationError = null;
    actionStatus = null;
    try {
      const updated = await updateLibraryItem(item.uid, payload);
      if (disposed) return;
      replaceItem(updated);
      actionStatus = successMessage;
      if (!matchesFilters(updated)) {
        const wasVisible = removeItem(updated.uid);
        if (!readerItem && selectedUid === updated.uid) await closeDetail(false);
        if (wasVisible && !readerItem) await restoreListFocus(pageElement, focusSnapshot);
        void loadItems('refresh');
      }
    } catch (cause) {
      replaceItem(item);
      operationError = $t.error(cause, 'Unable to update this Library item.');
    } finally {
      markBusy(item.uid, false);
    }
  }

  function replaceItem(item: LibraryItem): void {
    list.items = list.items.map((entry) => (entry.uid === item.uid ? item : entry));
    if (selectedUid === item.uid) selectedItem = item;
    if (readerItem?.uid === item.uid) readerItem = item;
  }

  function markBusy(uid: string, busy: boolean): void {
    const next = new Set(busyUids);
    if (busy) next.add(uid);
    else next.delete(uid);
    busyUids = next;
  }

  function handleWindowKeydown(event: KeyboardEvent): void {
    if (readerItem) return;
    if (!selectedUid || event.defaultPrevented) return;
    if (
      document.querySelector(
        'dialog[open], [data-slot="dialog-content"], [data-slot="popover-content"], [data-slot="dropdown-menu-content"]',
      )
    )
      return;
    if (!listOnlyLayout && event.key === 'Escape') {
      event.preventDefault();
      void closeDetail();
    }
  }

  function displayTitle(item: LibraryItem): string {
    return item.title?.trim() || hostname(item) || $t('Untitled link');
  }

  function truncateConfirmTitle(title: string): string {
    const normalized = title.replace(/\s+/g, ' ').trim();
    const chars = Array.from(normalized);
    if (chars.length <= MAX_CONFIRM_TITLE_CHARS) return normalized;
    return `${chars.slice(0, MAX_CONFIRM_TITLE_CHARS).join('').trimEnd()}…`;
  }

  function hostname(item: LibraryItem): string {
    try {
      return new URL(item.canonicalUrl ?? item.normalizedUrl ?? item.originalUrl).hostname.replace(
        /^www\./,
        '',
      );
    } catch {
      return '';
    }
  }

  function faviconUrl(item: LibraryItem): string {
    const itemUrl = item.canonicalUrl ?? item.normalizedUrl ?? item.originalUrl;
    let domainUrl = itemUrl;
    try {
      domainUrl = new URL(itemUrl).origin;
    } catch {}
    return `https://www.google.com/s2/favicons?domain_url=${encodeURIComponent(domainUrl)}&sz=64`;
  }

  function faviconFallback(item: LibraryItem): string {
    return (hostname(item) || item.siteName || '?').charAt(0).toLocaleUpperCase();
  }

  function hideBrokenFavicon(event: Event): void {
    if (event.currentTarget instanceof HTMLImageElement) event.currentTarget.hidden = true;
  }

  function visibleProcessingLabel(item: LibraryItem): string | null {
    if (item.processingStatus === 'PENDING') return $t('Processing');
    if (item.processingStatus === 'FAILED') return $t('Fetch failed');
    if (item.refreshStatus === 'PENDING') return $t('Refreshing');
    if (item.refreshStatus === 'FAILED') return $t('Refresh failed');
    if (item.refreshStatus === 'REVIEW') return $t('Review refresh');
    return null;
  }
</script>

<svelte:window onkeydown={handleWindowKeydown} />

{#if articleUid && !readerItem}
  <div class="p-6">
    {#if articleLoading}
      <p role="status">{$t('Opening saved article…')}</p>
    {:else if articleError}
      <StatusMessage tone="error">{articleError}</StatusMessage>
      <Button onclick={() => onLeaveArticle?.()} variant="ghost">{$t('Back to Library')}</Button>
    {/if}
  </div>
{/if}

{#if readerItem}
  {#if LibraryReader}
    <LibraryReader
      {actionStatus}
      busy={busyUids.has(readerItem.uid) || processing.state.retryingUid === readerItem.uid}
      item={readerItem}
      onAcceptRefresh={(item) => resolveRefreshCandidate(item, true)}
      onBack={leaveReader}
      onEdit={requestEdit}
      onDelete={requestDelete}
      onDiscardRefresh={(item) => resolveRefreshCandidate(item, false)}
      onRetry={retryCapture}
      onToggleArchive={toggleArchive}
      onToggleRead={toggleRead}
      {operationError}
      timeZone={session.workspace.timezone}
    />
  {:else if readerLoadFailed}
    <StatusMessage tone="error">{$t('Unable to open this article.')}</StatusMessage>
    <Button onclick={leaveReader} variant="ghost">{$t('Back to Library')}</Button>
  {:else}
    <p role="status">{$t('Opening saved article…')}</p>
  {/if}
{/if}

<div
  bind:this={pageElement}
  class={['library-page', { 'detail-open': Boolean(selectedUid) }]}
  hidden={Boolean(readerItem || articleUid)}
  inert={Boolean(readerItem || articleUid)}
>
  <div class="library-primary auto-hide-scrollbar" {@attach autoHideScrollbar}>
    <header class="page-header library-header">
      <h1 id="library-title" class="max-md:sr-only">{$t('Library')}</h1>
      <div class="library-toolbar">
        <SearchField
          label={$t('Search links')}
          placeholder={$t('Search links')}
          value={list.query}
          oninput={handleSearch}
          bind:ref={list.searchInput}
          fullWidth
        />
        <LibraryCaptureForm {availableTags} onCreate={handleCreate} subtle={!listOnlyLayout} />
      </div>
    </header>

    <section aria-labelledby="library-title" class="library-index">
      <LibraryFilters
        view={list.view}
        status={list.status}
        tag={list.tag}
        {availableTags}
        onChange={applyFilters}
      />

      <span aria-live="polite" class="sr-only" data-library-count
        >{$t(list.total === 1 ? '{count} item in this view.' : '{count} items in this view.', {
          count: list.total,
        }) + (list.loading && list.items.length > 0 ? ` ${$t('Updating.')}` : '')}</span
      >

      {#if operationError}<StatusMessage tone="error">{operationError}</StatusMessage>{/if}
      <div aria-atomic="true" aria-live="polite" class="sr-only" data-action-status role="status">
        {actionStatus ?? ''}
      </div>

      <div aria-busy={list.loading || list.loadingMore} class="library-results">
        {#if list.loading && list.items.length === 0}
          <div aria-live="polite" class="loading-state flex items-center justify-center gap-2">
            <Spinner />
            {$t('Loading Library…')}
          </div>
        {:else if list.loadError}
          <Empty.Root>
            <Empty.Header>
              <Empty.Title>{$t('Library unavailable')}</Empty.Title>
              <Empty.Description>{list.loadError}</Empty.Description>
            </Empty.Header>
            <Empty.Content>
              <Button onclick={() => void loadItems('reset')} variant="secondary"
                >{$t('Try again')}</Button
              >
            </Empty.Content>
          </Empty.Root>
        {:else if list.items.length === 0}
          <Empty.Root>
            <Empty.Header>
              <Empty.Title>
                {list.query || list.tag || list.view !== 'all'
                  ? $t('No saved items found')
                  : list.status === 'ARCHIVED'
                    ? $t('No archived items')
                    : $t('Save your first link')}
              </Empty.Title>
              <Empty.Description>
                {list.query || list.tag || list.view !== 'all'
                  ? $t('Try another keyword or filter.')
                  : list.status === 'ARCHIVED'
                    ? $t('Archived links will remain available here.')
                    : $t('Use Add to save an article URL.')}
              </Empty.Description>
            </Empty.Header>
            {#if list.query || list.tag || list.view !== 'all' || list.status === 'ARCHIVED'}
              <Empty.Content>
                <Button onclick={clearFilters} variant="secondary">{$t('Reset filters')}</Button>
              </Empty.Content>
            {/if}
          </Empty.Root>
        {:else}
          <ol aria-label={$t('Library items')} class="library-list">
            {#each list.items as item (item.uid)}
              <li
                class={[
                  'list-action-row',
                  {
                    busy: busyUids.has(item.uid),
                    read: Boolean(item.readAt),
                    selected: selectedUid === item.uid,
                  },
                ]}
                data-actions-open={actionMenuUid === item.uid}
                data-copy-feedback={copyFeedback?.uid === item.uid
                  ? copyFeedback.result
                  : undefined}
                data-focus-uid={item.uid}
              >
                <button
                  aria-current={selectedUid === item.uid ? 'true' : undefined}
                  class="item-select"
                  data-library-select={item.uid}
                  onclick={() => void openDetail(item)}
                  type="button"
                >
                  <span aria-hidden="true" class="item-favicon">
                    <span>{faviconFallback(item)}</span>
                    <img
                      alt=""
                      decoding="async"
                      loading="lazy"
                      onerror={hideBrokenFavicon}
                      referrerpolicy="no-referrer"
                      src={faviconUrl(item)}
                    />
                  </span>
                  <span class="item-copy">
                    <span class="item-title">{displayTitle(item)}</span>
                    <span class="item-meta">
                      {#if !item.readAt}
                        <span class="unread-mark" title={$t('Unread')}>
                          <span class="sr-only">{$t('Unread')}</span>
                        </span>
                      {/if}
                      {#if item.starred}
                        <span class="item-star-wrap">
                          <Star aria-hidden="true" class="item-star" />
                          <span class="sr-only">{$t('Starred')}</span>
                        </span>
                      {/if}
                      <span class="item-source"
                        >{item.siteName || hostname(item) || item.originalUrl}</span
                      >
                      <span aria-hidden="true">·</span>
                      <span
                        >{formatCompactDate(
                          item.publishedAt ?? item.createdAt,
                          session.workspace.timezone,
                          $language,
                        )}</span
                      >
                      {#if visibleProcessingLabel(item)}
                        <span aria-hidden="true">·</span>
                        <span
                          class={[
                            'processing-state',
                            { failed: item.processingStatus === 'FAILED' },
                          ]}
                        >
                          {visibleProcessingLabel(item)}
                        </span>
                      {/if}
                    </span>
                    {#if item.tags.length > 0}
                      <span class="item-tags">
                        {#each item.tags.slice(0, 2) as itemTag (itemTag)}
                          <Badge variant="tag" class="item-tag">#{itemTag}</Badge>
                        {/each}
                        {#if item.tags.length > 2}
                          <span class="item-tag-more">+{item.tags.length - 2}</span>
                        {/if}
                      </span>
                    {/if}
                  </span>
                </button>
                <div class="item-actions list-action-group">
                  <span class="item-copy-status" role="status"
                    >{copyFeedback?.uid === item.uid ? copyFeedback.message : ''}</span
                  >
                  <Button
                    aria-label={$t(item.starred ? 'Unstar {title}' : 'Star {title}', {
                      title: displayTitle(item),
                    })}
                    aria-pressed={item.starred}
                    class={item.starred ? 'item-star-action starred' : 'item-star-action'}
                    disabled={busyUids.has(item.uid)}
                    onclick={() => void toggleStar(item)}
                    size="icon-sm"
                    title={item.starred ? $t('Unstar') : $t('Star')}
                    variant="ghost"
                  >
                    <Star aria-hidden="true" />
                  </Button>
                  <DropdownMenu.Root
                    onOpenChange={(open) => (actionMenuUid = open ? item.uid : null)}
                    open={actionMenuUid === item.uid}
                  >
                    <DropdownMenu.Trigger disabled={busyUids.has(item.uid)}>
                      {#snippet child({ props })}
                        <Button
                          {...props}
                          aria-label={$t('Actions for {title}', { title: displayTitle(item) })}
                          size="icon-sm"
                          title={$t('Actions for {title}', { title: displayTitle(item) })}
                          variant="ghost"
                        >
                          {#if copyFeedback?.uid === item.uid && copyFeedback.result === 'success'}
                            <Check aria-hidden="true" />
                          {:else}
                            <Ellipsis />
                          {/if}
                        </Button>
                      {/snippet}
                    </DropdownMenu.Trigger>
                    {#if actionMenuUid === item.uid}
                      <DropdownMenu.Content align="end" class="w-48" forceMount>
                        <DropdownMenu.Group>
                          <DropdownMenu.Item
                            aria-label={$t('Edit {title}', { title: displayTitle(item) })}
                            disabled={processing.state.retryingUid === item.uid ||
                              (detailLoading && selectedUid === item.uid && !readerItem)}
                            onclick={() => requestEdit(item)}
                          >
                            <Pencil />{$t('Edit article')}
                          </DropdownMenu.Item>
                          <DropdownMenu.Item onclick={() => void toggleRead(item)}>
                            <BookOpenCheck />
                            {item.readAt ? $t('Mark unread') : $t('Mark read')}
                          </DropdownMenu.Item>
                          <DropdownMenu.Item>
                            {#snippet child({ props })}
                              <a
                                {...props}
                                href={pathForLibraryItem(item.uid)}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                <ExternalLink aria-hidden="true" />
                                {$t('Open in new tab')}
                              </a>
                            {/snippet}
                          </DropdownMenu.Item>
                          <DropdownMenu.Item onclick={() => void copyOriginalLink(item, true)}>
                            <Link aria-hidden="true" />
                            {$t('Copy Locus article link')}
                          </DropdownMenu.Item>
                          {#if librarySourceUrl(item)}
                            <DropdownMenu.Item
                              aria-label={$t('Copy original link for {title}', {
                                title: displayTitle(item),
                              })}
                              onclick={() => void copyOriginalLink(item)}
                            >
                              <Link aria-hidden="true" />
                              {$t('Copy original link')}
                            </DropdownMenu.Item>
                          {/if}
                          <DropdownMenu.Item
                            aria-label={$t(
                              item.status === 'ACTIVE' ? 'Archive {title}' : 'Restore {title}',
                              { title: displayTitle(item) },
                            )}
                            onclick={() => void toggleArchive(item)}
                          >
                            {#if item.status === 'ACTIVE'}<Archive />{:else}<RotateCcw />{/if}
                            {item.status === 'ACTIVE' ? $t('Archive') : $t('Restore')}
                          </DropdownMenu.Item>
                        </DropdownMenu.Group>
                        <DropdownMenu.Separator />
                        <DropdownMenu.Item
                          aria-label={$t('Delete {title}', { title: displayTitle(item) })}
                          onclick={() => requestDelete(item)}
                          variant="destructive"
                        >
                          <Trash2 />
                          {$t('Delete')}
                        </DropdownMenu.Item>
                      </DropdownMenu.Content>
                    {/if}
                  </DropdownMenu.Root>
                </div>
              </li>
            {/each}
          </ol>
        {/if}
        <ListContinuation
          error={list.continuationError}
          hasMore={list.page > 0 && !list.loadError && list.items.length < list.total}
          loading={list.loading}
          loadingMore={list.loadingMore}
          label={$t('Load more')}
          onLoad={loadItems}
        />
      </div>
    </section>
  </div>

  <aside
    aria-label={$t('Library article preview')}
    class="library-detail auto-hide-scrollbar"
    {@attach autoHideScrollbar}
  >
    {#if selectedItem && !readerItem}
      {#key selectedItem.uid}
        {#if LibraryReader}
          <LibraryReader
            {actionStatus}
            busy={detailLoading ||
              busyUids.has(selectedItem.uid) ||
              processing.state.retryingUid === selectedItem.uid}
            item={selectedItem}
            mode="preview"
            onAcceptRefresh={(item) => resolveRefreshCandidate(item, true)}
            onBack={closeDetail}
            onEdit={requestEdit}
            onDelete={requestDelete}
            onDiscardRefresh={(item) => resolveRefreshCandidate(item, false)}
            onExpand={() => openReader(selectedItem!)}
            onRetry={retryCapture}
            onToggleArchive={toggleArchive}
            onToggleRead={toggleRead}
            operationError={operationError ||
              detailError ||
              processing.state.pollError ||
              processing.state.retryError}
            timeZone={session.workspace.timezone}
          />
        {:else if readerLoadFailed}
          <StatusMessage tone="error">{$t('Unable to open this article.')}</StatusMessage>
          <Button onclick={() => closeDetail()} variant="ghost">{$t('Back to Library')}</Button>
        {:else}
          <p role="status">{$t('Opening saved article…')}</p>
        {/if}
      {/key}
    {:else if !listOnlyLayout}
      <div class="empty-preview">
        <LibraryInlineCapture
          {availableTags}
          hasItems={list.items.length > 0}
          onCreate={handleCreate}
          {starredCount}
          {unreadCount}
        />
      </div>
    {/if}
  </aside>
</div>

{#if editingItem}
  <LibraryEditDialog
    item={editingItem}
    {availableTags}
    onSave={saveEdit}
    onClose={() => (editingItem = null)}
  />
{/if}

<ConfirmDialog
  busy={deleteBusy}
  confirmLabel={$t('Delete item')}
  error={deleteError}
  message={deleteDialogTitle
    ? $t('“{title}” and its capture history will be permanently deleted.', {
        title: deleteDialogTitle,
      })
    : $t('This saved link and its capture history will be permanently deleted.')}
  onCancel={cancelDelete}
  onConfirm={confirmDelete}
  onFallbackFocus={focusAfterDelete}
  open={Boolean(pendingDelete)}
  title={$t('Delete this Library item?')}
/>

<style>
  .library-page[hidden] {
    display: none;
  }

  .library-page {
    display: grid;
    width: 100%;
    height: 100%;
    grid-template-columns: clamp(288px, 23vw, 344px) minmax(0, 1fr);
    overflow: clip;
  }

  .library-primary {
    min-width: 0;
    min-height: 0;
    height: 100%;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0 12px 24px;
    background: var(--background);
    border-right: 1px solid var(--border);
  }

  .library-header {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    row-gap: 0;
    margin: 0 -12px 12px;
    padding: 0 12px 10px;
    border: 0;
  }

  .library-header h1 {
    display: flex;
    align-items: center;
    height: 44px;
    margin: 0 -12px 12px;
    padding-inline: 16px;
    border-bottom: 1px solid var(--border);
  }

  .library-toolbar {
    min-width: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px;
    align-items: center;
  }

  .library-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 0;
    margin: 0;
    list-style: none;
  }

  .library-list li {
    --row-bg: var(--background);
    position: relative;
    display: grid;
    min-width: 0;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 4px;
    align-items: center;
    border-radius: 8px;
    transition:
      background-color 150ms ease,
      opacity 150ms ease;
  }

  .library-list li:hover {
    --row-bg: color-mix(in oklab, var(--muted) 55%, var(--background));
    background: var(--row-bg);
  }

  .library-list li.selected {
    --row-bg: var(--accent);
    background: var(--row-bg);
    color: var(--accent-foreground);
  }

  .library-list li.busy {
    opacity: 0.68;
  }

  .item-select {
    display: grid;
    min-width: 0;
    grid-template-columns: 18px minmax(0, 1fr);
    gap: 10px;
    align-items: center;
    padding: 8px 4px 8px 8px;
    color: inherit;
    background: transparent;
    border: 0;
    text-align: left;
  }

  .item-favicon {
    position: relative;
    display: grid;
    width: 18px;
    height: 18px;
    place-items: center;
    overflow: hidden;
    color: var(--muted-foreground);
    background: var(--muted);
    border-radius: 4px;
    font-family: var(--font-mono);
    font-size: 9px;
    font-weight: 600;
  }

  .item-favicon img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  .item-copy {
    display: grid;
    min-width: 0;
    gap: 4px;
  }

  .item-title,
  .item-source {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .item-source {
    white-space: nowrap;
  }

  .item-title {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow-wrap: break-word;
    min-width: 0;
    color: var(--foreground);
    font-size: 13px;
    font-weight: 600;
    line-height: 1.35;
    letter-spacing: -0.01em;
  }

  .library-list li.read .item-title {
    color: var(--muted-foreground);
    font-weight: 500;
  }

  .item-source {
    min-width: 0;
  }

  .item-meta {
    display: flex;
    min-width: 0;
    gap: 5px;
    align-items: center;
    color: var(--muted-foreground);
    font-family: var(--font-mono);
    font-size: 12px;
    white-space: nowrap;
  }

  .item-star-wrap {
    display: inline-flex;
    flex: none;
    align-items: center;
    color: var(--warning);
  }

  .item-star-wrap :global(.item-star) {
    width: 12px;
    height: 12px;
    fill: currentColor;
  }

  .item-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    align-items: center;
    margin-top: 2px;
  }

  .item-tags :global(.item-tag) {
    height: 18px;
    padding: 0 5px;
    color: var(--muted-foreground);
    background: var(--muted);
    border-radius: 4px;
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: 400;
    line-height: 1;
  }

  .item-tag-more {
    color: var(--muted-foreground);
    font-family: var(--font-mono);
    font-size: 11px;
    line-height: 1;
  }

  .processing-state {
    font-weight: 500;
  }

  .processing-state.failed {
    color: var(--destructive);
  }

  .unread-mark {
    flex: none;
    width: 5px;
    height: 5px;
    margin-inline-end: 2px;
    background: var(--primary);
    border-radius: 50%;
  }

  .item-actions {
    position: relative;
    display: flex;
    gap: 2px;
    align-items: center;
    padding-right: 4px;
  }

  .item-actions :global(.item-star-action.starred) {
    color: var(--warning);
  }

  .item-actions :global(.item-star-action.starred svg) {
    fill: currentColor;
  }

  .item-copy-status {
    position: absolute;
    inset-block-start: 50%;
    inset-inline-end: calc(100% + 4px);
    z-index: 20;
    padding: 2px 8px;
    background: var(--popover);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-menu);
    font-size: 12px;
    line-height: 16px;
    white-space: nowrap;
    pointer-events: none;
    opacity: 0;
    transform: translateY(-50%);
    transition: opacity 150ms ease;
  }

  .library-list li[data-copy-feedback] .item-copy-status {
    opacity: 1;
  }

  .library-list li[data-copy-feedback='success'] .item-copy-status {
    color: var(--success);
  }

  .library-list li[data-copy-feedback='error'] .item-copy-status {
    color: var(--destructive);
  }

  @media (min-width: 768px) and (hover: hover) and (pointer: fine) {
    .library-list li {
      grid-template-columns: minmax(0, 1fr);
      gap: 0;
    }

    .item-select {
      padding: 8px 10px 8px 8px;
    }

    .item-actions {
      position: absolute;
      inset-block: 0;
      inset-inline-end: 0;
      padding: 0 6px 0 24px;
      border-radius: 0 8px 8px 0;
      background: linear-gradient(90deg, transparent, var(--row-bg) 20px);
      pointer-events: none;
    }

    .library-list li:hover .item-actions :global(button),
    .library-list li:focus-within .item-actions :global(button),
    .library-list li[data-actions-open='true'] .item-actions :global(button),
    .library-list li[data-copy-feedback] .item-actions :global(button) {
      pointer-events: auto;
    }

    .item-copy-status {
      inset-inline-end: calc(100% - 14px);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .item-copy-status {
      transition-duration: 0.01ms;
    }
  }

  .library-detail {
    min-width: 0;
    min-height: 0;
    height: 100%;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
    background: var(--card);
  }

  .empty-preview {
    display: grid;
    min-height: 100%;
    place-items: center;
    padding: 32px 32px 10vh;
  }

  @media (max-width: 1023px) {
    .library-page {
      display: block;
      width: min(100%, var(--page-width));
      height: auto;
      padding: 0 24px 32px;
      margin-inline: auto;
      overflow: visible;
    }

    .library-primary {
      height: auto;
      overflow: visible;
      overscroll-behavior: auto;
      padding: 0;
      border-right: 0;
    }

    .library-header {
      margin: 0 0 12px;
      padding: 0;
    }

    .library-header h1 {
      margin-inline: -24px;
      padding-inline: 24px;
    }

    .library-detail {
      display: none;
    }
  }

  @media (max-width: 767px) {
    .library-header h1 {
      display: none;
    }

    .library-page {
      width: 100%;
      padding: 12px 14px 20px;
    }

    .item-select {
      padding-block: 8px;
    }

    .item-actions {
      padding-right: 0;
    }
  }
</style>
