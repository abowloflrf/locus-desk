<script lang="ts">
  import { getLocale } from '$lib/locale';

  import Archive from '@lucide/svelte/icons/archive';
  import BookOpen from '@lucide/svelte/icons/book-open';
  import BookOpenCheck from '@lucide/svelte/icons/book-open-check';
  import Check from '@lucide/svelte/icons/check';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import Link from '@lucide/svelte/icons/link';
  import ListFilter from '@lucide/svelte/icons/list-filter';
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
    listLibraryItems,
    retryLibraryItem,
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
  import LibraryReader from '../components/LibraryReader.svelte';
  import ListContinuation from '../components/ListContinuation.svelte';
  import StatusMessage from '../components/StatusMessage.svelte';
  import { Badge } from '../components/ui/badge';
  import { Button } from '../components/ui/button';
  import * as DropdownMenu from '../components/ui/dropdown-menu';
  import * as Popover from '../components/ui/popover';
  import * as Field from '../components/ui/field';
  import * as ToggleGroup from '../components/ui/toggle-group';
  import * as Empty from '../components/ui/empty';
  import { Input } from '../components/ui/input';
  import { Spinner } from '../components/ui/spinner';
  import { librarySourceUrl } from '../library-content';
  import { pathForLibraryItem } from '../routes';
  import { copyTextToClipboard, dedupeStatusAnnouncement } from '../utils/clipboard';
  import {
    captureListFocus,
    captureListScroll,
    focusAppendedRow,
    restoreListFocus,
  } from '../utils/focus';
  import { formatCompactDate } from '../utils/date';

  import {
    fetchLoadedPages,
    mergePageItems,
    type ListContinuationError,
    type ListLoad,
  } from '../utils/pagination';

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

  let items = $state<LibraryItem[]>([]);
  let query = $state('');
  let status = $state<LibraryItemStatus>('ACTIVE');
  type LibraryView = 'all' | 'unread' | 'starred';
  let view = $state<LibraryView>('all');
  let tag = $state('');
  let filterOpen = $state(false);
  let draftTag = $state('');
  let draftStatus = $state<LibraryItemStatus>('ACTIVE');
  let filterLabel = $derived(
    [status === 'ARCHIVED' ? $t('Archived') : '', tag ? `#${tag}` : ''].filter(Boolean).join(' · '),
  );
  let unreadCount = $derived(items.filter((entry) => !entry.readAt).length);
  let starredCount = $derived(items.filter((entry) => entry.starred).length);
  let availableTags = $derived(
    [...new Set(items.flatMap((entry) => entry.tags))].sort().slice(0, 12),
  );
  let page = $state(0);
  let total = $state(0);
  let loading = $state(true);
  let loadingMore = $state(false);
  let loadError = $state<string | null>(null);
  let continuationError = $state<ListContinuationError | null>(null);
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
  let detailPollingError = $state<string | null>(null);
  let detailProcessingError = $state<string | null>(null);
  let retryingUid = $state<string | null>(null);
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
  let searchInput = $state<HTMLInputElement | null>(null);
  let listController: AbortController | null = null;
  let detailController: AbortController | null = null;
  let pollController: AbortController | null = null;
  let retryController: AbortController | null = null;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let copyResetTimer: ReturnType<typeof setTimeout> | null = null;
  let requestId = 0;
  let copyAttempt = 0;
  let disposed = false;
  let detailRequestId = 0;
  let retryRequestId = 0;
  let pollGeneration = 0;

  const LIBRARY_POLL_INTERVAL_MS = 2_000;
  const READER_HISTORY_KEY = 'locusLibraryReader';
  const MAX_CONFIRM_TITLE_CHARS = 48;

  onMount(() => {
    const listOnlyMedia = window.matchMedia('(max-width: 1199px)');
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
      invalidateListRequest();
      detailController?.abort();
      cancelRetry();
      stopPolling();
      copyAttempt += 1;
      if (copyResetTimer) clearTimeout(copyResetTimer);
      if (searchTimer) clearTimeout(searchTimer);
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
    onFocusItemHandled?.();
    const existing = items.find((entry) => entry.uid === targetUid);
    if (existing) {
      void openDetail(existing);
      return;
    }
    void getLibraryItem(targetUid)
      .then((found) => {
        if (!disposed) void openDetail(found);
      })
      .catch(() => {
        // Ignore stale or missing focus target.
      });
  });

  async function loadItems(load: ListLoad, lastPage = Math.max(1, page)): Promise<boolean> {
    if (disposed) return false;
    if (load === 'append' && (loading || loadingMore || page === 0)) return false;
    const continuation =
      load === 'append' || load === 'refresh'
        ? pageElement?.querySelector('[data-list-continuation]')
        : null;
    const id = ++requestId;
    listController?.abort();
    const { signal } = (listController = new AbortController());
    loading = load !== 'append';
    loadingMore = load === 'append';
    loadError = null;
    if (load === 'reset') continuationError = null;

    const fetchPage = (nextPage: number) =>
      listLibraryItems(
        {
          page: nextPage,
          pageSize: 30,
          q: query,
          status,
          tag: tag || undefined,
          read: view === 'unread' ? false : undefined,
          starred: view === 'starred' ? true : undefined,
        },
        signal,
      );
    try {
      const response =
        load === 'refresh'
          ? await fetchLoadedPages(lastPage, fetchPage, signal)
          : await fetchPage(load === 'reset' ? 1 : page + 1);
      if (id !== requestId || signal.aborted) return false;

      continuationError = null;
      const restoreScroll = load === 'refresh' ? captureListScroll(pageElement) : undefined;
      const nextFocusUid =
        continuation === document.activeElement
          ? response.items.find((item) => !items.some((visible) => visible.uid === item.uid))?.uid
          : undefined;
      const result = load === 'append' ? mergePageItems(items, response.items) : response.items;
      items = result;
      page = response.page;
      total = response.total;
      if (selectedUid) {
        const visible = items.find((item) => item.uid === selectedUid);
        if (!visible) closeDetail(false);
        else if (!detailLoading) {
          selectedItem = {
            ...visible,
            captures: selectedItem?.uid === visible.uid ? selectedItem.captures : visible.captures,
          };
          startPolling(visible);
        }
      }
      if (restoreScroll) {
        await tick();
        if (id === requestId && !signal.aborted) restoreScroll();
      }
      if (continuation && nextFocusUid && id === requestId && !signal.aborted) {
        await focusAppendedRow(pageElement, continuation, nextFocusUid);
      }
      return id === requestId && !signal.aborted;
    } catch (cause) {
      if (id === requestId && !signal.aborted) {
        const message = $t.error(cause, 'Unable to load the Library.');
        if (load === 'reset' || page === 0) loadError = message;
        else continuationError = { load, message, lastPage };
      }
      return false;
    } finally {
      if (id === requestId) {
        loading = false;
        loadingMore = false;
      }
    }
  }

  async function handleCreate(payload: CreateLibraryItemRequest): Promise<LibraryItem> {
    invalidateListRequest();
    operationError = null;
    actionStatus = null;
    try {
      const item = await createLibraryItem(payload);
      const alreadyVisible = items.some((entry) => entry.uid === item.uid);
      if (matchesFilters(item) && matchesQuery(item)) {
        items = [item, ...items.filter((entry) => entry.uid !== item.uid)];
        if (!alreadyVisible) total += 1;
      }
      selectedUid = item.uid;
      selectedItem = item;
      detailError = null;
      detailPollingError = null;
      detailProcessingError = null;
      startPolling(item);
      actionStatus = $t('Link saved to Library.');
      void loadItems('refresh');
      return item;
    } catch (cause) {
      void loadItems('refresh');
      throw cause;
    }
  }

  function handleSearch(event: Event): void {
    query = (event.currentTarget as HTMLInputElement).value;
    if (searchTimer) clearTimeout(searchTimer);
    clearVisibleResults();
    searchTimer = setTimeout(() => {
      searchTimer = null;
      void loadItems('reset');
    }, 250);
  }

  function refreshFilters(): void {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = null;
    void closeDetail(false);
    clearVisibleResults();
    void loadItems('reset');
  }

  function selectView(next: string): void {
    if (!next || next === view) return;
    view = next as LibraryView;
    refreshFilters();
  }

  function applyFilters(event: SubmitEvent): void {
    event.preventDefault();
    status = draftStatus;
    tag = draftTag.trim().replace(/^#/, '').toLocaleLowerCase();
    filterOpen = false;
    refreshFilters();
  }

  function clearFilters(): void {
    status = 'ACTIVE';
    view = 'all';
    tag = '';
    query = '';
    filterOpen = false;
    if (searchInput) searchInput.value = '';
    refreshFilters();
  }

  function matchesFilters(item: LibraryItem): boolean {
    return (
      item.status === status &&
      (view !== 'unread' || !item.readAt) &&
      (view !== 'starred' || item.starred) &&
      (!tag || item.tags.includes(tag))
    );
  }

  function clearVisibleResults(): void {
    invalidateListRequest();
    items = [];
    page = 0;
    total = 0;
    loading = true;
    loadError = null;
    continuationError = null;
  }

  async function openDetail(item: LibraryItem): Promise<void> {
    if (retryingUid && retryingUid !== item.uid) cancelRetry();
    const id = ++detailRequestId;
    detailController?.abort();
    detailController = new AbortController();
    selectedUid = item.uid;
    selectedItem = item;
    detailLoading = true;
    detailError = null;
    detailPollingError = null;
    detailProcessingError = null;
    stopPolling();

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
    detailRequestId += 1;
    detailController?.abort();
    detailController = null;
    cancelRetry();
    stopPolling();
    selectedUid = null;
    selectedItem = null;
    detailLoading = false;
    detailError = null;
    detailPollingError = null;
    detailProcessingError = null;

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

  async function retryCapture(item: LibraryItem): Promise<void> {
    if (retryingUid === item.uid) return;
    cancelRetry();
    const id = ++retryRequestId;
    const controller = new AbortController();
    retryController = controller;
    retryingUid = item.uid;
    detailProcessingError = null;
    operationError = null;
    actionStatus = null;

    try {
      const updated = await retryLibraryItem(item.uid, controller.signal);
      if (id !== retryRequestId || selectedUid !== item.uid) return;
      replaceItem(updated);
      startPolling(updated);
      actionStatus = $t('Content capture queued.');
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      if (id === retryRequestId && selectedUid === item.uid) {
        detailProcessingError = $t.error(cause, 'Unable to retry content capture.');
      }
    } finally {
      if (id === retryRequestId) {
        retryController = null;
        retryingUid = null;
      }
    }
  }

  function cancelRetry(): void {
    retryRequestId += 1;
    retryController?.abort();
    retryController = null;
    retryingUid = null;
  }

  function startPolling(item: LibraryItem | null): void {
    stopPolling();
    if (
      !item ||
      (item.processingStatus !== 'PENDING' && item.refreshStatus !== 'PENDING') ||
      selectedUid !== item.uid
    )
      return;
    const generation = pollGeneration;
    schedulePoll(item.uid, generation);
  }

  function schedulePoll(uid: string, generation: number): void {
    if (generation !== pollGeneration || selectedUid !== uid) return;
    pollTimer = setTimeout(() => {
      pollTimer = null;
      void pollItem(uid, generation);
    }, LIBRARY_POLL_INTERVAL_MS);
  }

  async function pollItem(uid: string, generation: number): Promise<void> {
    if (generation !== pollGeneration || selectedUid !== uid) return;
    const controller = new AbortController();
    pollController = controller;

    try {
      const updated = await getLibraryItem(uid, controller.signal);
      if (generation !== pollGeneration || selectedUid !== uid) return;
      replaceItem(updated);
      detailPollingError = null;
      if (updated.processingStatus === 'PENDING' || updated.refreshStatus === 'PENDING') {
        schedulePoll(uid, generation);
      }
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      if (generation !== pollGeneration || selectedUid !== uid) return;
      detailPollingError = $t.error(cause, 'Unable to refresh content capture status.');
      schedulePoll(uid, generation);
    } finally {
      if (pollController === controller) pollController = null;
    }
  }

  function stopPolling(): void {
    pollGeneration += 1;
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = null;
    pollController?.abort();
    pollController = null;
  }

  function openReader(item: LibraryItem, immersive = false, navigate = true): void {
    if (!immersive && (item.processingStatus !== 'READY' || !item.contentAvailable)) return;
    detailRequestId += 1;
    detailController?.abort();
    detailController = null;
    detailLoading = false;
    if (item.processingStatus === 'PENDING' || item.refreshStatus === 'PENDING') startPolling(item);
    else stopPolling();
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
      stopPolling();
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
    const index = items.findIndex((entry) => entry.uid === item.uid);
    const wasVisible = index !== -1;
    const focusSnapshot = inReader ? null : captureListFocus(pageElement, item.uid);
    invalidateListRequest();
    if (!inReader) {
      items = items.filter((entry) => entry.uid !== item.uid);
      if (wasVisible) total = Math.max(0, total - 1);
      if (selectedUid === item.uid) await closeDetail(false);
    }
    markBusy(item.uid, true);
    operationError = null;
    actionStatus = null;
    if (focusSnapshot) await restoreListFocus(pageElement, focusSnapshot);

    try {
      const updated = await updateLibraryItem(item.uid, { status: nextStatus });
      if (inReader) {
        if (matchesFilters(updated)) {
          replaceItem(updated);
        } else {
          items = items.filter((entry) => entry.uid !== item.uid);
          if (wasVisible) total = Math.max(0, total - 1);
        }
        if (nextStatus === 'ARCHIVED') leaveReader();
        else if (readerItem?.uid === item.uid) readerItem = updated;
      }
      actionStatus =
        nextStatus === 'ARCHIVED' ? $t('Library item archived.') : $t('Library item restored.');
      void loadItems('refresh');
    } catch (cause) {
      if (!inReader && matchesFilters(item) && !items.some((entry) => entry.uid === item.uid)) {
        const restored = [...items];
        restored.splice(Math.max(0, index), 0, item);
        items = restored;
        total += 1;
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
      const wasVisible = items.some((entry) => entry.uid === item.uid);
      items = items.filter((entry) => entry.uid !== item.uid);
      if (wasVisible) total = Math.max(0, total - 1);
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
      replaceItem(updated);
      actionStatus = successMessage;
      if (!matchesFilters(updated)) {
        const wasVisible = items.some((entry) => entry.uid === updated.uid);
        items = items.filter((entry) => entry.uid !== updated.uid);
        if (wasVisible) total = Math.max(0, total - 1);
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
    items = items.map((entry) => (entry.uid === item.uid ? item : entry));
    if (selectedUid === item.uid) selectedItem = item;
    if (readerItem?.uid === item.uid) readerItem = item;
  }

  function matchesQuery(item: LibraryItem): boolean {
    const normalized = query.trim().toLocaleLowerCase();
    return (
      !normalized ||
      [item.title, item.siteName, item.originalUrl, ...item.tags]
        .filter((value): value is string => Boolean(value))
        .some((value) => value.toLocaleLowerCase().includes(normalized))
    );
  }

  function markBusy(uid: string, busy: boolean): void {
    const next = new Set(busyUids);
    if (busy) next.add(uid);
    else next.delete(uid);
    busyUids = next;
  }

  function invalidateListRequest(): void {
    requestId += 1;
    listController?.abort();
    listController = null;
    loading = false;
    loadingMore = false;
  }

  function handleWindowKeydown(event: KeyboardEvent): void {
    if (readerItem) return;
    if (!selectedUid || event.defaultPrevented) return;
    if (document.querySelector('dialog[open]')) return;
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
  <LibraryReader
    {actionStatus}
    busy={busyUids.has(readerItem.uid) || retryingUid === readerItem.uid}
    item={readerItem}
    onAcceptRefresh={(item) => resolveRefreshCandidate(item, true)}
    onBack={leaveReader}
    onDelete={requestDelete}
    onDiscardRefresh={(item) => resolveRefreshCandidate(item, false)}
    onRetry={retryCapture}
    onToggleArchive={toggleArchive}
    onToggleRead={toggleRead}
    {operationError}
    timeZone={session.workspace.timezone}
  />
{/if}

<div
  bind:this={pageElement}
  class={['library-page', { 'detail-open': Boolean(selectedUid) }]}
  hidden={Boolean(readerItem || articleUid)}
  inert={Boolean(readerItem || articleUid)}
>
  <div class="library-primary">
    <header class="page-header library-header">
      <h1 id="library-title" class="max-md:sr-only">{$t('Library')}</h1>
      <div class="library-toolbar">
        <SearchField
          label={$t('Search links')}
          placeholder={$t('Search links')}
          value={query}
          oninput={handleSearch}
          bind:ref={searchInput}
          fullWidth
        />
        <LibraryCaptureForm onCreate={handleCreate} />
      </div>
    </header>

    <section aria-labelledby="library-title" class="library-index">
      <div class="library-filters">
        <ToggleGroup.Root
          aria-label={$t('Library view')}
          type="single"
          value={view}
          onValueChange={selectView}
          size="sm"
          spacing={1}
        >
          <ToggleGroup.Item value="all">{$t('All')}</ToggleGroup.Item>
          <ToggleGroup.Item value="unread">{$t('Unread')}</ToggleGroup.Item>
          <ToggleGroup.Item value="starred">{$t('Starred')}</ToggleGroup.Item>
        </ToggleGroup.Root>
        <Popover.Root
          bind:open={filterOpen}
          onOpenChange={(open) => {
            if (open) {
              draftTag = tag;
              draftStatus = status;
            }
          }}
        >
          <Popover.Trigger>
            {#snippet child({ props })}
              <Button
                {...props}
                aria-label={filterLabel
                  ? $t('Filters: {filters}', { filters: filterLabel })
                  : $t('Filter Library')}
                title={filterLabel || $t('Filters')}
                size="icon-sm"
                variant={filterLabel ? 'secondary' : 'ghost'}
              >
                <ListFilter />
              </Button>
            {/snippet}
          </Popover.Trigger>
          <Popover.Content align="end" class="w-[min(20rem,calc(100vw-2rem))]">
            <Popover.Header><Popover.Title>{$t('Filters')}</Popover.Title></Popover.Header>
            <form onsubmit={applyFilters} class="mt-3">
              <Field.Group>
                <Field.Field>
                  <Field.Label id="library-status-label">{$t('Status')}</Field.Label>
                  <ToggleGroup.Root
                    aria-labelledby="library-status-label"
                    type="single"
                    value={draftStatus}
                    onValueChange={(value) => {
                      if (value) draftStatus = value as LibraryItemStatus;
                    }}
                    size="sm"
                    variant="outline"
                  >
                    <ToggleGroup.Item value="ACTIVE">{$t('Active')}</ToggleGroup.Item>
                    <ToggleGroup.Item value="ARCHIVED">{$t('Archived')}</ToggleGroup.Item>
                  </ToggleGroup.Root>
                </Field.Field>
                <Field.Field>
                  <Field.Label for="library-tag-filter">{$t('Tag')}</Field.Label>
                  <Input
                    id="library-tag-filter"
                    bind:value={draftTag}
                    placeholder={$t('Any tag')}
                    autocomplete="off"
                  />
                  {#if availableTags.length > 0}
                    <div class="mt-2 grid gap-1.5">
                      <p class="text-[11px] font-medium text-muted-foreground">
                        {$t('Suggested tags')}
                      </p>
                      <div class="flex flex-wrap gap-1.5">
                        {#each availableTags as suggestedTag (suggestedTag)}
                          {const normalizedDraft = $derived(
                            draftTag.trim().replace(/^#/, '').toLocaleLowerCase(),
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant={normalizedDraft === suggestedTag ? 'secondary' : 'outline'}
                            class="h-6 rounded-full px-2 font-mono text-[11px] font-normal"
                            onclick={() =>
                              (draftTag = normalizedDraft === suggestedTag ? '' : suggestedTag)}
                          >
                            #{suggestedTag}
                          </Button>
                        {/each}
                      </div>
                    </div>
                  {/if}
                </Field.Field>
                <Field.Field orientation="horizontal" class="justify-end">
                  <Button onclick={clearFilters} size="sm" variant="ghost">{$t('Reset')}</Button>
                  <Button type="submit" size="sm">{$t('Apply')}</Button>
                </Field.Field>
              </Field.Group>
            </form>
          </Popover.Content>
        </Popover.Root>
      </div>
      {#if filterLabel}
        <p class="active-filter-label" title={filterLabel}>{filterLabel}</p>
      {/if}

      <span aria-live="polite" class="sr-only" data-library-count
        >{$t(total === 1 ? '{count} item in this view.' : '{count} items in this view.', {
          count: total,
        }) + (loading && items.length > 0 ? ` ${$t('Updating.')}` : '')}</span
      >

      {#if operationError}<StatusMessage tone="error">{operationError}</StatusMessage>{/if}
      <div aria-atomic="true" aria-live="polite" class="sr-only" data-action-status role="status">
        {actionStatus ?? ''}
      </div>

      <div aria-busy={loading || loadingMore} class="library-results">
        {#if loading && items.length === 0}
          <div aria-live="polite" class="loading-state flex items-center justify-center gap-2">
            <Spinner />
            {$t('Loading Library…')}
          </div>
        {:else if loadError}
          <Empty.Root>
            <Empty.Header>
              <Empty.Title>{$t('Library unavailable')}</Empty.Title>
              <Empty.Description>{loadError}</Empty.Description>
            </Empty.Header>
            <Empty.Content>
              <Button onclick={() => void loadItems('reset')} variant="secondary"
                >{$t('Try again')}</Button
              >
            </Empty.Content>
          </Empty.Root>
        {:else if items.length === 0}
          <Empty.Root>
            <Empty.Header>
              <Empty.Title>
                {query || tag || view !== 'all'
                  ? $t('No saved items found')
                  : status === 'ARCHIVED'
                    ? $t('No archived items')
                    : $t('Save your first link')}
              </Empty.Title>
              <Empty.Description>
                {query || tag || view !== 'all'
                  ? $t('Try another keyword or filter.')
                  : status === 'ARCHIVED'
                    ? $t('Archived links will remain available here.')
                    : $t('Use Add link to save an article URL.')}
              </Empty.Description>
            </Empty.Header>
            {#if query || tag || view !== 'all' || status === 'ARCHIVED'}
              <Empty.Content>
                <Button onclick={clearFilters} variant="secondary">{$t('Reset filters')}</Button>
              </Empty.Content>
            {/if}
          </Empty.Root>
        {:else}
          <ol aria-label={$t('Library items')} class="library-list">
            {#each items as item (item.uid)}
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
          error={continuationError}
          hasMore={page > 0 && !loadError && items.length < total}
          {loading}
          {loadingMore}
          label={$t('Load more')}
          onLoad={loadItems}
        />
      </div>
    </section>
  </div>

  <aside aria-label={$t('Library article preview')} class="library-detail">
    {#if selectedItem && !readerItem}
      {#key selectedItem.uid}
        <LibraryReader
          {actionStatus}
          busy={detailLoading || busyUids.has(selectedItem.uid) || retryingUid === selectedItem.uid}
          item={selectedItem}
          mode="preview"
          onAcceptRefresh={(item) => resolveRefreshCandidate(item, true)}
          onBack={closeDetail}
          onDelete={requestDelete}
          onDiscardRefresh={(item) => resolveRefreshCandidate(item, false)}
          onExpand={() => openReader(selectedItem!)}
          onRetry={retryCapture}
          onToggleArchive={toggleArchive}
          onToggleRead={toggleRead}
          operationError={operationError ||
            detailError ||
            detailPollingError ||
            detailProcessingError}
          timeZone={session.workspace.timezone}
        />
      {/key}
    {:else}
      <div class="empty-preview">
        <Empty.Root>
          <Empty.Header>
            <Empty.Media variant="icon">
              <BookOpen />
            </Empty.Media>
            <Empty.Title>{$t('Select an article to read')}</Empty.Title>
            <Empty.Description>
              {$t('Choose an item from your list or save a new link.')}
            </Empty.Description>
          </Empty.Header>
          {#if items.length > 0}
            <Empty.Content>
              <p class="empty-preview-counts">
                <span>{$t('{count} unread', { count: unreadCount })}</span>
                <span aria-hidden="true">·</span>
                <span>{$t('{count} starred', { count: starredCount })}</span>
              </p>
            </Empty.Content>
          {/if}
        </Empty.Root>
      </div>
    {/if}
  </aside>
</div>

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
    min-height: 100%;
    grid-template-columns: minmax(320px, 384px) minmax(0, 1fr);
  }

  .library-primary {
    min-width: 0;
    padding: 16px 12px 24px 18px;
    background: var(--background);
    border-right: 1px solid var(--border);
  }

  .library-header {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    row-gap: 16px;
    margin-bottom: 12px;
  }

  .library-toolbar {
    min-width: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px;
    align-items: center;
  }

  .library-filters {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 8px;
  }

  .library-filters :global([data-slot='toggle-group-item']) {
    height: 24px;
  }

  .active-filter-label {
    margin: 0 0 8px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--muted-foreground);
    font-size: 12px;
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
    background: color-mix(in oklab, var(--muted) 55%, transparent);
  }

  .library-list li.selected {
    background: var(--muted);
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
    overflow-wrap: anywhere;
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

  @media (prefers-reduced-motion: reduce) {
    .item-copy-status {
      transition-duration: 0.01ms;
    }
  }

  .library-detail {
    position: sticky;
    top: 0;
    min-width: 0;
    height: 100dvh;
    max-height: 100dvh;
    overflow: auto;
    background: var(--card);
    scrollbar-width: thin;
  }

  .empty-preview {
    display: grid;
    min-height: 100%;
    place-items: center;
    padding: 32px;
  }

  .empty-preview-counts {
    display: flex;
    gap: 8px;
    align-items: center;
    margin: 0;
    color: var(--muted-foreground);
    font-family: var(--font-mono);
    font-size: 12px;
  }

  @media (max-width: 1199px) {
    .library-page {
      display: block;
      width: min(100%, var(--page-width));
      padding: 20px 24px 32px;
      margin-inline: auto;
    }

    .library-primary {
      padding: 0;
      border-right: 0;
    }

    .library-detail {
      display: none;
    }
  }

  @media (max-width: 767px) {
    .library-filters :global([data-slot='toggle-group-item']) {
      position: relative;
      height: 28px;
      min-height: 28px;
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
