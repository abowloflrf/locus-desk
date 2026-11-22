<script lang="ts">
  import { getLocale } from '$lib/locale';

  import CircleX from '@lucide/svelte/icons/circle-x';
  import Search from '@lucide/svelte/icons/search';
  import X from '@lucide/svelte/icons/x';
  import { untrack } from 'svelte';

  import { listNotes } from '../api/notes';
  import type { Note } from '../api/types';
  import { createMemoSnippet } from '../memo-search';
  import { isPlainLinkClick, pathForMemo } from '../routes';
  import { formatNoteTimestamp } from '../utils/date';
  import { Button } from './ui/button';
  import * as Dialog from './ui/dialog';
  import * as Kbd from './ui/kbd';
  import { Spinner } from './ui/spinner';

  const { language, t } = getLocale();

  const PAGE_SIZE = 20;
  const SEARCH_DELAY = 300;

  let {
    open = $bindable(false),
    timeZone,
    onOpenMemo,
  }: {
    open?: boolean;
    timeZone: string;
    onOpenMemo: (uid: string) => void;
  } = $props();

  type Phase = 'idle' | 'searching' | 'loading-more' | 'ready' | 'error';

  let query = $state('');
  let resultQuery = $state('');
  let notes = $state<Note[]>([]);
  let total = $state(0);
  let page = $state(0);
  let phase = $state<Phase>('idle');
  let error = $state<string | null>(null);
  let appendError = $state<string | null>(null);
  let input = $state<HTMLInputElement | null>(null);
  let resultsElement = $state<HTMLElement | null>(null);
  let sentinel = $state<HTMLElement | null>(null);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let controller: AbortController | null = null;
  let requestId = 0;

  const supportsObserver = typeof IntersectionObserver !== 'undefined';
  const trimmed = $derived(query.trim());
  const results = $derived(
    notes.map((note) => ({ note, segments: createMemoSnippet(note.content, resultQuery) })),
  );
  const canOpenFirst = $derived(phase === 'ready' && notes.length > 0 && trimmed === resultQuery);
  const hasMore = $derived(notes.length > 0 && notes.length < total);

  $effect(() => {
    if (open) {
      // Re-run the retained query so an interrupted search cannot leave a stale spinner behind.
      untrack(() => {
        if (trimmed) schedule();
      });
      return;
    }
    untrack(() => {
      if (timer) clearTimeout(timer);
      timer = null;
      cancelPending();
      if (phase === 'searching' || phase === 'loading-more') {
        phase = notes.length > 0 ? 'ready' : 'idle';
        appendError = null;
      }
    });
  });

  $effect(() => {
    const target = sentinel;
    if (!target || !supportsObserver) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore();
      },
      { root: resultsElement, rootMargin: '96px' },
    );
    observer.observe(target);
    return () => observer.disconnect();
  });

  function cancelPending(): void {
    requestId += 1;
    controller?.abort();
    controller = null;
  }

  function resetResults(): void {
    notes = [];
    total = 0;
    page = 0;
    phase = 'idle';
    error = null;
    appendError = null;
  }

  function loadMore(): void {
    if (phase !== 'ready' || appendError || !hasMore || trimmed !== resultQuery) return;
    void search(page + 1);
  }

  function schedule(): void {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!trimmed) {
      cancelPending();
      resetResults();
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      void search(1);
    }, SEARCH_DELAY);
  }

  async function search(nextPage: number): Promise<void> {
    if (!trimmed) return;
    if (timer) clearTimeout(timer);
    timer = null;

    const id = ++requestId;
    controller?.abort();
    const active = new AbortController();
    controller = active;
    const append = nextPage > 1;
    phase = append ? 'loading-more' : 'searching';
    error = null;
    appendError = null;

    try {
      const response = await listNotes(
        { page: nextPage, pageSize: PAGE_SIZE, q: trimmed, status: 'ACTIVE' },
        active.signal,
      );
      if (id !== requestId || active.signal.aborted) return;
      const visible = notes.length;
      notes = append
        ? [...notes, ...response.items.filter((item) => !notes.some((n) => n.uid === item.uid))]
        : response.items;
      // A page without new memos ends the list instead of retriggering the sentinel.
      total = append && notes.length === visible ? notes.length : response.total;
      page = response.page;
      resultQuery = trimmed;
      phase = 'ready';
    } catch (cause) {
      if (
        id !== requestId ||
        active.signal.aborted ||
        (cause instanceof DOMException && cause.name === 'AbortError')
      ) {
        return;
      }
      if (append) {
        appendError = $t.error(cause, 'Unable to search memos.');
        phase = 'ready';
      } else {
        error = $t.error(cause, 'Unable to search memos.');
        phase = 'error';
      }
    }
  }

  function handleInput(event: Event): void {
    query = (event.currentTarget as HTMLInputElement).value;
    schedule();
  }

  function handleSubmit(event: SubmitEvent): void {
    event.preventDefault();
    void search(1);
  }

  function clearQuery(): void {
    query = '';
    schedule();
    input?.focus();
  }

  function focusResult(index: number): void {
    const links = resultsElement?.querySelectorAll<HTMLElement>('[data-search-result]');
    if (!links?.length) return;
    links[Math.min(Math.max(index, 0), links.length - 1)]?.focus();
  }

  function handleInputKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusResult(0);
      return;
    }
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (!event.metaKey && !event.ctrlKey && canOpenFirst) {
      openNote(notes[0]);
      return;
    }
    void search(1);
  }

  function handleResultKeydown(event: KeyboardEvent): void {
    const current = event.currentTarget as HTMLElement;
    const links = Array.from(
      resultsElement?.querySelectorAll<HTMLElement>('[data-search-result]') ?? [],
    );
    const index = links.indexOf(current);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      links[Math.min(links.length - 1, index + 1)]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (index <= 0) input?.focus();
      else links[index - 1]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      links[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      links[links.length - 1]?.focus();
    }
  }

  function openNote(note: Note): void {
    open = false;
    onOpenMemo(note.uid);
  }

  function openResult(event: MouseEvent, note: Note): void {
    if (!isPlainLinkClick(event)) return;
    event.preventDefault();
    openNote(note);
  }
