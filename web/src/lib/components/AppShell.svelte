<script lang="ts">
  import { getLocale } from '$lib/locale';

  import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
  import ListTodo from '@lucide/svelte/icons/list-todo';
  import LogOut from '@lucide/svelte/icons/log-out';
  import PanelRightClose from '@lucide/svelte/icons/panel-right-close';
  import Search from '@lucide/svelte/icons/search';
  import { onMount, type Snippet } from 'svelte';

  import type { SessionInfo } from '../api/types';
  import { routeLabel, type ProtectedRoute } from '../routes';
  import Sidebar from './Sidebar.svelte';
  import TaskBoard from './TaskBoard.svelte';
  import * as Alert from './ui/alert';
  import { Button } from './ui/button';
  import * as Sheet from './ui/sheet';

  const { t } = getLocale();

  let {
    current,
    mainContent = $bindable(),
    immersive = false,
    todoRailOpen = true,
    onToggleTodoRail,
    session,
    refreshToken = 0,
    children,
    onNavigate,
    onSearch,
    onLogout,
    notice = null,
    onDismissNotice,
  }: {
    current: ProtectedRoute;
    mainContent?: HTMLElement;
    immersive?: boolean;
    todoRailOpen?: boolean;
    onToggleTodoRail?: () => void;
    session: SessionInfo;
    refreshToken?: number;
    children: Snippet;
    onNavigate: (route: ProtectedRoute, replace?: boolean) => void;
    onSearch?: () => void;
    onLogout: () => void | Promise<void>;
    notice?: string | null;
    onDismissNotice: () => void;
  } = $props();

  let compact = $state(false);
  let mobile = $state(false);
  let sidebarCollapsed = $state(window.localStorage.getItem('locus:sidebar-collapsed') === 'true');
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
    const compactMedia = window.matchMedia('(max-width: 1199px)');
    const mobileMedia = window.matchMedia('(max-width: 767px)');
    const updateCompact = () => {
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
    window.localStorage.setItem('locus:sidebar-collapsed', String(sidebarCollapsed));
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
    {compact}
    {current}
    {mobile}
    {onLogout}
    {onNavigate}
    {onSearch}
    onToggleCollapsed={toggleSidebar}
    {session}
    todoOpen={todoDrawerOpen}
  />

  <div
    class={[
      'workspace-stage',
      { 'has-todo-rail': hasDesktopTodoRail, 'todo-rail-open': showDesktopTodoRail },
    ]}
  >
    <div
      class="workspace-column"
      inert={compact && todoDrawerOpen}
      onscroll={handleWorkspaceScroll}
    >
      <header
        class={[
          'compact-topbar',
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
          <Button
            aria-label={$t('Sign out')}
            class="hidden max-[767px]:inline-flex"
            onclick={() => void onLogout()}
            size="icon"
            title={$t('Sign out')}
            type="button"
            variant="ghost"
          >
            <LogOut />
          </Button>
        </div>
      </header>
      <main bind:this={mainContent} class="workspace-main" id="main-content" tabindex="-1">
        {@render children()}
      </main>
    </div>

    {#if hasDesktopTodoRail}
      <aside
        aria-hidden={!showDesktopTodoRail}
        aria-label={$t('Todo tasks')}
        class="todo-rail"
        id="todo-panel"
        inert={!showDesktopTodoRail}
        tabindex="-1"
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
          <TaskBoard mode="todo" {refreshToken} today={session.workspace.today} />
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
      <TaskBoard mode="todo" {refreshToken} today={session.workspace.today} />
    </Sheet.Content>
  </Sheet.Root>
{/if}

<style>
  .app-shell {
    --sidebar-rail-width: 64px;
    --mobile-navigation-content-height: 56px;
    --mobile-navigation-safe-space: max(8px, env(safe-area-inset-bottom));

    display: grid;
    height: 100%;
    min-height: 0;
    grid-template-columns: 220px minmax(0, 1fr);
    overflow: hidden;
    background: var(--background);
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
  }

  .workspace-column {
    min-width: 0;
    min-height: 0;
    overflow-x: hidden;
    overflow-y: auto;
    scrollbar-width: thin;
  }

  .workspace-main {
    min-width: 0;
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
    padding: 14px 12px 24px;
    overflow-x: hidden;
    overflow-y: auto;
    background: var(--card);
    border-left: 1px solid var(--border);
    scrollbar-width: thin;
  }

  .todo-rail-header {
    display: flex;
    min-height: 30px;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 10px;
    padding-inline: 4px;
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
  }

  @media (min-width: 1200px) {
    .workspace-stage.has-todo-rail {
      grid-template-columns: minmax(0, 1fr) 0px;
    }

    .workspace-stage.has-todo-rail.todo-rail-open {
      grid-template-columns: minmax(0, 1fr) 336px;
    }

    .workspace-stage.has-todo-rail .todo-rail {
      opacity: 0;
      padding-inline: 0;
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
      padding-inline: 12px;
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
    .workspace-stage.has-todo-rail {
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
      height: 100%;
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
      background: var(--sidebar);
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

  @media (max-width: 767px) {
    .app-shell {
      display: block;
    }

    .compact-topbar {
      min-height: calc(48px + env(safe-area-inset-top));
      padding-top: env(safe-area-inset-top);
      padding-bottom: 0;
      padding-right: calc(16px + env(safe-area-inset-right));
      padding-left: calc(16px + env(safe-area-inset-left));
      background: var(--background);
    }

    .compact-topbar:not(.topbar-scrolled) {
      border-bottom-color: transparent;
    }

    .compact-topbar.topbar-hidden:not(:focus-within) {
      transform: translateY(-100%);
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

    .app-shell.immersive :global(.sidebar),
    .app-shell.immersive .compact-topbar {
      display: none;
    }

    .app-shell.immersive .workspace-column {
      padding-bottom: 0;
      scroll-padding-block: 0;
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
