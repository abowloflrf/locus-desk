import { onMount, tick, untrack } from 'svelte';
import { get } from 'svelte/store';
import { getLocale } from './locale';
import { deleteNote, listNotes, updateNote } from './api/notes';
import type { Note, SessionInfo } from './api/types';
import { provideMemoDrafts } from './memo-drafts';
import { restoreMemoListPosition, type MemoListView } from './memo-view';
import {
  captureListFocus,
  captureListScroll,
  focusAppendedRow,
  restoreListFocus,
  type ListFocusSnapshot,
} from './utils/focus';

import {
  fetchLoadedPages,
  mergePageItems,
  type ListContinuationError,
  type ListLoad,
} from './utils/pagination';

export function createMemoList(options: {
  session: () => SessionInfo;
  view: () => MemoListView | undefined;
  archived: boolean;
  filter: () => string;
  refreshTags?: () => Promise<void>;
}) {
  const { t } = getLocale();
  const { archived, refreshTags } = options;
  const drafts = provideMemoDrafts(options.session);
  const list = $state({
    notes: [] as Note[],
    page: 0,
    total: 0,
    loading: true,
    loadingMore: false,
    loadError: null as string | null,
    continuationError: null as ListContinuationError | null,
    operationError: null as string | null,
    actionStatus: null as string | null,
    busyUids: new Set<string>(),
    pendingDelete: null as Note | null,
    deleteBusy: false,
    deleteError: null as string | null,
    pageElement: undefined as HTMLElement | undefined,
    resumeEditUid: untrack(() => options.view()?.resumeEditUid),
  });
  let activeController: AbortController | null = null;
  let deleteFocusSnapshot: ListFocusSnapshot | null = null;
  let requestId = 0;
  let disposed = false;

  onMount(() => {
    const view = options.view();
    if (view) view.resumeEditUid = undefined;
    const restoring = restoreMemoList(view?.pages ?? 1, view?.scrollTop ?? 0).finally(() => {
      list.resumeEditUid = undefined;
    });
    void refreshTags?.();
    const refreshAfterFocusSave = () =>
      void restoring.then(() => {
        if (disposed) return;
        void refreshTags?.();
        void loadPage('refresh');
      });
    window.addEventListener('locus:memos-changed', refreshAfterFocusSave);
    return () => {
      window.removeEventListener('locus:memos-changed', refreshAfterFocusSave);
      disposed = true;
      invalidateListRequest();
    };
  });

  function matchesCurrentFilter(note: Note) {
    const value = options.filter();
    if (!archived) return !value || note.tags.includes(value);
    return note.content.toLocaleLowerCase().includes(value.trim().toLocaleLowerCase());
  }

  function sorted(items: Note[]) {
    return [...items].sort((left, right) => {
      if (!archived && left.pinned !== right.pinned) return left.pinned ? -1 : 1;
      return right.createdAt.localeCompare(left.createdAt);
    });
  }

  function removeVisible(uid: string) {
    const index = list.notes.findIndex((note) => note.uid === uid);
    if (index === -1) return false;
    list.notes.splice(index, 1);
    list.total = Math.max(0, list.total - 1);
    return true;
  }

  async function restoreMemoList(pages: number, scrollTop: number): Promise<void> {
    if (!(await loadPage('reset'))) return;
    if (pages > list.page && !(await loadPage('refresh', pages))) return;
    const id = requestId;
    await tick();
    if (id !== requestId) return;
    restoreMemoListPosition(list.pageElement, scrollTop, options.view());
  }

  async function loadPage(load: ListLoad, lastPage = Math.max(1, list.page)): Promise<boolean> {
    if (disposed) return false;
    if (load === 'append' && (list.loading || list.loadingMore || list.page === 0)) return false;
    const continuation =
      load === 'append' || load === 'refresh'
        ? list.pageElement?.querySelector('[data-list-continuation]')
        : null;
    const id = ++requestId;
    activeController?.abort();
    const { signal } = (activeController = new AbortController());
    list.loading = load !== 'append';
    list.loadingMore = load === 'append';
    list.loadError = null;
    if (load === 'reset') list.continuationError = null;

    const filter = archived
      ? { status: 'ARCHIVED' as const, q: options.filter() }
      : { status: 'ACTIVE' as const, tag: options.filter() };
    const fetchPage = (nextPage: number) =>
      listNotes({ page: nextPage, pageSize: 30, ...filter }, signal);
    try {
      const response =
        load === 'refresh'
          ? await fetchLoadedPages(lastPage, fetchPage, signal)
          : await fetchPage(load === 'reset' ? 1 : list.page + 1);
      if (id !== requestId || signal.aborted) return false;

      list.continuationError = null;
      const restoreScroll = load === 'refresh' ? captureListScroll(list.pageElement) : undefined;
      const nextFocusUid =
        continuation === document.activeElement
          ? response.items.find((item) => !list.notes.some((visible) => visible.uid === item.uid))
              ?.uid
          : undefined;
      const result =
        load === 'append' ? mergePageItems(list.notes, response.items) : response.items;
      list.notes = archived ? result : sorted(result);
      list.page = response.page;
      list.total = response.total;
      const listView = options.view();
      if (listView) listView.pages = list.page;
      if (restoreScroll) {
        await tick();
        if (id === requestId && !signal.aborted) restoreScroll();
      }
      if (continuation && nextFocusUid && id === requestId && !signal.aborted) {
        await focusAppendedRow(list.pageElement, continuation, nextFocusUid);
      }
      return id === requestId && !signal.aborted;
    } catch (cause) {
      if (id === requestId && !signal.aborted) {
        const message = get(t).error(
          cause,
          archived ? 'Unable to load the archive.' : 'Unable to load memos.',
        );
        if (load === 'reset' || list.page === 0) list.loadError = message;
        else list.continuationError = { load, message, lastPage };
      }
      return false;
    } finally {
      if (id === requestId) {
        list.loading = false;
        list.loadingMore = false;
      }
    }
  }

  async function handleSave(note: Note, content: string): Promise<void> {
    const focusSnapshot = captureListFocus(list.pageElement, note.uid);
    invalidateListRequest();
    markBusy(note.uid, true);
    list.operationError = null;
    list.actionStatus = null;
    try {
      const updated = await updateNote(note.uid, { content });
      if (matchesCurrentFilter(updated)) {
        list.notes = list.notes.map((item) => (item.uid === updated.uid ? updated : item));
      } else if (removeVisible(updated.uid)) {
        list.actionStatus = get(t)('Memo updated and removed from the current view.');
        await restoreListFocus(list.pageElement, focusSnapshot);
      }
      void refreshTags?.();
    } catch (cause) {
      list.operationError = get(t).error(cause, 'Unable to save the memo.');
      throw cause;
    } finally {
      void loadPage('refresh');
      markBusy(note.uid, false);
    }
  }

  async function toggleArchive(note: Note): Promise<void> {
    const focusSnapshot = captureListFocus(list.pageElement, note.uid);
    invalidateListRequest();
    list.actionStatus = null;
    removeVisible(note.uid);
    markBusy(note.uid, true);
    list.operationError = null;
    await restoreListFocus(list.pageElement, focusSnapshot);

    try {
      await updateNote(note.uid, { status: archived ? 'ACTIVE' : 'ARCHIVED' });
      removeVisible(note.uid);
      list.actionStatus = get(t)(archived ? 'Memo restored.' : 'Memo archived.');
      void refreshTags?.();
    } catch (cause) {
      if (matchesCurrentFilter(note) && !list.notes.some((item) => item.uid === note.uid)) {
        list.notes = sorted([note, ...list.notes]);
        list.total += 1;
      }
      list.operationError = get(t).error(
        cause,
        archived ? 'Unable to restore the memo.' : 'Unable to archive the memo.',
      );
    } finally {
      void loadPage('refresh');
      markBusy(note.uid, false);
    }
  }

  async function confirmDelete(): Promise<void> {
    if (!list.pendingDelete) return;
    const note = list.pendingDelete;
    invalidateListRequest();
    list.deleteBusy = true;
    list.deleteError = null;
    try {
      await deleteNote(note.uid);
      drafts.write(note.uid, null);
      removeVisible(note.uid);
      list.pendingDelete = null;
      list.deleteError = null;
      list.actionStatus = get(t)('Memo deleted.');
      void refreshTags?.();
    } catch (cause) {
      list.deleteError = get(t).error(cause, 'Unable to delete the memo.');
    } finally {
      void loadPage('refresh');
      list.deleteBusy = false;
    }
  }

  function requestDelete(note: Note): void {
    deleteFocusSnapshot = captureListFocus(list.pageElement, note.uid);
    list.deleteError = null;
    list.actionStatus = null;
    list.pendingDelete = note;
  }

  function cancelDelete(): void {
    deleteFocusSnapshot = null;
    list.deleteError = null;
    list.pendingDelete = null;
  }

  async function focusAfterDelete(): Promise<void> {
    const snapshot = deleteFocusSnapshot;
    deleteFocusSnapshot = null;
    if (snapshot) await restoreListFocus(list.pageElement, snapshot);
    else document.getElementById('main-content')?.focus();
  }

  function markBusy(uid: string, busy: boolean): void {
    const next = new Set(list.busyUids);
    if (busy) next.add(uid);
    else next.delete(uid);
    list.busyUids = next;
  }

  function resetPagination(): void {
    list.page = 0;
    list.continuationError = null;
    const listView = options.view();
    if (listView) listView.pages = 1;
  }

  function invalidateListRequest(): void {
    requestId += 1;
    activeController?.abort();
    activeController = null;
    list.loading = false;
    list.loadingMore = false;
  }
  return {
    list,
    loadPage,
    resetPagination,
    invalidateListRequest,
    markBusy,
    matchesCurrentFilter,
    sorted,
    handleSave,
    toggleArchive,
    confirmDelete,
    requestDelete,
    cancelDelete,
    focusAfterDelete,
  };
}
