import { onDestroy, tick } from 'svelte';
import { get } from 'svelte/store';
import { getLocale } from './locale';
import { listLibraryItems } from './api/library';
import type { LibraryItem } from './api/types';
import type { LibraryFilters as Filters } from './components/LibraryFilters.svelte';
import { captureListScroll, focusAppendedRow } from './utils/focus';
import {
  fetchLoadedPages,
  mergePageItems,
  type ListContinuationError,
  type ListLoad,
} from './utils/pagination';

export function createLibraryList(options: {
  root: () => HTMLElement | undefined;
  onLoaded: () => void;
  onFilterChange: () => void;
}) {
  const { t } = getLocale();
  const filters: Filters = { view: 'all', status: 'ACTIVE', tag: '' };
  const list = $state({
    ...filters,
    query: '',
    items: [] as LibraryItem[],
    page: 0,
    total: 0,
    loading: true,
    loadingMore: false,
    loadError: null as string | null,
    continuationError: null as ListContinuationError | null,
    searchInput: null as HTMLInputElement | null,
  });
  let listController: AbortController | null = null;
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  onDestroy(() => {
    disposed = true;
    invalidateListRequest();
    if (searchTimer) clearTimeout(searchTimer);
  });

  function removeItem(uid: string) {
    const index = list.items.findIndex((entry) => entry.uid === uid);
    if (index === -1) return false;
    list.items.splice(index, 1);
    list.total = Math.max(0, list.total - 1);
    return true;
  }

  async function loadItems(load: ListLoad, lastPage = Math.max(1, list.page)): Promise<boolean> {
    if (disposed) return false;
    if (load === 'append' && (list.loading || list.loadingMore || list.page === 0)) return false;
    const pageElement = options.root();
    const continuation =
      load === 'append' || load === 'refresh'
        ? pageElement?.querySelector('[data-list-continuation]')
        : null;
    listController?.abort();
    const { signal } = (listController = new AbortController());
    list.loading = load !== 'append';
    list.loadingMore = load === 'append';
    list.loadError = null;
    if (load === 'reset') list.continuationError = null;

    const { query, status, tag, view } = list;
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
          : await fetchPage(load === 'reset' ? 1 : list.page + 1);
      if (signal.aborted) return false;

      list.continuationError = null;
      const restoreScroll = load === 'refresh' ? captureListScroll(pageElement) : undefined;
      const nextFocusUid =
        continuation === document.activeElement
          ? response.items.find((item) => !list.items.some((visible) => visible.uid === item.uid))
              ?.uid
          : undefined;
      const result =
        load === 'append' ? mergePageItems(list.items, response.items) : response.items;
      list.items = result;
      list.page = response.page;
      list.total = response.total;
      options.onLoaded();
      if (restoreScroll) {
        await tick();
        if (!signal.aborted) restoreScroll();
      }
      if (continuation && nextFocusUid && !signal.aborted) {
        await focusAppendedRow(pageElement, continuation, nextFocusUid);
      }
      return !signal.aborted;
    } catch (cause) {
      if (!signal.aborted) {
        const message = get(t).error(cause, 'Unable to load the Library.');
        if (load === 'reset' || list.page === 0) list.loadError = message;
        else list.continuationError = { load, message, lastPage };
      }
      return false;
    } finally {
      if (!signal.aborted) {
        listController = null;
        list.loading = false;
        list.loadingMore = false;
      }
    }
  }

  function handleSearch(event: Event): void {
    list.query = (event.currentTarget as HTMLInputElement).value;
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
    options.onFilterChange();
    clearVisibleResults();
    void loadItems('reset');
  }

  function applyFilters(next: Filters): void {
    Object.assign(list, next);
    refreshFilters();
  }

  function clearFilters(): void {
    Object.assign(list, filters);
    list.query = '';
    if (list.searchInput) list.searchInput.value = '';
    refreshFilters();
  }

  function matchesFilters(item: LibraryItem): boolean {
    return (
      item.status === list.status &&
      (list.view !== 'unread' || !item.readAt) &&
      (list.view !== 'starred' || item.starred) &&
      (!list.tag || item.tags.includes(list.tag))
    );
  }

  function clearVisibleResults(): void {
    invalidateListRequest();
    list.items = [];
    list.page = 0;
    list.total = 0;
    list.loading = true;
    list.loadError = null;
    list.continuationError = null;
  }

  function matchesQuery(item: LibraryItem): boolean {
    const normalized = list.query.trim().toLocaleLowerCase();
    return (
      !normalized ||
      [item.title, item.siteName, item.originalUrl, ...item.tags]
        .filter((value): value is string => Boolean(value))
        .some((value) => value.toLocaleLowerCase().includes(normalized))
    );
  }

  function invalidateListRequest(): void {
    listController?.abort();
    listController = null;
    list.loading = false;
    list.loadingMore = false;
  }

  return {
    list,
    loadItems,
    invalidateListRequest,
    handleSearch,
    applyFilters,
    clearFilters,
    matchesFilters,
    matchesQuery,
    removeItem,
  };
}
