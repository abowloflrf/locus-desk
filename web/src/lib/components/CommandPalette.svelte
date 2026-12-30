<script lang="ts">
  import { getLocale } from '$lib/locale';
  import type { StaticMessageKey } from '$lib/messages';
  import { theme } from '$lib/theme';

  import Archive from '@lucide/svelte/icons/archive';
  import BookOpen from '@lucide/svelte/icons/book-open';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import FileText from '@lucide/svelte/icons/file-text';
  import ListTodo from '@lucide/svelte/icons/list-todo';
  import Monitor from '@lucide/svelte/icons/monitor';
  import Moon from '@lucide/svelte/icons/moon';
  import PanelRight from '@lucide/svelte/icons/panel-right';
  import Plus from '@lucide/svelte/icons/plus';
  import Search from '@lucide/svelte/icons/search';
  import Settings from '@lucide/svelte/icons/settings';
  import Sun from '@lucide/svelte/icons/sun';
  import X from '@lucide/svelte/icons/x';
  import type { Component } from 'svelte';

  import type { LibraryItem, Note } from '../api/types';
  import { createPaletteSearch } from '../palette-search.svelte';
  import { createMemoSnippet } from '../memo-search';
  import { isPlainLinkClick, pathForMemo, pathForRoute, type ProtectedRoute } from '../routes';
  import { formatNoteTimestamp } from '../utils/date';
  import { Button } from './ui/button';
  import * as Dialog from './ui/dialog';
  import * as Kbd from './ui/kbd';
  import { Spinner } from './ui/spinner';

  const { language, t } = getLocale();

  let {
    open = $bindable(false),
    currentRoute = 'notes',
    timeZone,
    todoPanelAvailable = false,
    todoPanelOpen = false,
    onNavigate,
    onOpenMemo,
    onNewMemo,
    onOpenLibraryItem,
    onToggleTodoPanel,
  }: {
    open?: boolean;
    currentRoute?: ProtectedRoute;
    timeZone: string;
    todoPanelAvailable?: boolean;
    todoPanelOpen?: boolean;
    onNavigate: (route: ProtectedRoute) => void;
    onOpenMemo: (uid: string) => void;
    onNewMemo?: () => void;
    onOpenLibraryItem?: (uid: string) => void;
    onToggleTodoPanel?: () => void;
  } = $props();

  type IconComponent = Component<{ class?: string; 'aria-hidden'?: 'true' | boolean }>;

  interface CommandEntry {
    id: string;
    group: 'actions' | 'navigation';
    labelKey: StaticMessageKey;
    icon: IconComponent;
    current?: boolean;
    href?: string;
    run: () => void;
  }

  let query = $state('');
  let input = $state<HTMLInputElement | null>(null);
  let resultsElement = $state<HTMLElement | null>(null);
  let sentinel = $state<HTMLElement | null>(null);
  const supportsObserver = typeof IntersectionObserver !== 'undefined';
  const trimmed = $derived(query.trim());
  const normalizedQuery = $derived(trimmed.toLowerCase());

  const navItems: ReadonlyArray<{
    route: ProtectedRoute;
    labelKey: StaticMessageKey;
    icon: IconComponent;
  }> = [
    { route: 'notes', labelKey: 'Memos', icon: FileText },
    { route: 'tasks', labelKey: 'Tasks', icon: ListTodo },
    { route: 'library', labelKey: 'Library', icon: BookOpen },
    { route: 'archive', labelKey: 'Archive', icon: Archive },
    { route: 'settings', labelKey: 'Settings', icon: Settings },
  ];

  const quickActions = $derived.by<CommandEntry[]>(() => {
    const items: CommandEntry[] = [];
    if (onNewMemo) {
      items.push({
        id: 'new-memo',
        group: 'actions',
        labelKey: 'New memo',
        icon: Plus,
        run: () => {
          open = false;
          onNewMemo();
        },
      });
    }
    if (todoPanelAvailable && onToggleTodoPanel) {
      items.push({
        id: 'toggle-todo-panel',
        group: 'actions',
        labelKey: todoPanelOpen ? 'Hide Todo panel' : 'Show Todo panel',
        icon: PanelRight,
        run: () => {
          open = false;
          onToggleTodoPanel();
        },
      });
    }
    const isDark = $theme.resolved === 'dark';
    items.push({
      id: 'toggle-theme',
      group: 'actions',
      labelKey: isDark ? 'Switch to light mode' : 'Switch to dark mode',
      icon: isDark ? Sun : Moon,
      run: () => {
        theme.toggle();
        open = false;
      },
    });
    if ($theme.preference !== 'system') {
      items.push({
        id: 'system-theme',
        group: 'actions',
        labelKey: 'Use system theme',
        icon: Monitor,
        run: () => {
          theme.setPreference('system');
          open = false;
        },
      });
    }
    return items;
  });

  const navigationCommands = $derived<CommandEntry[]>(
    navItems.map((item) => ({
      id: `nav-${item.route}`,
      group: 'navigation',
      labelKey: item.labelKey,
      icon: item.icon,
      current: currentRoute === item.route,
      href: pathForRoute(item.route),
      run: () => {
        open = false;
        onNavigate(item.route);
      },
    })),
  );

  function matchesCommand(entry: CommandEntry, needle: string): boolean {
    if (!needle) return true;
    const english = entry.labelKey.toLowerCase();
    const localized = $t(entry.labelKey).toLowerCase();
    return english.includes(needle) || localized.includes(needle);
  }

  const matchedActions = $derived(
    quickActions.filter((entry) => matchesCommand(entry, normalizedQuery)),
  );
  const matchedNav = $derived(
    navigationCommands.filter((entry) => matchesCommand(entry, normalizedQuery)),
  );
  const matchedCommands = $derived([...matchedActions, ...matchedNav]);

  const palette = createPaletteSearch(
    () => open,
    () => query,
    () => matchedCommands.length > 0,
  );
  const { results, schedule, search, loadMore } = palette;
  const memoResults = $derived(
    results.notes.map((note) => ({
      note,
      segments: createMemoSnippet(note.content, results.resultQuery),
    })),
  );
  const hasMore = $derived(palette.hasMore);
  const hasAnyResults = $derived(
    matchedCommands.length > 0 ||
      results.tasks.length > 0 ||
      results.libraryItems.length > 0 ||
      results.notes.length > 0,
  );
  const canActivateFirst = $derived(
    !trimmed
      ? matchedCommands.length > 0
      : results.phase === 'ready' && trimmed === results.resultQuery && hasAnyResults,
  );

  $effect(() => {
    const target = sentinel;
    if (!open || !target || !supportsObserver) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore();
      },
      { root: resultsElement, rootMargin: '96px' },
    );
    observer.observe(target);
    return () => observer.disconnect();
  });

  function handleInput(event: Event): void {
    query = (event.currentTarget as HTMLInputElement).value;
    schedule();
  }

  function handleSubmit(event: SubmitEvent): void {
    event.preventDefault();
    if (trimmed) void search(1);
  }

  function clearQuery(): void {
    query = '';
    schedule();
    input?.focus();
  }

  function getPaletteItems(): HTMLElement[] {
    return Array.from(resultsElement?.querySelectorAll<HTMLElement>('[data-palette-item]') ?? []);
  }

  function focusItem(index: number): void {
    const items = getPaletteItems();
    if (!items.length) return;
    items[Math.min(Math.max(index, 0), items.length - 1)]?.focus();
  }

  function handleInputKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusItem(0);
      return;
    }
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (event.metaKey || event.ctrlKey) {
      if (trimmed) void search(1);
      return;
    }
    if (!trimmed) {
      getPaletteItems()[0]?.click();
      return;
    }
    if (results.phase === 'ready' && trimmed === results.resultQuery) {
      const first = getPaletteItems()[0];
      if (first) {
        first.click();
        return;
      }
    }
    void search(1);
  }

  function handleItemKeydown(event: KeyboardEvent): void {
    const current = event.currentTarget as HTMLElement;
    const items = getPaletteItems();
    const index = items.indexOf(current);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      items[Math.min(items.length - 1, index + 1)]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (index <= 0) input?.focus();
      else items[index - 1]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1]?.focus();
    }
  }

  function openNote(note: Note): void {
    open = false;
    onOpenMemo(note.uid);
  }

  function openMemoLink(event: MouseEvent, note: Note): void {
    if (!isPlainLinkClick(event)) return;
    event.preventDefault();
    openNote(note);
  }

  function handleCommandLink(event: MouseEvent, entry: CommandEntry): void {
    if (!isPlainLinkClick(event)) return;
    event.preventDefault();
    entry.run();
  }

  function openTask(): void {
    open = false;
    onNavigate('tasks');
  }

  function openLibrary(item: LibraryItem): void {
    open = false;
    if (onOpenLibraryItem) onOpenLibraryItem(item.uid);
    else onNavigate('library');
  }

  function librarySubtitle(item: LibraryItem): string {
    if (item.siteName) return item.siteName;
    try {
      return new URL(item.originalUrl).hostname;
    } catch {
      return item.originalUrl;
    }
  }
