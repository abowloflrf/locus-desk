<script lang="ts">
  import { getLocale } from '$lib/locale';

  import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
  import ListTodo from '@lucide/svelte/icons/list-todo';
  import PanelRightClose from '@lucide/svelte/icons/panel-right-close';
  import Search from '@lucide/svelte/icons/search';
  import { onMount, type Snippet } from 'svelte';

  import type { SessionInfo } from '../api/types';
  import { routeLabel, type ProtectedRoute } from '../routes';
  import { autoHideScrollbar } from '../utils/scrollbar';
  import Sidebar from './Sidebar.svelte';
  import * as Alert from './ui/alert';
  import { Button } from './ui/button';
  import * as Sheet from './ui/sheet';

  const { t } = getLocale();

  let {
    current,
    mainContent = $bindable(),
    immersive = false,
    todoRailOpen = true,
    onTodoCount,
    onToggleTodoRail,
    session,
    refreshToken = 0,
    children,
    onNavigate,
    onSearch,
    notice = null,
    onDismissNotice,
  }: {
    current: ProtectedRoute;
    mainContent?: HTMLElement;
    immersive?: boolean;
    todoRailOpen?: boolean;
    onTodoCount?: (count: number | null) => void;
    onToggleTodoRail?: () => void;
    session: SessionInfo;
    refreshToken?: number;
    children: Snippet;
    onNavigate: (route: ProtectedRoute, replace?: boolean) => void;
    onSearch?: () => void;
    notice?: string | null;
    onDismissNotice: () => void;
  } = $props();

  const compactMedia = window.matchMedia('(max-width: 1199px)');
  const mobileMedia = window.matchMedia('(max-width: 767px)');
  let compact = $state(compactMedia.matches);
  let mobile = $state(mobileMedia.matches);
  const widthKey = 'locus:todo-width';
  const sidebarKey = 'locus:sidebar-collapsed';
  const minWidth = 260;
  const maxWidth = 420;

  function preference(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function persist(key: string, value: number | boolean): void {
    try {
      localStorage.setItem(key, String(value));
    } catch {
      // Keep in-memory layout when storage is blocked.
    }
  }

  const savedWidth = Number(preference(widthKey));
  let railWidth = $state(savedWidth >= minWidth && savedWidth <= maxWidth ? savedWidth : 296);
  let drag = $state<{ x: number; width: number } | null>(null);
  let sidebarCollapsed = $state(preference(sidebarKey) === 'true');

  function resize(width: number): void {
    railWidth = Math.min(maxWidth, Math.max(minWidth, Math.round(width)));
  }

  function resizeByKey(event: KeyboardEvent): void {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') resize(railWidth + 16);
    else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') resize(railWidth - 16);
    else if (event.key === 'Home') resize(minWidth);
    else if (event.key === 'End') resize(maxWidth);
    else return;
    event.preventDefault();
    persist(widthKey, railWidth);
  }

  let todoDrawerOpen = $state(false);
  let topbarHidden = $state(false);
  let topbarScrolled = $state(false);
  let todoButton = $state<HTMLButtonElement | null>(null);
  let lastScrollTop = 0;
  let scrollDelta = 0;

  const hasDesktopTodoRail = $derived(current === 'notes' && !compact);
  const showDesktopTodoRail = $derived(hasDesktopTodoRail && todoRailOpen);
  const hasCompactTodoDrawer = $derived(compact && !mobile && current !== 'tasks');

  onMount(() => {
    const updateCompact = () => {
      drag = null;
      compact = compactMedia.matches;
      if (!compact) todoDrawerOpen = false;
    };
    const updateMobile = () => {
      mobile = mobileMedia.matches;
      if (!mobile) topbarHidden = false;
      else todoDrawerOpen = false;
    };
    updateCompact();
    updateMobile();
    compactMedia.addEventListener('change', updateCompact);
    mobileMedia.addEventListener('change', updateMobile);
    return () => {
      compactMedia.removeEventListener('change', updateCompact);
      mobileMedia.removeEventListener('change', updateMobile);
    };
  });

  $effect(() => {
    current;
    drag = null;
    todoDrawerOpen = false;
    topbarHidden = false;
    lastScrollTop = 0;
    scrollDelta = 0;
  });

  function openTodoDrawer(): void {
    todoDrawerOpen = true;
  }

  function handleTodoDrawerOpenChange(open: boolean): void {
    todoDrawerOpen = open;
    if (!open) requestAnimationFrame(() => todoButton?.focus());
  }

  function toggleSidebar(): void {
    sidebarCollapsed = !sidebarCollapsed;
    persist(sidebarKey, sidebarCollapsed);
  }

  function handleWorkspaceScroll(event: Event): void {
    const scrollTop = (event.currentTarget as HTMLElement).scrollTop;
    topbarScrolled = scrollTop > 0;
    if (!mobile) {
      lastScrollTop = scrollTop;
      scrollDelta = 0;
      return;
    }

    const delta = scrollTop - lastScrollTop;
    scrollDelta = delta > 0 ? Math.max(0, scrollDelta) + delta : Math.min(0, scrollDelta) + delta;

    if (scrollTop <= 12) {
      topbarHidden = false;
      scrollDelta = 0;
    } else if (scrollTop > 48 && scrollDelta >= 12) {
      topbarHidden = true;
      scrollDelta = 0;
    } else if (scrollDelta <= -8) {
      topbarHidden = false;
      scrollDelta = 0;
    }
    lastScrollTop = scrollTop;
  }
</script>

<div class={['app-shell', { immersive, 'sidebar-collapsed': sidebarCollapsed }]}>
  <a class="skip-link" href="#main-content" inert={compact && todoDrawerOpen}
    >{$t('Skip to content')}</a
  >
  {#if notice}
    <Alert.Root
      class="global-notice fixed top-[calc(1rem+env(safe-area-inset-top))] right-[calc(1rem+env(safe-area-inset-right))] z-90 flex w-auto max-w-[min(27.5rem,calc(100vw-2rem))] items-center gap-4 shadow-none"
      hidden={(compact && todoDrawerOpen) || immersive}
      inert={(compact && todoDrawerOpen) || immersive ? true : undefined}
      variant="destructive"
    >
      <Alert.Description>{notice}</Alert.Description>
      <Button class="ml-auto shrink-0" onclick={onDismissNotice} size="sm" variant="ghost">
        {$t('Dismiss')}
      </Button>
    </Alert.Root>
  {/if}
  <Sidebar
    blocked={(compact && todoDrawerOpen) || immersive}
    collapsed={sidebarCollapsed}
    {current}
    {mobile}
    {onNavigate}
    {onSearch}
    onToggleCollapsed={toggleSidebar}
    {session}
    todoOpen={todoDrawerOpen}
  />

  <div
    style:--todo-width={railWidth + 'px'}
    class={[
      'workspace-stage',
      { resizing: drag !== null },
      { 'has-todo-rail': hasDesktopTodoRail, 'todo-rail-open': showDesktopTodoRail },
    ]}
  >
    <div
      class="workspace-column auto-hide-scrollbar"
      inert={compact && todoDrawerOpen}
      onscroll={handleWorkspaceScroll}
      {@attach autoHideScrollbar}
    >
      <header
        class={[
          'compact-topbar',
          { 'library-bar': current === 'library' },
          { 'topbar-hidden': topbarHidden, 'topbar-scrolled': topbarScrolled },
        ]}
      >
        <a
          href="/notes"
          onclick={(event) => {
            event.preventDefault();
            onNavigate('notes');
          }}>Locus</a
        >
        <span>{$t(routeLabel[current])}</span>
        <div class="compact-topbar-actions">
          {#if hasCompactTodoDrawer}
            <Button
              bind:ref={todoButton}
              aria-controls="todo-panel"
              aria-expanded={todoDrawerOpen}
              class="todo-trigger"
              onclick={openTodoDrawer}
              size="sm"
              type="button"
              variant="outline"
            >
              <ListTodo data-icon="inline-start" />
              {$t('Todo')}
            </Button>
          {/if}
          {#if onSearch}
            <Button
              aria-label={$t('Search or jump to…')}
              class="hidden max-[767px]:inline-flex"
              onclick={onSearch}
              size="icon"
              title={$t('Search or jump to…')}
              type="button"
              variant="ghost"
            >
              <Search />
            </Button>
          {/if}
        </div>
      </header>
      <main bind:this={mainContent} class="workspace-main" id="main-content" tabindex="-1">
        {@render children()}
      </main>
    </div>

    {#if hasDesktopTodoRail}
      {#if showDesktopTodoRail}
        <div
          class="rail-handle"
          role="slider"
          tabindex="0"
          dir="rtl"
          aria-label={$t('Resize Todo panel')}
          aria-controls="todo-panel"
          aria-valuemin={minWidth}
          aria-valuemax={maxWidth}
          aria-valuenow={railWidth}
          aria-valuetext={railWidth + ' px'}
          onkeydown={resizeByKey}
          onpointerdown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag = { x: event.clientX, width: railWidth };
          }}
          onpointermove={(event) => {
            if (drag && event.isPrimary) resize(drag.width + drag.x - event.clientX);
          }}
          onlostpointercapture={() => {
            drag = null;
            persist(widthKey, railWidth);
          }}
        ></div>
      {/if}
      <aside
        aria-hidden={!showDesktopTodoRail}
        aria-label={$t('Todo tasks')}
        class="todo-rail auto-hide-scrollbar"
        id="todo-panel"
        inert={!showDesktopTodoRail}
        tabindex="-1"
        {@attach autoHideScrollbar}
      >
        <header class="todo-rail-header">
          <h2 class="todo-rail-title">{$t('Todo')}</h2>
          <div class="todo-rail-actions">
            <Button
              aria-label={$t('Open all tasks')}
              href="/tasks"
              onclick={(event) => {
                event.preventDefault();
                onNavigate('tasks');
              }}
              size="icon-sm"
              title={$t('Open all tasks')}
              variant="ghost"
            >
              <ArrowUpRight aria-hidden="true" />
            </Button>
            {#if onToggleTodoRail}
              <Button
                aria-label={$t('Hide Todo panel')}
                onclick={onToggleTodoRail}
                size="icon-sm"
                title={$t('Hide Todo panel')}
                variant="ghost"
              >
                <PanelRightClose aria-hidden="true" />
              </Button>
            {/if}
          </div>
        </header>
        <div class="todo-content">
          {@render todoBoard(onTodoCount)}
        </div>
      </aside>
    {/if}
  </div>
</div>

{#if hasCompactTodoDrawer}
  <Sheet.Root bind:open={todoDrawerOpen} onOpenChange={handleTodoDrawerOpenChange}>
    <Sheet.Content
      class="w-full max-w-[22rem] overflow-y-auto p-4 pb-[calc(4rem+env(safe-area-inset-bottom))] sm:max-w-sm"
      id="todo-panel"
    >
      <Sheet.Header class="mb-2 flex-row items-center justify-between pr-8">
        <Sheet.Title>{$t('Todo')}</Sheet.Title>
        <Sheet.Description class="sr-only"
          >{$t('Review and manage your current tasks.')}</Sheet.Description
        >
        <Button
          aria-label={$t('Open all tasks')}
          href="/tasks"
          onclick={(event) => {
            event.preventDefault();
            todoDrawerOpen = false;
            onNavigate('tasks');
          }}
          size="sm"
          variant="ghost"
        >
          {$t('Open all tasks')}
          <ArrowUpRight data-icon="inline-end" aria-hidden="true" />
        </Button>
      </Sheet.Header>
      {@render todoBoard()}
    </Sheet.Content>
  </Sheet.Root>
{/if}

{#snippet todoBoard(onCount?: (count: number | null) => void)}
  {#await import('./TaskBoard.svelte')}
    <p role="status">{$t('Loading tasks…')}</p>
  {:then { default: TaskBoard }}
    <TaskBoard {onCount} mode="todo" {refreshToken} today={session.workspace.today} />
  {:catch}
    <p role="alert">{$t('Unable to load tasks.')}</p>
  {/await}
{/snippet}

<style>
  .app-shell {
    --sidebar-rail-width: 52px;
    --mobile-navigation-content-height: 56px;
    --mobile-navigation-safe-space: max(12px, env(safe-area-inset-bottom));

    display: grid;
    height: 100%;
    min-height: 0;
    grid-template-columns: 216px minmax(0, 1fr);
    overflow: hidden;
    background:
      radial-gradient(
        ellipse at top left,
        color-mix(in oklab, var(--primary) 7%, transparent),
        transparent 58%
      ),
      var(--sidebar);
  }

  .app-shell.sidebar-collapsed {
    grid-template-columns: var(--sidebar-rail-width) minmax(0, 1fr);
  }

  .skip-link {
    position: fixed;
    top: 12px;
    left: 12px;
    z-index: 110;
    padding: 9px 13px;
    color: var(--background);
    background: var(--foreground);
    border-radius: var(--radius-md);
    font-size: 13px;
    font-weight: 600;
    transform: translateY(calc(-100% - 20px));
    transition: transform 120ms ease;
  }

  .skip-link:focus-visible {
    transform: translateY(0);
  }

  .workspace-stage {
    position: relative;
    display: grid;
    min-width: 0;
    min-height: 0;
    grid-template-columns: minmax(0, 1fr);
    overflow: hidden;
    background: var(--background);
  }

  @media (min-width: 768px) {
    .workspace-stage {
      border-left: 1px solid var(--border);
    }
  }

  .rail-handle {
    position: absolute;
    z-index: 19;
    inset-block: 0;
    right: calc(var(--todo-width) - 5px);
    width: 10px;
    cursor: col-resize;
    touch-action: none;
  }

  .rail-handle::after {
    content: '';
    display: block;
    width: 2px;
    height: 100%;
    margin: auto;
  }

  .rail-handle:is(:hover, :focus-visible),
  .resizing .rail-handle {
    outline: none;
  }

  .rail-handle:is(:hover, :focus-visible)::after,
  .resizing .rail-handle::after {
    background: var(--primary);
  }

  .workspace-stage.resizing {
    transition: none;
    user-select: none;
  }

  .workspace-column {
    min-width: 0;
    min-height: 0;
    overflow-x: hidden;
    overflow-y: auto;
  }

  .workspace-column:has(
    > .workspace-main > :global(.notes-page:not([hidden])),
    > .workspace-main > :global(.archive-page:not([hidden]))
  ) {
    background: var(--feed-canvas);
    --glass-bar: color-mix(in oklab, var(--feed-canvas) 87%, transparent);
  }

  @media (prefers-reduced-transparency: reduce) {
    .workspace-column:has(
      > .workspace-main > :global(.notes-page:not([hidden])),
      > .workspace-main > :global(.archive-page:not([hidden]))
    ) {
      --glass-bar: var(--feed-canvas);
    }
  }

  .workspace-main {
    min-width: 0;
  }

  @media (min-width: 1024px) {
    /* Let the desktop Library split view own its two independent pane scrollbars. */
    .workspace-column:has(> .workspace-main > :global(.library-page:not([hidden]))) {
      overflow: clip;
    }

    .workspace-main:has(> :global(.library-page:not([hidden]))) {
      height: 100%;
    }
  }

  .workspace-main:focus {
    outline: none;
  }

  .compact-topbar {
    display: none;
  }

  .compact-topbar-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .todo-rail {
    position: sticky;
    top: 0;
    z-index: 18;
    display: flex;
    min-width: 0;
    height: 100%;
    flex-direction: column;
    overflow-x: hidden;
    overflow-y: auto;
    background: var(--card);
    border-left: 1px solid var(--border);
  }

  .todo-rail-header {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    min-height: 44px;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    background: var(--card);
    border-bottom: 1px solid var(--border);
    padding-inline: 16px 12px;
  }

  .todo-rail-title {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--foreground);
  }

  .todo-rail-actions {
    display: flex;
    align-items: center;
    gap: 2px;
    color: var(--muted-foreground);
  }

  .todo-content {
    width: 100%;
    min-width: 0;
    padding: 14px 12px 24px;
  }

  @media (min-width: 1200px) {
    .workspace-stage.has-todo-rail {
      grid-template-columns: minmax(0, 1fr) 0px;
    }

    .workspace-stage.has-todo-rail.todo-rail-open {
      grid-template-columns: minmax(0, 1fr) var(--todo-width);
    }

    .workspace-stage.has-todo-rail .todo-rail {
      opacity: 0;
      border-left-color: transparent;
      pointer-events: none;
      transform: translateX(12px);
      visibility: hidden;
      transition:
        opacity 140ms ease,
        transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1),
        border-color 140ms ease,
        visibility 180ms step-end;
    }

    .workspace-stage.has-todo-rail.todo-rail-open .todo-rail {
      opacity: 1;
      border-left-color: var(--border);
      pointer-events: auto;
      transform: translateX(0);
      visibility: visible;
      transition:
        opacity 160ms ease,
        transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1),
        border-color 160ms ease,
        visibility 0ms step-start;
    }
  }

  @media (min-width: 1200px) and (prefers-reduced-motion: no-preference) {
    .app-shell,
    .workspace-stage.has-todo-rail:not(.resizing) {
      transition: grid-template-columns 180ms cubic-bezier(0.2, 0.8, 0.2, 1);
    }
  }

  @media (max-width: 1199px) {
    .app-shell,
    .app-shell.sidebar-collapsed {
      grid-template-columns: var(--sidebar-rail-width) minmax(0, 1fr);
    }

    .workspace-stage {
      display: block;
    }

    .workspace-column {
      height: 100%;
    }

    .compact-topbar {
      position: sticky;
      top: 0;
      z-index: 15;
      display: grid;
      min-height: calc(52px + env(safe-area-inset-top));
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
      padding: calc(6px + env(safe-area-inset-top)) 20px 6px;
      background: var(--glass-bar);
      backdrop-filter: var(--bar-blur);
      border-bottom: 1px solid var(--border);
      transition: transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1);
      will-change: transform;
    }

    .compact-topbar > a {
      justify-self: start;
      font-weight: 600;
      letter-spacing: -0.02em;
    }

    .compact-topbar > span {
      font-size: 15px;
      font-weight: 600;
    }

    .compact-topbar > :last-child {
      justify-self: end;
    }

    .todo-rail {
      display: none;
    }
  }

  @media (min-width: 768px) and (max-width: 1199px) {
    .compact-topbar.library-bar {
      display: none;
    }
    .compact-topbar > a {
      display: none;
    }
    .compact-topbar {
      grid-template-columns: 1fr auto;
      min-height: 44px;
    }
  }

  @media (max-width: 767px) {
    .workspace-stage {
      height: 100%;
    }

    .app-shell {
      display: block;
    }

    .compact-topbar {
      min-height: calc(48px + env(safe-area-inset-top));
      padding-top: env(safe-area-inset-top);
      padding-bottom: 0;
      padding-right: calc(16px + env(safe-area-inset-right));
      padding-left: calc(16px + env(safe-area-inset-left));
      background: var(--glass-bar);
    }

    .compact-topbar:not(.topbar-scrolled) {
      border-bottom-color: transparent;
    }

    .compact-topbar.topbar-hidden:not(:focus-within) {
      transform: translateY(-100%);
    }

    .compact-topbar.topbar-hidden:not(:focus-within)::after {
      content: '';
      position: absolute;
      inset: 100% 0 auto;
      height: 12px;
      background: linear-gradient(to bottom, var(--background), transparent);
      pointer-events: none;
    }

    .compact-topbar:focus-within {
      transition: none;
    }

    .compact-topbar > a {
      display: inline-flex;
      align-items: center;
    }

    .compact-topbar-actions :global(button) {
      min-width: 0;
    }

    .workspace-column {
      padding-bottom: calc(
        var(--mobile-navigation-content-height) + var(--mobile-navigation-safe-space)
      );
      scroll-padding-top: calc(48px + env(safe-area-inset-top));
      scroll-padding-bottom: calc(
        var(--mobile-navigation-content-height) + var(--mobile-navigation-safe-space)
      );
    }

    .app-shell.immersive .workspace-column {
      padding-bottom: 0;
      scroll-padding-block: 0;
    }
  }

  .app-shell.immersive :global(.sidebar),
  .app-shell.immersive .compact-topbar {
    display: none;
  }

  @media (min-width: 768px) {
    .app-shell.immersive {
      grid-template-columns: minmax(0, 1fr);
    }

    .app-shell.immersive .workspace-stage {
      border-left: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .skip-link,
    .compact-topbar,
    .workspace-stage.has-todo-rail .todo-rail {
      transition-duration: 0.01ms;
    }
  }
</style>