</script>

<Dialog.Root bind:open>
  <Dialog.Content
    class="search-dialog"
    onOpenAutoFocus={(event) => {
      event.preventDefault();
      input?.focus();
      input?.select();
    }}
    showCloseButton={false}
  >
    <Dialog.Header class="sr-only">
      <Dialog.Title>{$t('Search memos')}</Dialog.Title>
      <Dialog.Description>{$t('Search the text of your memos.')}</Dialog.Description>
    </Dialog.Header>

    <form class="search-form" onsubmit={handleSubmit} role="search">
      <Search aria-hidden="true" class="search-form-icon" />
      <input
        aria-label={$t('Search memos')}
        autocomplete="off"
        bind:this={input}
        oninput={handleInput}
        onkeydown={handleInputKeydown}
        placeholder={$t('Search memos')}
        spellcheck="false"
        type="search"
        value={query}
      />
      {#if query}
        <Button
          aria-label={$t('Clear search')}
          class="search-clear"
          onclick={clearQuery}
          size="icon-sm"
          title={$t('Clear search')}
          type="button"
          variant="ghost"
        >
          <CircleX aria-hidden="true" />
        </Button>
      {/if}
      <Button class="search-submit" disabled={!trimmed} size="sm" type="submit">
        {$t('Search')}
      </Button>
      <Button
        aria-label={$t('Close')}
        class="search-close"
        onclick={() => (open = false)}
        size="icon-sm"
        title={$t('Close')}
        type="button"
        variant="ghost"
      >
        <X aria-hidden="true" />
      </Button>
    </form>

    <div
      aria-busy={phase === 'searching' || phase === 'loading-more'}
      class="search-body"
      bind:this={resultsElement}
    >
      {#if phase === 'idle'}
        <div class="search-empty">
          <p class="search-empty-title">{$t('Search the text of your memos.')}</p>
          <p>{$t('Type a keyword, then pause or press Enter.')}</p>
        </div>
      {:else if phase === 'searching' && notes.length === 0}
        <p aria-live="polite" class="search-loading">
          <Spinner />
          {$t('Searching…')}
        </p>
      {:else if phase === 'error'}
        <div class="search-empty" role="alert">
          <p class="search-empty-title">{$t('Unable to search memos.')}</p>
          <p>{error}</p>
          <Button onclick={() => void search(1)} size="sm" variant="secondary"
            >{$t('Try again')}</Button
          >
        </div>
      {:else if phase === 'ready' && notes.length === 0}
        <div class="search-empty">
          <p class="search-empty-title">{$t('No memos found')}</p>
          <p>{$t('Try another keyword.')}</p>
        </div>
      {:else}
        <p aria-live="polite" class="search-summary">
          {$t(total === 1 ? '{count} result' : '{count} results', { count: total })}
          {#if phase === 'searching'}<Spinner class="size-3" />{/if}
        </p>
        <ul aria-label={$t('Search results')} class="search-results">
          {#each results as { note, segments } (note.uid)}
            <li>
              <a
                class="search-result"
                data-search-result
                href={pathForMemo(note.uid)}
                onkeydown={handleResultKeydown}
                onclick={(event) => openResult(event, note)}
              >
                <span class="result-meta">
                  <time datetime={note.createdAt}
                    >{formatNoteTimestamp(note.createdAt, timeZone, $language)}</time
                  >
                  {#if note.pinned}<span class="result-pin">{$t('Pinned')}</span>{/if}
                  {#each note.tags.slice(0, 4) as tag (tag)}
                    <span class="result-tag">#{tag}</span>
                  {/each}
                </span>
                <span class="result-snippet"
                  >{#each segments as segment}{#if segment.match}<mark>{segment.text}</mark
                      >{:else}{segment.text}{/if}{/each}</span
                >
              </a>
            </li>
          {/each}
        </ul>
        {#if hasMore}
          {#if appendError}
            <div class="search-more" role="alert">
              <p>{appendError}</p>
              <Button onclick={() => void search(page + 1)} size="sm" variant="secondary">
                {$t('Try again')}
              </Button>
            </div>
          {:else if supportsObserver}
            <div aria-hidden="true" class="search-sentinel" bind:this={sentinel}></div>
            {#if phase === 'loading-more'}
              <p aria-live="polite" class="search-more-status">
                <Spinner class="size-3" />
                {$t('Loading…')}
              </p>
            {/if}
          {:else}
            <div class="search-more">
              <Button
                disabled={phase === 'loading-more' || trimmed !== resultQuery}
                onclick={() => void search(page + 1)}
                size="sm"
                variant="secondary"
              >
                {$t('Load more')}
              </Button>
            </div>
          {/if}
        {/if}
      {/if}
    </div>

    <div aria-hidden="true" class="search-footer">
      <span>
        <Kbd.Root>Enter</Kbd.Root>
        {canOpenFirst ? $t('Open memo') : $t('Search')}
      </span>
      <span>
        <Kbd.Root>↑</Kbd.Root>
        <Kbd.Root>↓</Kbd.Root>
        {$t('Browse results')}
      </span>
      <span>
        <Kbd.Root>Esc</Kbd.Root>
        {$t('Close')}
      </span>
    </div>
  </Dialog.Content>
</Dialog.Root>

<style>
  :global(.search-dialog) {
    /* The base dialog centers with the translate property, so override translate, not transform. */
    top: max(6dvh, calc(1rem + env(safe-area-inset-top)));
    left: 50%;
    display: flex;
    width: min(52rem, calc(100vw - 1.5rem));
    max-width: min(52rem, calc(100vw - 1.5rem));
    height: min(72dvh, 42rem);
    flex-direction: column;
    gap: 0;
    padding: 0;
    overflow: hidden;
    translate: -50% 0;
  }

  .search-form {
    display: flex;
    flex: none;
    gap: 8px;
    align-items: center;
    padding: 10px 10px 10px 14px;
    border-bottom: 1px solid var(--border);
    transition: background-color 140ms ease;
  }

  .search-form:has(input:focus-visible) {
    background: var(--muted);
  }

  .search-form :global(.search-form-icon) {
    width: 18px;
    height: 18px;
    flex: none;
    color: var(--muted-foreground);
    stroke-width: 1.75;
  }

  .search-form input {
    width: 100%;
    min-width: 0;
    height: 40px;
    flex: 1;
    padding: 0;
    color: var(--foreground);
    background: transparent;
    border: 0;
    outline: none;
    font-size: 16px;
    line-height: 24px;
  }

  .search-form input::placeholder {
    color: var(--muted-foreground);
  }

  .search-form input::-webkit-search-cancel-button {
    display: none;
  }

  .search-form :global(.search-clear) {
    flex: none;
    color: var(--muted-foreground);
  }

  .search-form :global(.search-submit) {
    flex: none;
  }

  .search-form :global(.search-close) {
    display: none;
    flex: none;
    color: var(--muted-foreground);
  }

  .search-body {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    padding: 8px;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .search-summary {
    display: flex;
    gap: 6px;
    align-items: center;
    padding: 2px 6px 8px;
    margin: 0;
    color: var(--muted-foreground);
    font-family: var(--font-mono);
    font-size: 11px;
  }

  .search-results {
    display: grid;
    gap: 6px;
    padding: 0;
    margin: 0;
    list-style: none;
  }

  .search-result {
    display: grid;
    gap: 4px;
    padding: 10px 12px;
    color: var(--foreground);
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    transition:
      border-color 120ms ease,
      background-color 120ms ease;
  }

  .search-result:hover {
    border-color: var(--input);
  }

  .search-result:focus-visible {
    border-color: var(--ring);
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }

  .result-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    color: var(--muted-foreground);
    font-family: var(--font-mono);
    font-size: 11px;
    line-height: 18px;
  }

  .result-meta time {
    flex: none;
  }

  .result-pin {
    color: var(--foreground);
    font-weight: 600;
  }

  .result-tag {
    overflow: hidden;
    max-width: 12rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .result-snippet {
    display: -webkit-box;
    overflow: hidden;
    font-size: 13px;
    line-height: 21px;
    overflow-wrap: anywhere;
    line-clamp: 3;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
  }

  .result-snippet mark {
    padding: 0 1px;
    color: var(--foreground);
    background: color-mix(in oklab, var(--primary) 16%, transparent);
    border-radius: 3px;
    font-weight: 620;
  }

  .search-loading {
    display: flex;
    flex: 1;
    gap: 8px;
    align-items: center;
    justify-content: center;
    padding: 24px;
    margin: 0;
    color: var(--muted-foreground);
    font-size: 13px;
  }

  .search-empty {
    display: grid;
    flex: 1;
    align-content: center;
    justify-items: center;
    gap: 6px;
    padding: 24px;
    color: var(--muted-foreground);
    font-size: 13px;
    text-align: center;
  }

  .search-empty p {
    margin: 0;
  }

  .search-empty-title {
    color: var(--foreground);
    font-size: 14px;
    font-weight: 620;
  }

  .search-footer {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    gap: 14px;
    align-items: center;
    padding: 8px 14px;
    color: var(--muted-foreground);
    border-top: 1px solid var(--border);
    font-size: 12px;
  }

  .search-footer span {
    display: inline-flex;
    gap: 4px;
    align-items: center;
  }

  .search-more {
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: center;
    padding: 12px 0 4px;
  }

  .search-more p {
    margin: 0;
    color: var(--destructive);
    font-size: 12px;
    text-align: center;
  }

  .search-sentinel {
    height: 1px;
    flex: none;
  }

  .search-more-status {
    display: flex;
    gap: 6px;
    align-items: center;
    justify-content: center;
    padding: 10px 0 2px;
    margin: 0;
    color: var(--muted-foreground);
    font-size: 12px;
  }

  @media (max-width: 640px) {
    :global(.search-dialog) {
      top: calc(0.5rem + env(safe-area-inset-top));
      width: calc(100vw - 1rem);
      max-width: calc(100vw - 1rem);
      height: calc(100dvh - 1rem - env(safe-area-inset-top) - env(safe-area-inset-bottom));
    }

    .search-form {
      padding-inline: 12px 8px;
    }

    .search-form input {
      font-size: 16px;
    }

    .search-form :global(.search-clear) {
      display: none;
    }

    .search-form :global(.search-close) {
      display: inline-flex;
    }
  }

  @media (pointer: coarse) {
    .search-footer {
      display: none;
    }
  }
</style>