</script>

{#snippet commands(label: 'Quick actions' | 'Go to', entries: CommandEntry[])}
  {#if entries.length > 0}
    <section aria-label={$t(label)} class="palette-section">
      <h3 class="palette-section-title">{$t(label)}</h3>
      <ul class="palette-list">
        {#each entries as entry (entry.id)}
          {const Icon = $derived(entry.icon)}
          <li>
            {#if entry.href}
              <a
                class="palette-row"
                data-palette-item
                href={entry.href}
                onclick={(event) => handleCommandLink(event, entry)}
                onkeydown={handleItemKeydown}
              >
                <Icon aria-hidden="true" class="palette-row-icon" />
                <span class="palette-row-label">{$t(entry.labelKey)}</span>
                {#if entry.current}
                  <span class="palette-badge">{$t('Current')}</span>
                {/if}
              </a>
            {:else}
              <button
                class="palette-row"
                data-palette-item
                onclick={entry.run}
                onkeydown={handleItemKeydown}
                type="button"
              >
                <Icon aria-hidden="true" class="palette-row-icon" />
                <span class="palette-row-label">{$t(entry.labelKey)}</span>
              </button>
            {/if}
          </li>
        {/each}
      </ul>
    </section>
  {/if}
{/snippet}

<Dialog.Root bind:open>
  <Dialog.Content
    class="palette-dialog"
    onOpenAutoFocus={(event) => {
      event.preventDefault();
      input?.focus();
      input?.select();
    }}
    showCloseButton={false}
  >
    <Dialog.Header class="sr-only">
      <Dialog.Title>{$t('Command palette')}</Dialog.Title>
      <Dialog.Description>
        {$t('Search memos, tasks, library, or run an action.')}
      </Dialog.Description>
    </Dialog.Header>

    <form class="palette-form" onsubmit={handleSubmit} role="search">
      <Search aria-hidden="true" class="palette-form-icon" />
      <input
        aria-label={$t('Command palette')}
        autocomplete="off"
        bind:this={input}
        oninput={handleInput}
        onkeydown={handleInputKeydown}
        placeholder={$t('Search or jump to…')}
        spellcheck="false"
        type="search"
        value={query}
      />
      {#if query}
        <Button
          aria-label={$t('Clear search')}
          class="palette-clear"
          onclick={clearQuery}
          size="icon-sm"
          title={$t('Clear search')}
          type="button"
          variant="ghost"
        >
          <CircleX aria-hidden="true" />
        </Button>
      {/if}
      <Button
        aria-label={$t('Close')}
        class="palette-close"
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
      aria-busy={results.phase === 'searching' || results.phase === 'loading-more'}
      class="palette-body"
      bind:this={resultsElement}
    >
      {#if !trimmed}
        {@render commands('Quick actions', quickActions)}
        {@render commands('Go to', navigationCommands)}
      {:else if results.phase === 'searching' && !hasAnyResults}
        <p aria-live="polite" class="palette-loading">
          <Spinner />
          {$t('Searching…')}
        </p>
      {:else if results.phase === 'error' && !hasAnyResults}
        <div class="palette-empty" role="alert">
          <p class="palette-empty-title">{$t('Unable to search right now.')}</p>
          {#if results.error}<p>{results.error}</p>{/if}
          <Button onclick={() => void search(1)} size="sm" variant="secondary">
            {$t('Try again')}
          </Button>
        </div>
      {:else if results.phase === 'ready' && !hasAnyResults}
        <div class="palette-empty">
          <p class="palette-empty-title">{$t('No results found')}</p>
          <p>{$t('Try another keyword.')}</p>
        </div>
      {:else}
        {@render commands('Quick actions', matchedActions)}
        {@render commands('Go to', matchedNav)}

        {#if results.tasks.length > 0}
          <section aria-label={$t('Tasks')} class="palette-section">
            <h3 class="palette-section-title">{$t('Tasks')}</h3>
            <ul class="palette-list">
              {#each results.tasks as task (task.uid)}
                <li>
                  <button
                    class="palette-row"
                    data-palette-item
                    onclick={openTask}
                    onkeydown={handleItemKeydown}
                    type="button"
                  >
                    <ListTodo aria-hidden="true" class="palette-row-icon" />
                    <span class="palette-row-text">
                      <span class="palette-row-label">{task.title}</span>
                      {#if task.dueDate}
                        <span class="palette-row-meta">{task.dueDate}</span>
                      {/if}
                    </span>
                  </button>
                </li>
              {/each}
            </ul>
          </section>
        {/if}

        {#if results.libraryItems.length > 0}
          <section aria-label={$t('Library')} class="palette-section">
            <h3 class="palette-section-title">{$t('Library')}</h3>
            <ul class="palette-list">
              {#each results.libraryItems as item (item.uid)}
                <li>
                  <button
                    class="palette-row"
                    data-palette-item
                    onclick={() => openLibrary(item)}
                    onkeydown={handleItemKeydown}
                    type="button"
                  >
                    <BookOpen aria-hidden="true" class="palette-row-icon" />
                    <span class="palette-row-text article">
                      <span class="palette-row-label">{item.title || $t('Untitled link')}</span>
                      <span class="palette-row-meta">{librarySubtitle(item)}</span>
                    </span>
                  </button>
                </li>
              {/each}
            </ul>
          </section>
        {/if}

        {#if results.notes.length > 0}
          <section aria-label={$t('Memos')} class="palette-section">
            <p aria-live="polite" class="palette-section-title palette-section-header">
              <span>{$t('Memos')}</span>
              <span class="palette-count">
                {$t(results.total === 1 ? '{count} result' : '{count} results', {
                  count: results.total,
                })}
              </span>
              {#if results.phase === 'searching'}<Spinner class="size-3" />{/if}
            </p>
            <ul aria-label={$t('Search results')} class="palette-results">
              {#each memoResults as { note, segments } (note.uid)}
                <li>
                  <a
                    class="palette-result"
                    data-palette-item
                    data-search-result
                    href={pathForMemo(note.uid)}
                    onclick={(event) => openMemoLink(event, note)}
                    onkeydown={handleItemKeydown}
                  >
                    <span class="result-meta">
                      <time datetime={note.createdAt}>
                        {formatNoteTimestamp(note.createdAt, timeZone, $language)}
                      </time>
                      {#if note.pinned}<span class="result-pin">{$t('Pinned')}</span>{/if}
                      {#each note.tags.slice(0, 4) as tag (tag)}
                        <span class="result-tag">#{tag}</span>
                      {/each}
                    </span>
                    <span class="result-snippet">
                      {#each segments as segment}{#if segment.match}<mark>{segment.text}</mark
                          >{:else}{segment.text}{/if}{/each}
                    </span>
                  </a>
                </li>
              {/each}
            </ul>
            {#if hasMore}
              {#if results.appendError}
                <div class="palette-more" role="alert">
                  <p>{results.appendError}</p>
                  <Button
                    onclick={() => void search(results.page + 1)}
                    size="sm"
                    variant="secondary"
                  >
                    {$t('Try again')}
                  </Button>
                </div>
              {:else if supportsObserver}
                <div aria-hidden="true" class="palette-sentinel" bind:this={sentinel}></div>
                {#if results.phase === 'loading-more'}
                  <p aria-live="polite" class="palette-more-status">
                    <Spinner class="size-3" />
                    {$t('Loading…')}
                  </p>
                {/if}
              {:else}
                <div class="palette-more">
                  <Button
                    disabled={results.phase === 'loading-more' || trimmed !== results.resultQuery}
                    onclick={() => void search(results.page + 1)}
                    size="sm"
                    variant="secondary"
                  >
                    {$t('Load more')}
                  </Button>
                </div>
              {/if}
            {/if}
          </section>
        {:else if results.phase === 'searching'}
          <p aria-live="polite" class="palette-more-status">
            <Spinner class="size-3" />
            {$t('Searching…')}
          </p>
        {/if}
      {/if}
    </div>

    <div aria-hidden="true" class="palette-footer">
      <span>
        <Kbd.Root>Enter</Kbd.Root>
        {#if !trimmed}
          {$t('Run')}
        {:else if canActivateFirst}
          {$t('Open')}
        {:else}
          {$t('Search')}
        {/if}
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
  :global(.palette-dialog) {
    /* The base dialog centers with the translate property, so override translate, not transform. */
    top: max(6dvh, calc(1rem + env(safe-area-inset-top)));
    left: 50%;
    display: flex;
    width: min(38rem, calc(100vw - 1.5rem));
    max-width: min(38rem, calc(100vw - 1.5rem));
    height: min(68dvh, 34rem);
    flex-direction: column;
    gap: 0;
    padding: 0;
    overflow: hidden;
    background: var(--popover);
    translate: -50% 0;
  }

  .palette-form {
    display: flex;
    flex: none;
    gap: 8px;
    align-items: center;
    padding: 8px 8px 8px 12px;
    border-bottom: 1px solid var(--border);
    transition: background-color 140ms ease;
  }

  .palette-form:has(input:focus-visible) {
    background: var(--muted);
  }

  .palette-form :global(.palette-form-icon) {
    width: 18px;
    height: 18px;
    flex: none;
    color: var(--muted-foreground);
    stroke-width: 1.75;
  }

  .palette-form input {
    width: 100%;
    min-width: 0;
    height: 32px;
    flex: 1;
    padding: 0;
    color: var(--foreground);
    background: transparent;
    border: 0;
    outline: none;
    font-size: 14px;
    line-height: 20px;
  }

  .palette-form input::placeholder {
    color: var(--muted-foreground);
  }

  .palette-form input::-webkit-search-cancel-button {
    display: none;
  }

  .palette-form :global(.palette-clear) {
    flex: none;
    color: var(--muted-foreground);
  }

  .palette-form :global(.palette-close) {
    display: none;
    flex: none;
    color: var(--muted-foreground);
  }

  .palette-body {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 16px;
    min-height: 0;
    padding: 10px 8px;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .palette-section {
    flex: none;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }

  .palette-section-title {
    margin: 0;
    padding: 2px 8px;
    color: var(--muted-foreground);
    font-size: 12px;
    font-weight: 600;
    line-height: 16px;
    letter-spacing: 0.02em;
  }

  .palette-section-header {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .palette-count {
    font-family: var(--font-mono);
    font-weight: 400;
  }

  .palette-list {
    display: grid;
    gap: 2px;
    padding: 0;
    margin: 0;
    list-style: none;
  }

  .palette-row {
    display: flex;
    width: 100%;
    gap: 8px;
    align-items: center;
    padding: 6px 8px;
    color: var(--foreground);
    background: transparent;
    border: 0;
    border-radius: var(--radius-md);
    font-size: 13px;
    font-weight: 400;
    line-height: 18px;
    text-align: left;
    text-decoration: none;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  .palette-row:hover {
    background: var(--accent);
  }

  .palette-row:focus-visible {
    background: var(--accent);
    outline: 2px solid var(--ring);
    outline-offset: -2px;
  }

  .palette-row :global(.palette-row-icon) {
    width: 16px;
    height: 16px;
    flex: none;
    color: var(--muted-foreground);
    stroke-width: 1.75;
  }

  .palette-row-text {
    display: flex;
    min-width: 0;
    flex: 1;
    gap: 8px;
    align-items: baseline;
    justify-content: space-between;
  }

  .palette-row-text.article {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 2px;
  }

  .article .palette-row-meta {
    max-width: 100%;
    font-family: inherit;
    font-size: 12px;
  }

  .palette-row-label {
    overflow: hidden;
    flex: 1;
    min-width: 0;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .palette-row-meta {
    flex: none;
    max-width: 46%;
    overflow: hidden;
    color: var(--muted-foreground);
    font-family: var(--font-mono);
    font-size: 11px;
    line-height: 16px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .palette-badge {
    flex: none;
    padding: 1px 6px;
    color: var(--muted-foreground);
    background: var(--muted);
    border-radius: 4px;
    font-family: var(--font-mono);
    font-size: 12px;
    font-weight: 600;
    line-height: 16px;
  }

  .palette-results {
    display: grid;
    gap: 0;
    padding: 0;
    margin: 0;
    list-style: none;
  }

  .palette-result {
    display: grid;
    gap: 4px;
    padding: 10px 8px;
    color: var(--foreground);
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--radius-md);
    text-decoration: none;
    transition:
      border-color 120ms ease,
      background-color 120ms ease;
  }

  .palette-results li + li {
    border-top: 1px solid var(--border);
  }

  .palette-result:hover {
    background: var(--accent);
    border-color: var(--input);
  }

  .palette-result:focus-visible {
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
    color: var(--primary);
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
    font-weight: 600;
  }

  .palette-loading {
    display: flex;
    flex: 1;
    gap: 8px;
    align-items: center;
    justify-content: center;
    padding: 18px;
    margin: 0;
    color: var(--muted-foreground);
    font-size: 13px;
  }

  .palette-empty {
    display: grid;
    flex: 1;
    align-content: center;
    justify-items: center;
    gap: 4px;
    padding: 18px;
    color: var(--muted-foreground);
    font-size: 13px;
    text-align: center;
  }

  .palette-empty p {
    margin: 0;
  }

  .palette-empty-title {
    color: var(--foreground);
    font-size: 14px;
    font-weight: 600;
  }

  .palette-footer {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    gap: 14px;
    align-items: center;
    padding: 8px 14px;
    color: var(--muted-foreground);
    background: var(--background);
    border-top: 1px solid var(--border);
    font-size: 12px;
  }

  .palette-footer span {
    display: inline-flex;
    gap: 4px;
    align-items: center;
  }

  .palette-more {
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: center;
    padding: 12px 0 4px;
  }

  .palette-more p {
    margin: 0;
    color: var(--destructive);
    font-size: 12px;
    text-align: center;
  }

  .palette-sentinel {
    height: 1px;
    flex: none;
  }

  .palette-more-status {
    display: flex;
    gap: 6px;
    align-items: center;
    justify-content: center;
    padding: 10px 0 2px;
    margin: 0;
    color: var(--muted-foreground);
    font-size: 12px;
  }

  @media (prefers-reduced-motion: reduce) {
    .palette-form,
    .palette-row,
    .palette-result {
      transition: none;
    }
  }

  @media (max-width: 640px) {
    :global(.palette-dialog) {
      top: calc(0.5rem + env(safe-area-inset-top));
      width: calc(100vw - 1rem);
      max-width: calc(100vw - 1rem);
      height: calc(100dvh - 1rem - env(safe-area-inset-top) - env(safe-area-inset-bottom));
    }

    .palette-form {
      padding-inline: 12px 8px;
    }

    .palette-row {
      min-height: 44px;
    }

    .palette-form input {
      font-size: 16px;
    }

    .palette-form :global(.palette-clear) {
      display: none;
    }

    .palette-form :global(.palette-close) {
      display: inline-flex;
    }
  }

  @media (pointer: coarse) {
    .palette-footer {
      display: none;
    }
  }
</style>
