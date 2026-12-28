<script lang="ts">
  import { getLocale } from '$lib/locale';

  import '../vitesse-light.css';
  import Archive from '@lucide/svelte/icons/archive';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import BookOpenCheck from '@lucide/svelte/icons/book-open-check';
  import Check from '@lucide/svelte/icons/check';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import ExternalLink from '@lucide/svelte/icons/external-link';
  import Languages from '@lucide/svelte/icons/languages';
  import Link from '@lucide/svelte/icons/link';
  import Maximize2 from '@lucide/svelte/icons/maximize-2';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import X from '@lucide/svelte/icons/x';
  import { onMount, tick, untrack } from 'svelte';

  import { ApiClientError } from '../api/client';
  import { getLibraryContent } from '../api/library';
  import { getTranslations, translateSegment, type TranslationManifest } from '../api/translations';
  import type { LibraryContentResponse, LibraryItem } from '../api/types';
  import { highlightLibraryHtml, librarySourceUrl, sanitizeLibraryHtml } from '../library-content';
  import { pathForLibraryItem } from '../routes';
  import {
    defaultReaderPreferences,
    loadReaderPreferences,
    readerFontFamily,
    saveReaderPreferences,
    type ReaderPreferences,
  } from '../reader-preferences';
  import {
    canRenderTranslation,
    captureReaderAnchor,
    findUniqueSegmentElements,
    ReaderTranslationView,
    restoreReaderAnchor,
  } from '../reader-translation';
  import {
    createEmptyTranslationSnapshot,
    TranslationScheduler,
    type TranslationSchedulerSnapshot,
  } from '../translation-scheduler';
  import { copyTextToClipboard, dedupeStatusAnnouncement } from '../utils/clipboard';
  import { formatNoteTimestamp } from '../utils/date';
  import { createReaderOutline } from '../reader-outline';
  import ReaderPreferencesControl from './ReaderPreferences.svelte';
  import ReaderTableOfContents from './ReaderTableOfContents.svelte';
  import StatusMessage from './StatusMessage.svelte';
  import ArticleSummary from './ArticleSummary.svelte';
  import { Button } from './ui/button';
  import * as Alert from './ui/alert';
  import * as DropdownMenu from './ui/dropdown-menu';
  import * as Empty from './ui/empty';
  import { Spinner } from './ui/spinner';

  const { language, t } = getLocale();

  let {
    actionStatus = null,
    busy = false,
    item,
    onBack,
    onAcceptRefresh,
    onDelete,
    onDiscardRefresh,
    onExpand,
    onRetry,
    onToggleArchive,
    onToggleRead,
    operationError = null,
    mode = 'full',
    timeZone,
  }: {
    actionStatus?: string | null;
    busy?: boolean;
    item: LibraryItem;
    onBack: () => void | Promise<void>;
    onAcceptRefresh?: (item: LibraryItem) => void | Promise<void>;
    onDelete?: (item: LibraryItem) => void | Promise<void>;
    onDiscardRefresh?: (item: LibraryItem) => void | Promise<void>;
    onExpand?: () => void | Promise<void>;
    onRetry?: (item: LibraryItem) => void | Promise<void>;
    onToggleArchive?: (item: LibraryItem) => void | Promise<void>;
    onToggleRead: (item: LibraryItem) => void | Promise<void>;
    operationError?: string | null;
    mode?: 'preview' | 'full';
    timeZone: string;
  } = $props();

  let content = $state<LibraryContentResponse | null>(null);
  let loading = $state(false);
  let loadError = $state<string | null>(null);
  let loadStatus = $state('');
  let readerPreferences = $state<ReaderPreferences>(defaultReaderPreferences($language));
  let readerRoot = $state<HTMLElement>();
  let readerHeading = $state<HTMLHeadingElement>();
  let readerToolbar = $state<HTMLElement>();
  let readerArticle = $state<HTMLElement>();
  const readerId = $props.id();
  let toolbarHidden = $state(false);
  let contentController: AbortController | null = null;
  let contentRequestId = 0;
  let requestedContentKey = '';
  let readerScrollElement = $state<HTMLElement | null>(null);
  let lastScrollTop = 0;
  let scrollDelta = 0;
  let keyboardInteraction = false;
  let toolbarKeyboardFocus = false;
  let translationEnabled = $state(false);
  let translationManifest = $state<TranslationManifest | null>(null);
  let translationSnapshot = $state<TranslationSchedulerSnapshot>(createEmptyTranslationSnapshot());
  let translationUnconfigured = $state(false);
  let translationLoadError = $state<string | null>(null);
  let translationSessionId = 0;
  let translationController: AbortController | null = null;
  let translationScheduler: TranslationScheduler | null = null;
  let translationArticleUid = '';
  let translationConflictReloaded = false;
  let programmaticScrollTarget: number | null = null;
  let programmaticScrollAt = 0;
  let copyResult = $state<'success' | 'error' | null>(null);
  let copyStatus = $state('');
  let copyResetTimer: ReturnType<typeof setTimeout> | null = null;
  let copyAttempt = 0;
  const sessionTranslations = new Map<string, string>();
  const translationView = new ReaderTranslationView();

  const sourceUrl = $derived(librarySourceUrl(item));
  const sanitizedHtml = $derived(
    content ? sanitizeLibraryHtml(content.safeHtml, sourceUrl ?? item.originalUrl) : '',
  );
  let highlighted = $state<{ source: string; html: string } | null>(null);
  const readerHtml = $derived(
    highlighted?.source === sanitizedHtml ? highlighted.html : sanitizedHtml,
  );
  const outline = $derived(createReaderOutline(readerHtml, readerId));
  const showOutline = $derived(
    !loading && !loadError && item.processingStatus === 'READY' && outline.headings.length > 1,
  );
  const translationProgressCount = $derived(
    translationEnabled && !translationUnconfigured && !translationSnapshot.paused
      ? translationSnapshot.pendingCount
      : 0,
  );
  const translationStatusAnnouncement = $derived.by(() => {
    if (!translationEnabled) return '';
    if (translationUnconfigured) return $t('Translation model not configured');
    if (translationLoadError) return translationLoadError;
    if (translationSnapshot.paused) return $t('Translation paused');
    if (translationSnapshot.pendingCount > 0) {
      return $t('Translating · {count} remaining', { count: translationSnapshot.pendingCount });
    }
    if (translationSnapshot.failedCount > 0) return $t('Translation failed');
    if (translationManifest) return $t('Translation complete.');
    return '';
  });

  $effect(() => {
    const source = sanitizedHtml;
    let active = true;
    void highlightLibraryHtml(source, sourceUrl ?? item.originalUrl)
      .then((html) => {
        if (active) highlighted = { source, html };
      })
      .catch(() => {
        // Keep the sanitized article readable if highlighting fails.
      });
    return () => {
      active = false;
    };
  });

  const plainText = $derived(content?.plainText.trim() ?? '');

  $effect(() => {
    const uid = item.uid;
    if (translationArticleUid === uid) return;
    untrack(() => {
      translationArticleUid = uid;
      sessionTranslations.clear();
      translationView.clear(readerArticle ?? null);
      clearCopyFeedback();
    });
  });

  $effect(() => {
    const enabled = translationEnabled;
    const uid = item.uid;
    const targetLanguage = readerPreferences.translationLanguage;
    const contentVersion = content?.contentVersion;
    const ready =
      item.processingStatus === 'READY' &&
      item.contentAvailable &&
      !loading &&
      contentVersion !== undefined &&
      contentVersion >= item.contentVersion;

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
    const html = outline.html;
    const enabled = translationEnabled;
    const manifest = translationManifest;
    const article = readerArticle;
    if (!html || !enabled || !manifest || !article) return;

    let active = true;
    void tick().then(() => {
      if (!active) return;
      untrack(() => {
        if (!translationEnabled || !translationManifest || !readerArticle) return;
        translationScheduler?.rebind();
        syncTranslations();
      });
    });
    return () => {
      active = false;
    };
  });

  onMount(() => {
    void import('../reader-fonts.css').catch(() => {
      // The reader keeps its default font when the font styles cannot load.
    });
    readerPreferences = loadReaderPreferences(window.localStorage, $language);
    if (mode === 'full') void tick().then(() => readerHeading?.focus());
    readerScrollElement =
      readerRoot?.closest<HTMLElement>('.library-detail, .workspace-column') ?? null;
    const scrollTarget: EventTarget = readerScrollElement ?? window;
    lastScrollTop = currentScrollTop();
    scrollTarget.addEventListener('scroll', handleReaderScroll, { passive: true });

    return () => {
      scrollTarget.removeEventListener('scroll', handleReaderScroll);
      contentRequestId += 1;
      contentController?.abort();
      contentController = null;
      translationSessionId += 1;
      translationController?.abort();
      translationController = null;
      translationScheduler?.stop();
      translationScheduler = null;
      translationView.clear();
      clearCopyFeedback();
    };
  });

  $effect(() => {
    const ready = item.processingStatus === 'READY' && item.contentAvailable;
    const contentKey = `${item.uid}:${item.contentVersion}`;
    if (!ready) {
      loading = false;
      return;
    }
    if (requestedContentKey === contentKey) return;
    requestedContentKey = contentKey;
    void loadContent();
  });

  async function loadContent(): Promise<void> {
    const id = ++contentRequestId;
    contentController?.abort();
    contentController = new AbortController();
    loading = true;
    loadError = null;
    loadStatus = '';

    try {
      const response = await getLibraryContent(item.uid, contentController.signal);
      if (id !== contentRequestId) return;
      content = response;
      loadStatus =
        response.safeHtml.trim() || response.plainText.trim() ? $t('Article ready.') : '';
    } catch (cause) {
      if (isAbortError(cause)) return;
      if (id === contentRequestId) {
        content = null;
        loadError = $t.error(cause, 'Unable to load this article.');
      }
    } finally {
      if (id === contentRequestId) loading = false;
    }
  }

  function handleWindowKeydown(event: KeyboardEvent): void {
    keyboardInteraction = true;
    if (readerToolbar?.contains(document.activeElement)) {
      toolbarKeyboardFocus = true;
      toolbarHidden = false;
    }
    if (
      mode === 'preview' ||
      event.defaultPrevented ||
      event.key !== 'Escape' ||
      document.querySelector(
        'dialog[open], [data-slot="popover-content"], [data-slot="sheet-content"]',
      )
    ) {
      return;
    }
    event.preventDefault();
    void onBack();
  }

  function handlePointerInteraction(): void {
    keyboardInteraction = false;
    toolbarKeyboardFocus = false;
    programmaticScrollTarget = null;
  }

  function handleToolbarFocusIn(): void {
    toolbarKeyboardFocus = keyboardInteraction;
    toolbarHidden = false;
  }

  function handleToolbarFocusOut(event: FocusEvent): void {
    if (!(event.relatedTarget instanceof Node) || !readerToolbar?.contains(event.relatedTarget)) {
      toolbarKeyboardFocus = false;
    }
  }

  function updateReaderPreferences(preferences: ReaderPreferences): void {
    readerPreferences = preferences;
    saveReaderPreferences(window.localStorage, preferences);
  }

  function currentScrollTop(): number {
    return Math.max(0, readerScrollElement?.scrollTop ?? window.scrollY);
  }

  function handleReaderScroll(): void {
    const scrollTop = currentScrollTop();
    const recentProgrammatic =
      programmaticScrollTarget !== null &&
      performance.now() - programmaticScrollAt < 300 &&
      Math.abs(scrollTop - programmaticScrollTarget) <= 2;
    programmaticScrollTarget = null;
    if (recentProgrammatic) {
      lastScrollTop = scrollTop;
      scrollDelta = 0;
      return;
    }
    const delta = scrollTop - lastScrollTop;
    scrollDelta = delta > 0 ? Math.max(0, scrollDelta) + delta : Math.min(0, scrollDelta) + delta;

    if (toolbarKeyboardFocus && readerToolbar?.contains(document.activeElement)) {
      toolbarHidden = false;
      scrollDelta = 0;
    } else if (scrollTop <= 16) {
      toolbarHidden = false;
      scrollDelta = 0;
    } else if (scrollTop > 72 && scrollDelta >= 16) {
      toolbarHidden = true;
      scrollDelta = 0;
    } else if (scrollDelta <= -10) {
      toolbarHidden = false;
      scrollDelta = 0;
    }
    lastScrollTop = scrollTop;
  }

  function displayTitle(): string {
    return item.title.trim() || item.siteName || sourceHostname() || $t('Untitled article');
  }

  function sourceHostname(): string {
    try {
      return new URL(sourceUrl ?? item.originalUrl).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  }

  function publishedLabel(): string | null {
    const date = new Date(item.publishedAt ?? item.createdAt);
    if (Number.isNaN(date.getTime())) return null;
    return new Intl.DateTimeFormat($language, {
      day: 'numeric',
      month: 'short',
      timeZone,
      year: 'numeric',
    }).format(date);
  }

  function isAbortError(cause: unknown): boolean {
    return cause instanceof DOMException && cause.name === 'AbortError';
  }

  function toggleTranslation(): void {
    translationEnabled = !translationEnabled;
  }

  function clearCopyFeedback(): void {
    copyAttempt += 1;
    if (copyResetTimer) {
      clearTimeout(copyResetTimer);
      copyResetTimer = null;
    }
    copyResult = null;
    copyStatus = '';
  }

  async function copySourceUrl(locus = false): Promise<void> {
    const url = locus
      ? new URL(pathForLibraryItem(item.uid), window.location.origin).href
      : sourceUrl;
    if (!url) return;
    const attempt = ++copyAttempt;
    const copied = await copyTextToClipboard(url);
    if (attempt !== copyAttempt) return;
    if (copyResetTimer) clearTimeout(copyResetTimer);
    copyResult = copied ? 'success' : 'error';
    copyStatus = dedupeStatusAnnouncement(copied ? $t('Copied') : $t('Copy failed'));
    copyResetTimer = setTimeout(() => {
      copyResult = null;
      copyStatus = '';
      copyResetTimer = null;
    }, 2000);
  }

  function clearTranslationDom(segments = translationManifest?.segments): void {
    if (!readerArticle) return;
    const anchor = captureReaderAnchor(readerArticle, readerScrollElement, segments);
    translationView.clear(readerArticle);
    restoreTranslationAnchor(anchor);
  }

  function clearTranslationSession(): void {
    translationSessionId += 1;
    translationController?.abort();
    translationController = null;
    translationScheduler?.stop();
    translationScheduler = null;
    clearTranslationDom();
    translationManifest = null;
    translationSnapshot = createEmptyTranslationSnapshot();
    translationUnconfigured = false;
    translationLoadError = null;
  }

  function restoreTranslationAnchor(anchor: ReturnType<typeof captureReaderAnchor>): void {
    restoreReaderAnchor(anchor, readerScrollElement, (targetTop) => {
      programmaticScrollTarget = targetTop;
      programmaticScrollAt = performance.now();
      lastScrollTop = targetTop;
      scrollDelta = 0;
    });
  }

  function syncTranslations(): void {
    const article = readerArticle;
    if (!article) return;
    if (!translationEnabled || !translationManifest) {
      clearTranslationDom();
      return;
    }

    const anchor = captureReaderAnchor(article, readerScrollElement, translationManifest.segments);
    translationView.sync({
      root: article,
      manifest: translationManifest,
      tasks: translationSnapshot.tasks,
      labels: {
        failed: $t('Translation failed'),
        translating: $t('Translating…'),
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
    const sessionId = ++translationSessionId;
    translationController?.abort();
    const controller = new AbortController();
    translationController = controller;
    translationConflictReloaded = afterConflict;
    translationScheduler?.stop();
    translationScheduler = null;
    clearTranslationDom();
    translationManifest = null;
    translationUnconfigured = false;
    translationLoadError = null;
    translationSnapshot = createEmptyTranslationSnapshot();

    try {
      const manifest = await getTranslations(uid, targetLanguage, controller.signal);
      if (!isCurrentTranslationSession(sessionId, controller)) return;
      if (manifest.contentVersion !== contentVersion) {
        await loadContent();
        return;
      }
      installTranslationSession(manifest, uid, sessionId, controller);
    } catch (cause) {
      if (isAbortError(cause) || !isCurrentTranslationSession(sessionId, controller)) return;
      if (isApiStatus(cause, 422)) {
        translationManifest = null;
        translationUnconfigured = true;
        return;
      }
      if (isApiStatus(cause, 409)) {
        await reloadTranslationAfterConflict();
        return;
      }
      translationLoadError = $t.error(cause, 'Unable to load translations.');
    }
  }

  async function reloadTranslationAfterConflict(): Promise<void> {
    if (!translationEnabled || !content) return;
    if (translationConflictReloaded) {
      translationScheduler?.stop();
      translationScheduler = null;
      translationLoadError = $t('Unable to reload translations.');
      return;
    }
    await startTranslationSession(
      item.uid,
      content.contentVersion,
      readerPreferences.translationLanguage,
      true,
    );
  }

  function installTranslationSession(
    manifest: TranslationManifest,
    uid: string,
    sessionId: number,
    controller: AbortController,
  ): void {
    if (!isCurrentTranslationSession(sessionId, controller)) return;
    translationManifest = manifest;
    translationUnconfigured = false;
    translationLoadError = null;
    translationScheduler = new TranslationScheduler({
      manifest,
      getRoot: () => readerArticle ?? null,
      scrollElement: readerScrollElement,
      translate: (input, signal) => translateSegment(uid, input, signal),
      sessionCache: sessionTranslations,
      validateTranslation: (translation, segmentId) => {
        if (!readerArticle) return false;
        const element = findUniqueSegmentElements(readerArticle, manifest.segments).get(segmentId);
        return element ? canRenderTranslation(translation, element) : false;
      },
      onChange: (snapshot) => {
        if (sessionId !== translationSessionId) return;
        translationSnapshot = snapshot;
        for (const task of Object.values(snapshot.tasks)) {
          if (task.status === 'done' && task.translation !== null) {
            sessionTranslations.set(task.cacheKey, task.translation);
          }
        }
        syncTranslations();
      },
      onConflict: () => {
        if (sessionId !== translationSessionId) return;
        void reloadTranslationAfterConflict();
      },
    });
    translationScheduler.start();
    syncTranslations();
  }

  function retryTranslationLoad(): void {
    if (!translationEnabled || !content) return;
    void startTranslationSession(
      item.uid,
      content.contentVersion,
      readerPreferences.translationLanguage,
    );
  }

  function isCurrentTranslationSession(
    sessionId: number,
    controller: AbortController | null,
  ): boolean {
    return (
      sessionId === translationSessionId &&
      controller !== null &&
      translationController === controller &&
      !controller.signal.aborted
    );
  }

  function isApiStatus(cause: unknown, status: number): boolean {
    return (
      (cause instanceof ApiClientError && cause.status === status) ||
      (typeof cause === 'object' && cause !== null && 'status' in cause && cause.status === status)
    );
  }
</script>

<svelte:window
  onkeydown={handleWindowKeydown}
  onpointerdown={handlePointerInteraction}
  onwheel={handlePointerInteraction}
/>

<section
  aria-busy={loading ||
    item.processingStatus === 'PENDING' ||
    item.refreshStatus === 'PENDING' ||
    busy}
  aria-labelledby="library-reader-title"
  bind:this={readerRoot}
  class={['library-reader', { preview: mode === 'preview' }]}
  data-reader-font={readerPreferences.fontPreset}
  data-reader-line-height={readerPreferences.lineHeight}
  data-reader-size={readerPreferences.fontSize}
  data-reader-width={readerPreferences.width}
  style:--reader-font-sans={readerFontFamily(readerPreferences.fontPreset)}
>
  <header
    bind:this={readerToolbar}
    class={['reader-toolbar', { 'toolbar-hidden': toolbarHidden }]}
    onfocusin={handleToolbarFocusIn}
    onfocusout={handleToolbarFocusOut}
  >
    {#if mode === 'full'}
      <Button
        aria-label={$t('Back to Library')}
        class="reader-back"
        onclick={() => void onBack()}
        variant="ghost"
      >
        <ArrowLeft data-icon="inline-start" />
        <span class="reader-back-label">{$t('Back to Library')}</span>
      </Button>
    {/if}

    <div class="reader-tools">
      {#if item.processingStatus === 'READY' && item.contentAvailable}
        <Button
          aria-label={$t('Translate')}
          aria-pressed={translationEnabled}
          onclick={toggleTranslation}
          size={mode === 'preview' ? 'default' : 'icon'}
          title={translationProgressCount > 0 ? translationStatusAnnouncement : $t('Translate')}
          variant={translationEnabled ? 'secondary' : 'ghost'}
        >
          {#if translationProgressCount > 0}<Spinner />{:else}<Languages />{/if}
          {#if mode === 'preview'}<span class="reader-action-label">{$t('Translate')}</span>{/if}
        </Button>
      {/if}
      <ReaderPreferencesControl
        align={mode === 'preview' ? 'start' : 'end'}
        onChange={updateReaderPreferences}
        preferences={readerPreferences}
      />
    </div>

    <div class="reader-actions">
      <Button
        aria-label={item.readAt ? $t('Mark as unread') : $t('Mark as read')}
        aria-pressed={Boolean(item.readAt)}
        disabled={busy}
        onclick={() => void onToggleRead(item)}
        title={item.readAt ? $t('Mark as unread') : $t('Mark as read')}
        variant={item.readAt ? 'secondary' : mode === 'preview' ? 'outline' : 'ghost'}
      >
        <BookOpenCheck data-icon="inline-start" />
        <span class="reader-action-label">{item.readAt ? $t('Read') : $t('Mark read')}</span>
      </Button>
      <span class="reader-more-menu" data-copy-feedback={copyResult}>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            {#snippet child({ props })}
              <Button
                {...props}
                aria-label={$t('More article actions')}
                size="icon"
                title={$t('More article actions')}
                variant="ghost"
              >
                {#if item.refreshStatus === 'PENDING'}
                  <Spinner />
                {:else if copyResult === 'success'}
                  <Check aria-hidden="true" />
                {:else}
                  <Ellipsis />
                {/if}
              </Button>
            {/snippet}
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="end" class="w-48">
            <DropdownMenu.Group>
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
              <DropdownMenu.Item onclick={() => void copySourceUrl(true)}>
                <Link aria-hidden="true" />
                {$t('Copy Locus article link')}
              </DropdownMenu.Item>
              {#if sourceUrl}
                <DropdownMenu.Item>
                  {#snippet child({ props })}
                    <a
                      {...props}
                      aria-label={$t('Open source: {source}', {
                        source: sourceHostname() || $t('saved page'),
                      })}
                      href={sourceUrl}
                      rel="noopener noreferrer"
                      target="_blank"
                    >
                      <ExternalLink />
                      <span class="truncate">{sourceHostname() || $t('Open source')}</span>
                    </a>
                  {/snippet}
                </DropdownMenu.Item>
                <DropdownMenu.Item onclick={() => void copySourceUrl()}>
                  <Link aria-hidden="true" />
                  {$t('Copy original link')}
                </DropdownMenu.Item>
              {/if}
              {#if onRetry && item.processingStatus === 'READY'}
                <DropdownMenu.Item
                  aria-label={$t('Refresh article')}
                  disabled={busy || item.refreshStatus === 'PENDING'}
                  onclick={() => void onRetry(item)}
                >
                  <RefreshCw />
                  {item.refreshStatus === 'PENDING' ? $t('Refreshing') : $t('Refresh')}
                </DropdownMenu.Item>
              {/if}
              {#if onToggleArchive}
                <DropdownMenu.Item
                  aria-label={$t(item.status === 'ACTIVE' ? 'Archive {title}' : 'Restore {title}', {
                    title: displayTitle(),
                  })}
                  disabled={busy}
                  onclick={() => void onToggleArchive(item)}
                >
                  {#if item.status === 'ACTIVE'}<Archive />{:else}<RotateCcw />{/if}
                  {item.status === 'ACTIVE' ? $t('Archive') : $t('Restore')}
                </DropdownMenu.Item>
              {/if}
            </DropdownMenu.Group>
            {#if onDelete}
              <DropdownMenu.Separator />
              <DropdownMenu.Item
                aria-label={$t('Delete {title}', { title: displayTitle() })}
                disabled={busy}
                onclick={() => void onDelete(item)}
                variant="destructive"
              >
                <Trash2 />
                {$t('Delete')}
              </DropdownMenu.Item>
            {/if}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
        <span class="reader-copy-status" role="status">{copyStatus}</span>
      </span>
      {#if mode === 'preview'}
        <span class="reader-divider" aria-hidden="true"></span>
      {/if}
      {#if mode === 'preview' && onExpand && item.processingStatus === 'READY' && item.contentAvailable}
        <Button
          aria-label={$t('Open full screen')}
          data-library-expand={item.uid}
          onclick={() => void onExpand()}
          size="icon"
          title={$t('Open full screen')}
          variant="ghost"
        >
          <Maximize2 />
        </Button>
      {/if}
      {#if mode === 'preview'}
        <Button
          aria-label={$t('Collapse preview')}
          onclick={() => void onBack()}
          size="icon"
          title={$t('Collapse preview')}
          variant="ghost"
        >
          <X />
        </Button>
      {/if}
    </div>
  </header>

  <div class={['reader-layout', { 'has-outline': showOutline }]}>
    <div class="reader-column">
      <header class="reader-heading">
        <p class="reader-source">{item.siteName || sourceHostname() || $t('Saved article')}</p>
        <h1 bind:this={readerHeading} id="library-reader-title" tabindex="-1">{displayTitle()}</h1>
        {#if item.excerpt}
          <aside aria-label={$t('Article excerpt')} class="reader-excerpt">
            <p class="reader-excerpt-label">{$t('Article excerpt')}</p>
            <p class="reader-excerpt-copy">{item.excerpt}</p>
          </aside>
        {/if}
        <p class="reader-byline">
          {#if item.author}<span>{item.author}</span>{/if}
          {#if publishedLabel()}<span>{publishedLabel()}</span>{/if}
          {#if content?.fetchedAt}
            <span
              >{$t('Saved {date}', {
                date: formatNoteTimestamp(content.fetchedAt, timeZone, $language),
              })}</span
            >
          {/if}
        </p>
      </header>

      {#if operationError}<StatusMessage tone="error">{operationError}</StatusMessage>{/if}
      {#if item.refreshStatus === 'PENDING' && item.contentAvailable}
        <Alert.Root>
          <Spinner />
          <Alert.Title>{$t('Refreshing saved article')}</Alert.Title>
          <Alert.Description
            >{$t('The current saved version remains available while this runs.')}</Alert.Description
          >
        </Alert.Root>
      {:else if item.refreshStatus === 'FAILED' && item.contentAvailable}
        <Alert.Root variant="destructive">
          <TriangleAlert />
          <Alert.Title>{$t('Refresh failed')}</Alert.Title>
          <Alert.Description>
            {$t.detail(
              item.refreshError ?? '',
              $t('The source could not be refreshed. The saved version was kept.'),
            )}
          </Alert.Description>
        </Alert.Root>
      {:else if item.refreshStatus === 'REVIEW' && item.contentAvailable}
        <Alert.Root>
          <TriangleAlert />
          <Alert.Title>{$t('Shorter refresh needs review')}</Alert.Title>
          <Alert.Description>
            {$t(
              'The refreshed text is much shorter than the saved version. The saved version is still displayed.',
            )}
          </Alert.Description>
          {#if onAcceptRefresh && onDiscardRefresh}
            <div class="refresh-review-actions">
              <Button
                disabled={busy}
                onclick={() => void onDiscardRefresh(item)}
                size="sm"
                variant="secondary">{$t('Keep saved version')}</Button
              >
              <Button
                disabled={busy}
                onclick={() => void onAcceptRefresh(item)}
                size="sm"
                variant="outline">{$t('Use refreshed version')}</Button
              >
            </div>
          {/if}
        </Alert.Root>
      {/if}
      {#if translationEnabled && translationUnconfigured}
        <Alert.Root>
          <TriangleAlert />
          <Alert.Title>{$t('Translation model not configured')}</Alert.Title>
          <Alert.Description
            >{$t(
              'Configure a translation model in Settings before translating articles.',
            )}</Alert.Description
          >
          <div class="refresh-review-actions">
            <Button href="/settings" size="sm" variant="secondary">{$t('Settings')}</Button>
          </div>
        </Alert.Root>
      {:else if translationEnabled && translationLoadError}
        <Alert.Root variant="destructive">
          <TriangleAlert />
          <Alert.Title>{$t('Unable to load translations')}</Alert.Title>
          <Alert.Description>{translationLoadError}</Alert.Description>
          <div class="refresh-review-actions">
            <Button onclick={retryTranslationLoad} size="sm" variant="secondary"
              >{$t('Retry')}</Button
            >
          </div>
        </Alert.Root>
      {:else if translationEnabled && translationSnapshot.paused}
        <Alert.Root variant="destructive">
          <TriangleAlert />
          <Alert.Title>{$t('Translation paused')}</Alert.Title>
          <Alert.Description>
            {$t.detail(
              translationSnapshot.pauseMessage ?? '',
              $t('Translation will resume when the service is available again.'),
            )}
          </Alert.Description>
          <div class="refresh-review-actions">
            {#if translationSnapshot.pauseReason === 'config'}
              <Button href="/settings" size="sm" variant="secondary">{$t('Settings')}</Button>
            {/if}
            <Button onclick={() => translationScheduler?.resume()} size="sm" variant="outline">
              {$t('Retry')}
            </Button>
          </div>
        </Alert.Root>
      {/if}
      <div aria-atomic="true" aria-live="polite" class="sr-only" role="status">
        {actionStatus ?? ''}
      </div>
      <div aria-atomic="true" aria-live="polite" class="sr-only" role="status">
        {loadStatus}
      </div>
      <div aria-atomic="true" aria-live="polite" class="sr-only" role="status">
        {translationStatusAnnouncement}
      </div>

      {#if !loading && !loadError && item.processingStatus === 'READY' && plainText}
        {#key `${item.uid}:${content?.contentVersion}`}
          <ArticleSummary
            uid={item.uid}
            contentVersion={content?.contentVersion ?? item.contentVersion}
          />
        {/key}
      {/if}

      {#if loading}
        <div aria-live="polite" class="reader-state">
          <Spinner />
          <p>{$t('Opening saved article…')}</p>
        </div>
      {:else if item.processingStatus === 'PENDING'}
        <div aria-live="polite" class="reader-state">
          <Spinner />
          <p>{$t('Preparing article…')}</p>
        </div>
      {:else if item.processingStatus === 'FAILED'}
        <div class="reader-state reader-error">
          <StatusMessage tone="error">
            {$t.detail(item.lastError ?? '', $t('Article capture failed.'))}
          </StatusMessage>
          {#if onRetry}
            <Button disabled={busy} onclick={() => void onRetry(item)} variant="secondary">
              {$t('Retry')}
            </Button>
          {/if}
        </div>
      {:else if item.processingStatus === 'NOT_FETCHED'}
        <div class="reader-state">
          <p>{$t('Article not prepared.')}</p>
          {#if onRetry}
            <Button disabled={busy} onclick={() => void onRetry(item)} variant="secondary">
              {$t('Prepare article')}
            </Button>
          {/if}
        </div>
      {:else if loadError}
        <div class="reader-state reader-error">
          <StatusMessage tone="error">{loadError}</StatusMessage>
          <Button onclick={() => void loadContent()} variant="secondary">{$t('Try again')}</Button>
        </div>
      {:else if sanitizedHtml}
        <article bind:this={readerArticle} class="reader-content prose-content">
          {@html outline.html}
        </article>
      {:else if plainText}
        <article class="reader-content prose-content reader-plain-text">{plainText}</article>
      {:else}
        <Empty.Root class="reader-state">
          <Empty.Header>
            <Empty.Media variant="icon"><BookOpenCheck /></Empty.Media>
            <Empty.Title>{$t('No readable text')}</Empty.Title>
            <Empty.Description
              >{$t('This saved page did not include article text.')}</Empty.Description
            >
          </Empty.Header>
          {#if sourceUrl}
            <Empty.Content>
              <Button
                href={sourceUrl}
                rel="noopener noreferrer"
                target="_blank"
                variant="secondary"
              >
                {$t('Open source')}
                <ExternalLink data-icon="inline-end" />
              </Button>
            </Empty.Content>
          {/if}
        </Empty.Root>
      {/if}
    </div>
    {#if showOutline}
      <ReaderTableOfContents
        headings={outline.headings}
        article={readerArticle}
        scrollElement={readerScrollElement}
        titleElement={readerHeading}
      />
    {/if}
  </div>
</section>

<style>
  .library-reader {
    --reader-font-sans: var(--font-sans);
    --reader-font-mono: var(--font-mono);
    --prose-font-mono: var(--reader-font-mono);
    --prose-block-gap: 1.45em;
    --reader-font-size: 18px;
    --reader-line-height: 1.82;
    --reader-column-width: 800px;
    --reader-gutter: 32px;
    container-type: inline-size;
    width: 100%;
    min-height: 100%;
    padding: 24px var(--reader-gutter) 88px;
    animation: reader-enter 180ms ease both;
  }

  .library-reader[data-reader-size='small'] {
    --reader-font-size: var(--text-base);
  }

  .library-reader[data-reader-size='large'] {
    --reader-font-size: 20px;
  }

  .library-reader[data-reader-line-height='compact'] {
    --reader-line-height: 1.62;
  }

  .library-reader[data-reader-line-height='spacious'] {
    --reader-line-height: 2;
  }

  .library-reader[data-reader-width='narrow'] {
    --reader-column-width: 680px;
  }

  .library-reader[data-reader-width='wide'] {
    --reader-column-width: 920px;
  }

  .reader-toolbar {
    position: sticky;
    top: 0;
    z-index: 10;
    display: flex;
    width: min(100%, 1040px);
    min-height: 36px;
    gap: 10px;
    align-items: center;
    justify-content: space-between;
    margin: 0 auto 32px;
    background: var(--background);
    transition:
      opacity 160ms ease,
      transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1);
    will-change: transform;
  }

  .reader-toolbar.toolbar-hidden {
    opacity: 0;
    pointer-events: none;
    transform: translateY(calc(-100% - 4px));
  }

  .refresh-review-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    grid-column: 2;
    margin-top: 8px;
  }

  .library-reader:not(.preview) .reader-tools {
    margin-inline-start: auto;
  }

  .reader-tools,
  .reader-actions {
    display: flex;
    gap: 10px;
    align-items: center;
  }

  .reader-more-menu {
    position: relative;
    display: inline-flex;
    align-items: center;
  }

  .reader-copy-status {
    position: absolute;
    inset-block-start: calc(100% + 6px);
    inset-inline-end: 0;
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
    transition: opacity 150ms ease;
  }

  .reader-more-menu[data-copy-feedback] .reader-copy-status {
    opacity: 1;
  }

  .reader-more-menu[data-copy-feedback='success'] .reader-copy-status {
    color: var(--success);
  }

  .reader-more-menu[data-copy-feedback='error'] .reader-copy-status {
    color: var(--destructive);
  }

  .library-reader.preview .reader-action-label {
    display: none;
  }

  @media (min-width: 768px) {
    @container (min-width: 540px) {
      .library-reader.preview .reader-action-label {
        display: inline;
      }
    }
  }

  .reader-divider {
    width: 1px;
    height: 16px;
    margin-inline: 6px;
    background: var(--border);
  }

  .library-reader.preview .reader-tools,
  .library-reader.preview .reader-actions {
    gap: 4px;
  }

  .reader-column {
    min-width: 0;
    width: min(100%, var(--reader-column-width));
    margin-inline: auto;
    transition: width 180ms ease;
  }

  .reader-layout.has-outline {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 32px;
    gap: calc(var(--reader-gutter) + 8px);
    margin-inline-end: calc(8px - var(--reader-gutter));
  }

  .reader-content :global(h2[id]),
  .reader-content :global(h3[id]) {
    scroll-margin-top: 128px;
  }

  .reader-content :global(h2:focus-visible),
  .reader-content :global(h3:focus-visible) {
    outline: 2px solid var(--ring);
    outline-offset: 4px;
  }

  .library-reader.preview {
    --reader-gutter: 28px;
    min-height: 0;
    padding: 0 var(--reader-gutter) 64px;
  }

  .library-reader.preview .reader-toolbar {
    width: calc(100% + 2 * var(--reader-gutter));
    padding: 12px calc(var(--reader-gutter) - 8px);
    margin: 0 calc(-1 * var(--reader-gutter)) 30px;
    background: var(--card);
    border-bottom: 1px solid var(--border);
    color: var(--muted-foreground);
  }

  .library-reader.preview .reader-heading h1 {
    font-size: clamp(25px, 2.5vw, 32px);
    line-height: 1.2;
  }

  .library-reader.preview .reader-excerpt-copy {
    font-size: var(--text-base);
  }

  .reader-heading {
    padding-bottom: 34px;
  }

  .reader-source {
    margin-bottom: 12px;
    color: var(--primary);
    font-size: 11px;
    font-weight: 660;
    letter-spacing: 0.045em;
    text-transform: uppercase;
  }

  .reader-heading h1 {
    margin: 0;
    font-family: var(--reader-font-sans);
    font-size: clamp(32px, 4vw, 46px);
    font-weight: 650;
    line-height: 1.14;
    letter-spacing: -0.035em;
    overflow-wrap: anywhere;
  }

  .reader-heading h1:focus-visible {
    outline: none;
  }

  .reader-excerpt {
    max-width: 660px;
    margin: 24px 0 0;
    padding-inline-start: 16px;
    border-inline-start: 2px solid var(--border);
  }

  .reader-excerpt-label {
    margin: 0 0 8px;
    color: var(--muted-foreground);
    font-family: var(--reader-font-mono);
    font-size: 10px;
    font-weight: 650;
    letter-spacing: 0.06em;
    line-height: 1.4;
    text-transform: uppercase;
  }

  .reader-excerpt-copy {
    margin: 0;
    color: var(--muted-foreground);
    font-family: var(--reader-font-sans);
    font-size: 17px;
    line-height: 1.65;
  }

  .reader-byline {
    display: flex;
    flex-wrap: wrap;
    gap: 5px 16px;
    margin: 18px 0 0;
    color: var(--muted-foreground);
    font-family: var(--reader-font-mono);
    font-size: 12px;
  }

  .reader-state {
    display: grid;
    min-height: 300px;
    align-content: center;
    justify-items: center;
    color: var(--muted-foreground);
    text-align: center;
  }

  .reader-state p {
    margin: 10px 0 0;
    font-size: 13px;
  }

  .reader-error :global(.status-message) {
    max-width: 440px;
    margin-bottom: 16px;
    text-align: left;
  }

  .reader-content {
    color: var(--foreground);
    font-family: var(--reader-font-sans);
    font-size: var(--reader-font-size);
    line-height: var(--reader-line-height);
    overflow-wrap: anywhere;
    transition:
      font-size 160ms ease,
      line-height 160ms ease;
  }

  .reader-content :global(.reader-translation) {
    margin: 8px 0 var(--prose-block-gap);
    padding-inline-start: 12px;
    border-inline-start: 2px solid var(--border);
    color: var(--muted-foreground);
    font-family: inherit;
    font-size: 0.9em;
    line-height: inherit;
    overflow-wrap: anywhere;
  }

  .reader-content :global(.reader-translation[data-source-tag='h1']) {
    font-size: calc(30px * 0.9);
    font-weight: 680;
    line-height: 1.3;
    letter-spacing: -0.018em;
  }

  .reader-content :global(.reader-translation[data-source-tag='h2']) {
    font-size: calc(25px * 0.9);
    font-weight: 680;
    line-height: 1.3;
    letter-spacing: -0.018em;
  }

  .reader-content :global(.reader-translation[data-source-tag='h3']) {
    font-size: calc(21px * 0.9);
    font-weight: 680;
    line-height: 1.3;
    letter-spacing: -0.018em;
  }

  .reader-content :global(.reader-translation[data-source-tag='h4']),
  .reader-content :global(.reader-translation[data-source-tag='h5']),
  .reader-content :global(.reader-translation[data-source-tag='h6']) {
    font-weight: 680;
    line-height: 1.3;
    letter-spacing: -0.018em;
  }

  .reader-content :global(.reader-translation[data-source-tag='figcaption']) {
    font-family: var(--reader-font-sans);
    font-size: calc(12px * 0.9);
  }

  .reader-content :global(.reader-translation-body) {
    font-style: normal;
    text-decoration: none;
  }

  .reader-content :global(.reader-translation-body code) {
    font-style: normal;
  }

  .reader-content :global(.reader-translation-body strong),
  .reader-content :global(.reader-translation-body b) {
    font-weight: 700;
  }

  .reader-content :global([data-segment-id]:has(+ .reader-translation)) {
    margin-bottom: 0;
  }

  .reader-content :global(li > .reader-translation) {
    margin-bottom: 0;
  }

  .reader-content :global(.reader-translation-progress),
  .reader-content :global(.reader-translation-error) {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    margin-top: 6px;
    color: var(--muted-foreground);
    font-family: var(--font-sans);
    font-size: 12px;
    line-height: 1.5;
  }

  .reader-content :global(.reader-translation-error) {
    color: var(--destructive);
  }

  .reader-content :global(.reader-translation-spinner) {
    width: 12px;
    height: 12px;
    flex: none;
    border: 1.5px solid currentColor;
    border-right-color: transparent;
    border-radius: 999px;
    animation: reader-translation-spin 700ms linear infinite;
  }

  .reader-plain-text {
    white-space: pre-wrap;
  }

  .reader-content :global(h1),
  .reader-content :global(h2),
  .reader-content :global(h3),
  .reader-content :global(h4),
  .reader-content :global(h5),
  .reader-content :global(h6) {
    margin: 1.8em 0 0.65em;
    font-family: var(--reader-font-sans);
    font-weight: 680;
    line-height: 1.3;
    letter-spacing: -0.018em;
  }

  .reader-content :global(h1) {
    font-size: 30px;
  }

  .reader-content :global(h2) {
    font-size: 25px;
  }

  .reader-content :global(h3) {
    font-size: 21px;
  }

  .reader-content :global(pre) {
    font-size: 13px;
    line-height: 1.65;
  }

  .reader-content :global(pre[data-language]::before) {
    content: attr(data-language);
    display: block;
    margin-bottom: 8px;
    color: var(--muted-foreground);
    font-size: 11px;
  }

  .reader-content :global(figcaption) {
    color: var(--muted-foreground);
    font-family: var(--reader-font-sans);
    font-size: 12px;
  }

  @keyframes reader-enter {
    from {
      opacity: 0;
      transform: translateY(4px);
    }
  }

  @keyframes reader-translation-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (max-width: 767px) {
    .reader-layout.has-outline {
      grid-template-columns: minmax(0, 1fr);
      gap: 12px;
      margin-inline-end: 0;
    }

    .has-outline .reader-column {
      grid-row: 2;
    }

    .library-reader {
      padding: calc(12px + env(safe-area-inset-top)) calc(16px + env(safe-area-inset-right))
        calc(48px + env(safe-area-inset-bottom)) calc(16px + env(safe-area-inset-left));
    }

    .reader-toolbar {
      top: env(safe-area-inset-top);
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 34px;
    }

    .reader-tools,
    .reader-actions {
      gap: 4px;
    }

    .reader-action-label {
      display: none;
    }

    .reader-actions :global([data-slot='button']) {
      padding-inline: 8px;
    }

    .reader-heading {
      padding-bottom: 27px;
    }

    .reader-heading h1 {
      font-size: clamp(30px, 10vw, 38px);
    }

    .reader-excerpt {
      padding-inline-start: 12px;
    }

    .reader-excerpt-copy {
      font-size: var(--text-base);
    }

    .reader-content :global(pre) {
      font-size: 12px;
    }
  }

  @media (max-width: 480px) {
    .reader-toolbar :global(.reader-back) {
      padding-inline: 0;
    }

    .reader-back-label {
      display: none;
    }
  }

  @media (min-width: 768px) and (max-width: 1199px) {
    .library-reader:not(.preview) .reader-toolbar {
      top: calc(56px + env(safe-area-inset-top));
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .library-reader,
    .reader-toolbar,
    .reader-copy-status,
    .reader-column,
    .reader-content {
      transition-duration: 0.01ms;
      animation-duration: 0.01ms;
    }

    .reader-content :global(.reader-translation-spinner) {
      animation: none;
    }
  }
</style>
