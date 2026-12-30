import { untrack } from 'svelte';
import { get } from 'svelte/store';
import { getLocale } from './locale';
import { mergePageItems } from './utils/pagination';
import { listLibraryItems } from './api/library';
import { listNotes } from './api/notes';
import { listTasks } from './api/tasks';
import type { LibraryItem, Note, Task } from './api/types';

const PAGE_SIZE = 20;
const LIBRARY_PAGE_SIZE = 5;
const TASK_RESULT_LIMIT = 5;
const SEARCH_DELAY = 250;

type Phase = 'idle' | 'searching' | 'loading-more' | 'ready' | 'error';

function emptyResults() {
  return {
    notes: [] as Note[],
    tasks: [] as Task[],
    libraryItems: [] as LibraryItem[],
    total: 0,
    page: 0,
    resultQuery: '',
    phase: 'idle' as Phase,
    error: null as string | null,
    appendError: null as string | null,
  };
}

export function createPaletteSearch(
  isOpen: () => boolean,
  getQuery: () => string,
  hasCommands: () => boolean,
) {
  const { t } = getLocale();
  const results = $state(emptyResults());
  const trimmed = $derived(getQuery().trim());
  const hasMore = $derived(results.notes.length > 0 && results.notes.length < results.total);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | null = null;
  let active = false;

  $effect(() => {
    if (!isOpen()) return;
    active = true;
    untrack(schedule);
    return () => {
      active = false;
      cancel();
    };
  });

  function cancel() {
    clearTimeout(timer);
    timer = undefined;
    controller?.abort();
    controller = null;
  }

  function schedule() {
    cancel();
    if (!trimmed) {
      Object.assign(results, emptyResults());
      return;
    }
    results.phase = 'searching';
    results.appendError = null;
    timer = setTimeout(() => void search(1), SEARCH_DELAY);
  }

  function loadMore() {
    if (
      results.phase !== 'ready' ||
      results.appendError ||
      !hasMore ||
      trimmed !== results.resultQuery
    )
      return;
    void search(results.page + 1);
  }

  function filterTasks(items: Task[], needle: string): Task[] {
    return items
      .filter((task) => {
        const title = task.title.toLowerCase();
        const description = task.description.toLowerCase();
        return title.includes(needle) || description.includes(needle);
      })
      .slice(0, TASK_RESULT_LIMIT);
  }

  async function search(nextPage: number): Promise<void> {
    if (!trimmed || !isOpen() || !active) return;
    cancel();

    const currentQuery = trimmed;
    const needle = currentQuery.toLowerCase();
    const request = new AbortController();
    controller = request;
    const append = nextPage > 1;
    results.phase = append ? 'loading-more' : 'searching';
    results.error = null;
    results.appendError = null;

    const notesPromise = listNotes(
      { page: nextPage, pageSize: PAGE_SIZE, q: currentQuery, status: 'ACTIVE' },
      request.signal,
    );

    const tasksPromise = append
      ? Promise.resolve<Task[] | null>(null)
      : listTasks({ status: 'TODO' }, request.signal)
          .then((res) => filterTasks(res.items, needle))
          .catch(() => []);

    const libraryPromise = append
      ? Promise.resolve<LibraryItem[] | null>(null)
      : listLibraryItems(
          { page: 1, pageSize: LIBRARY_PAGE_SIZE, q: currentQuery, status: 'ACTIVE' },
          request.signal,
        )
          .then((res) => res.items)
          .catch(() => []);

    try {
      const [notesResult, nextTasks, nextLibrary] = await Promise.all([
        notesPromise,
        tasksPromise,
        libraryPromise,
      ]);
      if (request.signal.aborted) return;

      const visible = results.notes.length;
      results.notes = append ? mergePageItems(results.notes, notesResult.items) : notesResult.items;
      // A page without new memos ends the list instead of retriggering the sentinel.
      results.total =
        append && results.notes.length === visible ? results.notes.length : notesResult.total;
      results.page = notesResult.page;
      if (!append) {
        results.tasks = nextTasks ?? [];
        results.libraryItems = nextLibrary ?? [];
      }
      results.resultQuery = currentQuery;
      results.phase = 'ready';
    } catch (cause) {
      if (request.signal.aborted || (cause instanceof Error && cause.name === 'AbortError')) {
        return;
      }
      if (append) {
        results.appendError = get(t).error(cause, 'Unable to search memos.');
        results.phase = 'ready';
        return;
      }
      const [nextTasks, nextLibrary] = await Promise.all([tasksPromise, libraryPromise]);
      if (request.signal.aborted) return;
      results.notes = [];
      results.total = 0;
      results.page = 0;
      results.tasks = nextTasks ?? [];
      results.libraryItems = nextLibrary ?? [];
      results.resultQuery = currentQuery;
      if (hasCommands() || results.tasks.length > 0 || results.libraryItems.length > 0) {
        results.error = null;
        results.phase = 'ready';
      } else {
        results.error = get(t).error(cause, 'Unable to search right now.');
        results.phase = 'error';
      }
    } finally {
      if (controller === request) controller = null;
    }
  }

  return {
    results,
    schedule,
    search,
    loadMore,
    get hasMore() {
      return hasMore;
    },
  };
}
