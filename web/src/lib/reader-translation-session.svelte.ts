import { tick, untrack, onDestroy } from 'svelte';
import { fromStore } from 'svelte/store';
import { getLocale } from './locale';
import type { LibraryItem } from './api/types';
import { getTranslations, translateSegment, type TranslationManifest } from './api/translations';
import {
  canRenderTranslation,
  captureReaderAnchor,
  findUniqueSegmentElements,
  ReaderTranslationView,
  restoreReaderAnchor,
} from './reader-translation';
import {
  createEmptyTranslationSnapshot,
  TranslationScheduler,
  type TranslationSchedulerSnapshot,
} from './translation-scheduler';

export function createReaderTranslationSession(reader: {
  readonly item: LibraryItem;
  readonly language: string;
  readonly version: number | undefined;
  readonly html: string;
  readonly article: HTMLElement | undefined;
  readonly scrollElement: HTMLElement | null;
  reloadContent: () => Promise<void>;
  onScrollRestore: (top: number) => void;
}) {
  const translator = fromStore(getLocale().t);
  let enabled = $state(false);
  let manifestState = $state<TranslationManifest | null>(null);
  let snapshotState = $state<TranslationSchedulerSnapshot>(createEmptyTranslationSnapshot());
  let unconfigured = $state(false);
  let loadError = $state<string | null>(null);
  let activeController: AbortController | null = null;
  let scheduler: TranslationScheduler | null = null;
  let articleUid = '';
  let conflictReloaded = false;
  const sessionTranslations = new Map<string, string>();
  const view = new ReaderTranslationView();

  $effect(() => {
    const uid = reader.item.uid;
    if (articleUid === uid) return;
    untrack(() => {
      articleUid = uid;
      sessionTranslations.clear();
      view.clear(reader.article ?? null);
    });
  });

  $effect(() => {
    const uid = reader.item.uid;
    const targetLanguage = reader.language;
    const contentVersion = reader.version;
    const ready =
      reader.item.processingStatus === 'READY' &&
      reader.item.contentAvailable &&
      contentVersion !== undefined &&
      contentVersion >= reader.item.contentVersion;

    if (!enabled || !ready) {
      untrack(clearTranslationSession);
      return;
    }

    untrack(() => {
      void startTranslationSession(uid, contentVersion, targetLanguage);
    });
    return () => {
      untrack(clearTranslationSession);
    };
  });

  $effect(() => {
    const html = reader.html;
    const manifest = manifestState;
    const article = reader.article;
    if (!html || !enabled || !manifest || !article) return;

    let active = true;
    void tick().then(() => {
      if (!active) return;
      untrack(() => {
        if (!enabled || !manifestState || !reader.article) return;
        scheduler?.rebind();
        syncTranslations();
      });
    });
    return () => {
      active = false;
    };
  });

  onDestroy(() => view.clear());

  function clearTranslationDom(segments = manifestState?.segments): void {
    if (!reader.article) return;
    const anchor = captureReaderAnchor(reader.article, reader.scrollElement, segments);
    view.clear(reader.article);
    restoreTranslationAnchor(anchor);
  }

  function clearTranslationSession(): void {
    activeController?.abort();
    activeController = null;
    scheduler?.stop();
    scheduler = null;
    clearTranslationDom();
    manifestState = null;
    snapshotState = createEmptyTranslationSnapshot();
    unconfigured = false;
    loadError = null;
  }

  function restoreTranslationAnchor(anchor: ReturnType<typeof captureReaderAnchor>): void {
    restoreReaderAnchor(anchor, reader.scrollElement, reader.onScrollRestore);
  }

  function syncTranslations(): void {
    const article = reader.article;
    if (!article) return;
    if (!enabled || !manifestState) {
      clearTranslationDom();
      return;
    }

    const anchor = captureReaderAnchor(article, reader.scrollElement, manifestState.segments);
    view.sync({
      root: article,
      manifest: manifestState,
      tasks: snapshotState.tasks,
      labels: {
        failed: translator.current('Translation failed'),
        translating: translator.current('Translating…'),
      },
    });
    restoreTranslationAnchor(anchor);
  }

  async function startTranslationSession(
    uid: string,
    contentVersion: number,
    targetLanguage: string,
    afterConflict = false,
  ): Promise<void> {
    clearTranslationSession();
    const controller = new AbortController();
    activeController = controller;
    conflictReloaded = afterConflict;

    try {
      const manifest = await getTranslations(uid, targetLanguage, controller.signal);
      if (controller.signal.aborted) return;
      if (manifest.contentVersion !== contentVersion) {
        await reader.reloadContent();
        return;
      }
      installTranslationSession(manifest, uid, controller.signal);
    } catch (cause) {
      if (
        (cause instanceof DOMException && cause.name === 'AbortError') ||
        controller.signal.aborted
      ) {
        return;
      }
      if (isApiStatus(cause, 422)) {
        manifestState = null;
        unconfigured = true;
        return;
      }
      if (isApiStatus(cause, 409)) {
        await reloadTranslationAfterConflict();
        return;
      }
      loadError = translator.current.error(cause, 'Unable to load translations.');
    }
  }

  async function reloadTranslationAfterConflict(): Promise<void> {
    const version = reader.version;
    if (!enabled || version === undefined) return;
    if (conflictReloaded) {
      scheduler?.stop();
      scheduler = null;
      loadError = translator.current('Unable to reload translations.');
      return;
    }
    await startTranslationSession(reader.item.uid, version, reader.language, true);
  }

  function installTranslationSession(
    manifest: TranslationManifest,
    uid: string,
    signal: AbortSignal,
  ): void {
    manifestState = manifest;
    unconfigured = false;
    loadError = null;
    scheduler = new TranslationScheduler({
      manifest,
      getRoot: () => reader.article ?? null,
      scrollElement: reader.scrollElement,
      translate: (input, signal) => translateSegment(uid, input, signal),
      sessionCache: sessionTranslations,
      validateTranslation: (translation, segmentId) => {
        if (!reader.article) return false;
        const element = findUniqueSegmentElements(reader.article, manifest.segments).get(segmentId);
        return element ? canRenderTranslation(translation, element) : false;
      },
      onChange: (snapshot) => {
        if (signal.aborted) return;
        snapshotState = snapshot;
        for (const task of Object.values(snapshot.tasks)) {
          if (task.status === 'done' && task.translation !== null) {
            sessionTranslations.set(task.cacheKey, task.translation);
          }
        }
        syncTranslations();
      },
      onConflict: () => {
        if (signal.aborted) return;
        void reloadTranslationAfterConflict();
      },
    });
    scheduler.start();
    syncTranslations();
  }

  function retryTranslationLoad(): void {
    const version = reader.version;
    if (!enabled || version === undefined) return;
    void startTranslationSession(reader.item.uid, version, reader.language);
  }

  function isApiStatus(cause: unknown, status: number): boolean {
    return (
      typeof cause === 'object' && cause !== null && 'status' in cause && cause.status === status
    );
  }

  return {
    get enabled() {
      return enabled;
    },
    get snapshot() {
      return snapshotState;
    },
    get unconfigured() {
      return unconfigured;
    },
    get error() {
      return loadError;
    },
    get ready() {
      return !!manifestState;
    },
    toggle() {
      enabled = !enabled;
    },
    retry: retryTranslationLoad,
    resume() {
      scheduler?.resume();
    },
  };
}
