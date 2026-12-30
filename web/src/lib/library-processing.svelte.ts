import { onDestroy } from 'svelte';
import { get } from 'svelte/store';
import { getLocale } from './locale';
import { getLibraryItem, retryLibraryItem } from './api/library';
import type { LibraryItem } from './api/types';

const POLL_INTERVAL_MS = 2000;

export function createLibraryProcessing(options: {
  selectedUid: () => string | null;
  replaceItem: (item: LibraryItem) => void;
  onRetry: () => void;
  onQueued: () => void;
}) {
  const { t } = getLocale();
  const state = $state({
    retryingUid: null as string | null,
    pollError: null as string | null,
    retryError: null as string | null,
  });
  let retry: AbortController | undefined;
  let poll: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  onDestroy(() => {
    disposed = true;
    reset();
  });

  function reset() {
    stopPolling();
    retry?.abort();
    retry = undefined;
    state.retryingUid = null;
    state.pollError = null;
    state.retryError = null;
  }

  async function retryCapture(item: LibraryItem) {
    if (disposed || state.retryingUid === item.uid) return;
    reset();
    const controller = new AbortController();
    retry = controller;
    state.retryingUid = item.uid;
    options.onRetry();
    try {
      const updated = await retryLibraryItem(item.uid, controller.signal);
      if (controller.signal.aborted || options.selectedUid() !== item.uid) return;
      options.replaceItem(updated);
      startPolling(updated);
      options.onQueued();
    } catch (cause) {
      if (!controller.signal.aborted && options.selectedUid() === item.uid)
        state.retryError = get(t).error(cause, 'Unable to retry content capture.');
    } finally {
      if (retry === controller) {
        retry = undefined;
        state.retryingUid = null;
      }
    }
  }

  function stopPolling() {
    clearTimeout(timer);
    timer = undefined;
    poll?.abort();
    poll = undefined;
  }

  function startPolling(item: LibraryItem | null) {
    stopPolling();
    if (
      disposed ||
      !item ||
      options.selectedUid() !== item.uid ||
      (item.processingStatus !== 'PENDING' && item.refreshStatus !== 'PENDING')
    )
      return;
    const uid = item.uid;
    const controller = new AbortController();
    poll = controller;
    const { signal } = controller;
    const current = () => !signal.aborted && options.selectedUid() === uid;
    async function refresh() {
      if (!current()) return;
      try {
        const updated = await getLibraryItem(uid, signal);
        if (!current()) return;
        options.replaceItem(updated);
        state.pollError = null;
        startPolling(updated);
      } catch (cause) {
        if (!current()) return;
        state.pollError = get(t).error(cause, 'Unable to refresh content capture status.');
        timer = setTimeout(refresh, POLL_INTERVAL_MS);
      }
    }
    timer = setTimeout(refresh, POLL_INTERVAL_MS);
  }
  return { state, reset, startPolling, stopPolling, retryCapture };
}
