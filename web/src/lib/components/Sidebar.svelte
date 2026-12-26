<script lang="ts">
  import { getLocale } from '$lib/locale';

  import Archive from '@lucide/svelte/icons/archive';
  import BookOpen from '@lucide/svelte/icons/book-open';
  import FileText from '@lucide/svelte/icons/file-text';
  import ListTodo from '@lucide/svelte/icons/list-todo';
  import LogOut from '@lucide/svelte/icons/log-out';
  import PanelLeftClose from '@lucide/svelte/icons/panel-left-close';
  import PanelLeftOpen from '@lucide/svelte/icons/panel-left-open';
  import Settings from '@lucide/svelte/icons/settings';
  import Search from '@lucide/svelte/icons/search';
  import type { Component } from 'svelte';

  import type { SessionInfo } from '../api/types';
  import { pathForRoute, routeLabel, type ProtectedRoute } from '../routes';
  import { Button } from './ui/button';
  import * as Kbd from './ui/kbd';

  const { t } = getLocale();

  let {
    current,
    session,
    onNavigate,
    onSearch,
    onLogout,
    onToggleCollapsed,
    todoOpen,
    blocked = false,
    collapsed = false,
    compact = false,
    mobile = false,
  }: {
    current: ProtectedRoute;
    session: SessionInfo;
    onNavigate: (route: ProtectedRoute) => void;
    onSearch?: () => void;
    onLogout: () => void | Promise<void>;
    onToggleCollapsed: () => void;
    todoOpen: boolean;
    blocked?: boolean;
    collapsed?: boolean;
    compact?: boolean;
    mobile?: boolean;
  } = $props();

  const roleLabel = { OWNER: 'owner', ADMIN: 'admin', MEMBER: 'member' } as const;

  const coreItems: Array<{
    route: ProtectedRoute;
    icon: Component;
  }> = [
    { icon: FileText, route: 'notes' },
    { icon: ListTodo, route: 'tasks' },
    { icon: BookOpen, route: 'library' },
  ];

  const secondaryItems: Array<{
    route: ProtectedRoute;
    icon: Component;
  }> = [{ icon: Archive, route: 'archive' }];

  const mobileItems: Array<{
    route: ProtectedRoute;
    icon: Component;
  }> = [...coreItems, ...secondaryItems, { icon: Settings, route: 'settings' }];

  function openRoute(event: MouseEvent, route: ProtectedRoute): void {
    event.preventDefault();
    onNavigate(route);
  }

  function focusSearch(): void {
    if (onSearch) onSearch();
    else onNavigate('notes');
  }
</script>

<aside
  class:collapsed
  class:todo-open={todoOpen}
  class="sidebar"
  aria-label={$t('Main navigation')}
  inert={blocked}
>
  <div class="sidebar-header">
    <Button
      aria-controls="sidebar-navigation"
      aria-expanded={!collapsed}
      aria-label={collapsed ? $t('Expand navigation') : $t('Collapse navigation')}
      class="sidebar-toggle"
      onclick={onToggleCollapsed}
      size="icon"
      title={collapsed ? $t('Expand navigation') : $t('Collapse navigation')}
      variant="ghost"
    >
      {#if collapsed}<PanelLeftOpen aria-hidden="true" />{:else}<PanelLeftClose
          aria-hidden="true"
        />{/if}
    </Button>
    <a
      aria-label={$t('Locus Desk home')}
      class="brand"
      href="/"
      inert={collapsed && !compact ? true : undefined}
      onclick={(event) => openRoute(event, 'notes')}
    >
      <span class="brand-mark" aria-hidden="true">L</span>
      <span class="brand-name">Locus Desk</span>
    </a>
  </div>

  <Button
    aria-label={$t('Search or jump to…')}
    class="sidebar-search w-full justify-start max-[1199px]:justify-center max-[767px]:hidden"
    onclick={focusSearch}
    title={$t('Search or jump to…')}
    variant="ghost"
  >
    <Search aria-hidden="true" />
    <span class="sidebar-search-label max-[1199px]:hidden">{$t('Search')}</span>
    <Kbd.Root class="sidebar-search-kbd ml-auto max-[1199px]:hidden">⌘K</Kbd.Root>
  </Button>

  <nav id="sidebar-navigation" class="primary-nav">
    {#if mobile}
      {#each mobileItems as item (item.route)}
        {@const NavIcon = item.icon}
        <a
          aria-current={current === item.route ? 'page' : undefined}
          aria-label={$t(routeLabel[item.route])}
          class:active={current === item.route}
          class="nav-item"
          href={pathForRoute(item.route)}
          onclick={(event) => openRoute(event, item.route)}
          title={$t(routeLabel[item.route])}
        >
          <NavIcon aria-hidden="true" />
          <span aria-hidden="true">{$t(routeLabel[item.route])}</span>
        </a>
      {/each}
    {:else}
      <div class="nav-group">
        {#each coreItems as item (item.route)}
          {@const NavIcon = item.icon}
          <a
            aria-current={current === item.route ? 'page' : undefined}
            aria-label={$t(routeLabel[item.route])}
            class:active={current === item.route}
            class="nav-item"
            href={pathForRoute(item.route)}
            onclick={(event) => openRoute(event, item.route)}
            title={$t(routeLabel[item.route])}
          >
            <NavIcon aria-hidden="true" />
            <span aria-hidden="true">{$t(routeLabel[item.route])}</span>
          </a>
        {/each}
      </div>

      <div class="nav-divider" role="separator" aria-hidden="true"></div>

      <div class="nav-group" aria-label={$t('Secondary navigation')}>
        {#each secondaryItems as item (item.route)}
          {@const NavIcon = item.icon}
          <a
            aria-current={current === item.route ? 'page' : undefined}
            aria-label={$t(routeLabel[item.route])}
            class:active={current === item.route}
            class="nav-item"
            href={pathForRoute(item.route)}
            onclick={(event) => openRoute(event, item.route)}
            title={$t(routeLabel[item.route])}
          >
            <NavIcon aria-hidden="true" />
            <span aria-hidden="true">{$t(routeLabel[item.route])}</span>
          </a>
        {/each}
      </div>
    {/if}
  </nav>

  <div class="sidebar-footer">
    <div class="sidebar-user">
      <span class="user-avatar" aria-hidden="true"
        >{session.user.username.slice(0, 1).toUpperCase()}</span
      >
      <span>
        <strong>{session.user.username}</strong>
        <small>{$t(roleLabel[session.workspace.role])}</small>
      </span>
    </div>
    <div class="sidebar-account-actions">
      <Button
        aria-label={$t('Settings')}
        aria-current={current === 'settings' ? 'page' : undefined}
        href="/settings"
        onclick={(event) => openRoute(event, 'settings')}
        size="icon"
        title={$t('Settings')}
        variant={current === 'settings' ? 'secondary' : 'ghost'}
      >
        <Settings aria-hidden="true" />
      </Button>
      <Button
        aria-label={$t('Sign out')}
        onclick={() => void onLogout()}
        size="icon"
        title={$t('Sign out')}
        variant="ghost"
      >
        <LogOut aria-hidden="true" />
      </Button>
    </div>
  </div>
</aside>

<style>
  .sidebar {
    --sidebar-padding: 12px;
    --sidebar-icon-column: calc(var(--sidebar-rail-width, 64px) - 2 * var(--sidebar-padding));

    position: sticky;
    top: 0;
    z-index: 20;
    display: flex;
    min-width: 0;
    height: 100vh;
    height: 100dvh;
    flex-direction: column;
    padding: var(--sidebar-padding);
    overflow-x: hidden;
    overflow-y: auto;
    background: var(--sidebar);
    border-right: 1px solid var(--border);
    scrollbar-width: thin;
  }

  .brand {
    display: flex;
    min-height: 40px;
    gap: 8px;
    align-items: center;
    padding: 0;
    font-size: 13px;
    font-weight: 600;
    letter-spacing: -0.02em;
    white-space: nowrap;
  }

  .sidebar-header {
    display: flex;
    min-height: 34px;
    align-items: center;
    margin-bottom: 10px;
  }

  .brand-mark {
    display: grid;
    width: 24px;
    height: 24px;
    flex: none;
    color: var(--primary-foreground);
    background: var(--primary);
    border-radius: var(--radius-md);
    font-size: 12px;
    font-weight: 600;
    place-items: center;
  }

  .primary-nav {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .nav-group {
    display: grid;
    gap: 2px;
  }

  .nav-divider {
    height: 1px;
    margin: 4px 6px;
    background: var(--border);
  }

  .nav-item {
    position: relative;
    display: flex;
    width: 100%;
    min-height: 30px;
    gap: 8px;
    align-items: center;
    padding: 5px 8px;
    line-height: 18px;
    color: var(--muted-foreground);
    background: transparent;
    border: 0;
    border-radius: var(--radius-md);
    font-size: 13px;
    font-weight: 500;
    text-align: left;
    transition:
      color 150ms ease,
      background-color 150ms ease;
  }

  .nav-item:hover {
    color: var(--foreground);
    background: var(--muted);
  }

  .nav-item.active {
    color: var(--foreground);
    background: var(--accent);
    font-weight: 600;
  }

  .nav-item :global(svg) {
    width: 16px;
    height: 16px;
    flex: none;
    stroke-width: 1.75;
  }

  .sidebar :global(.sidebar-search) {
    height: 30px;
    min-height: 30px;
    gap: 8px;
    padding: 5px 8px;
    margin-bottom: 10px;
    color: var(--muted-foreground);
    background: var(--card);
    border: 1px solid var(--border);
    font-size: 13px;
    font-weight: 400;
    transition:
      background-color 150ms ease,
      border-color 150ms ease,
      color 150ms ease;
  }

  .sidebar :global(.sidebar-search:hover) {
    color: var(--foreground);
    border-color: var(--input);
  }

  .sidebar :global(.sidebar-search svg) {
    stroke-width: 1.75;
  }

  .sidebar-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 0 0;
    margin-top: auto;
    border-top: 1px solid var(--border);
  }

  .sidebar-user {
    display: flex;
    flex: 1;
    min-width: 0;
    gap: 8px;
    align-items: center;
  }

  .sidebar-account-actions {
    display: flex;
    flex: none;
    gap: 4px;
  }

  .sidebar-user > span:last-child {
    display: grid;
    min-width: 0;
  }

  .sidebar-user strong {
    overflow: hidden;
    font-size: 12px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sidebar-user small {
    overflow: hidden;
    color: var(--muted-foreground);
    font-size: 11px;
    text-overflow: ellipsis;
    text-transform: capitalize;
    white-space: nowrap;
  }

  .user-avatar {
    display: grid;
    width: 24px;
    height: 24px;
    flex: none;
    color: var(--foreground);
    background: var(--accent);
    border-radius: 50%;
    font-size: 11px;
    font-weight: 600;
    place-items: center;
  }

  @media (min-width: 1200px) {
    .sidebar-header {
      position: sticky;
      top: 0;
      z-index: 1;
      display: grid;
      min-height: 40px;
      grid-template-columns: var(--sidebar-icon-column) minmax(0, 1fr);
      background: var(--sidebar);
    }

    .sidebar-header :global(.sidebar-toggle) {
      justify-self: center;
    }

    .sidebar-header .brand,
    .sidebar-user {
      min-width: 0;
      padding-inline-start: 6px;
    }

    .nav-item,
    .sidebar :global(.sidebar-search) {
      padding-inline: calc((var(--sidebar-icon-column) - 16px) / 2);
    }

    .sidebar-account-actions {
      gap: 2px;
    }

    .nav-item > span,
    .sidebar :global(.sidebar-search-label),
    .sidebar :global(.sidebar-search-kbd) {
      flex: none;
      white-space: nowrap;
    }

    .sidebar.collapsed .brand,
    .sidebar.collapsed .nav-item > span,
    .sidebar.collapsed :global(.sidebar-search-label),
    .sidebar.collapsed :global(.sidebar-search-kbd) {
      opacity: 0;
      transform: translateX(-4px);
    }

    .sidebar.collapsed .sidebar-user {
      display: none;
    }

    .sidebar.collapsed .sidebar-footer {
      justify-content: center;
    }

    .sidebar.collapsed .sidebar-account-actions {
      flex-direction: column;
    }
  }

  @media (min-width: 1200px) and (prefers-reduced-motion: no-preference) {
    .brand,
    .nav-item > span,
    .sidebar-user,
    .sidebar :global(.sidebar-search-label),
    .sidebar :global(.sidebar-search-kbd) {
      transition:
        opacity 150ms ease,
        transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1);
    }
  }

  @media (max-width: 1199px) {
    .sidebar {
      padding: 12px 10px;
    }

    .brand {
      justify-content: center;
      padding: 0;
      margin-bottom: 0;
    }

    .sidebar-header {
      margin-bottom: 14px;
      justify-content: center;
    }

    .sidebar :global(.sidebar-toggle) {
      display: none;
    }

    .brand-name,
    .nav-item > span,
    .sidebar-user {
      display: none;
    }

    .nav-item {
      justify-content: center;
      padding-inline: 0;
    }

    .sidebar-footer {
      justify-content: center;
    }

    .sidebar-account-actions {
      flex-direction: column;
    }
  }

  @media (max-width: 767px) {
    .sidebar {
      position: fixed;
      top: auto;
      right: 0;
      bottom: 0;
      left: 0;
      z-index: 40;
      display: block;
      width: 100%;
      height: calc(
        var(--mobile-navigation-content-height, 56px) +
          var(--mobile-navigation-safe-space, max(8px, env(safe-area-inset-bottom)))
      );
      padding: 0 calc(12px + env(safe-area-inset-right))
        var(--mobile-navigation-safe-space, max(8px, env(safe-area-inset-bottom)))
        calc(12px + env(safe-area-inset-left));
      overflow: visible;
      background: var(--sidebar);
      border-right: 0;
      border-top: 1px solid var(--border);
    }

    .sidebar-header,
    .sidebar-footer {
      display: none;
    }

    .primary-nav {
      position: relative;
      z-index: 2;
      display: grid;
      width: min(100%, 440px);
      height: var(--mobile-navigation-content-height, 56px);
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 2px;
      padding: 4px;
      margin-inline: auto;
      overflow: hidden;
      background: var(--sidebar);
      border: 0;
      border-radius: 0;
    }

    .primary-nav .nav-item {
      display: flex;
      min-height: 48px;
      flex-direction: column;
      gap: 4px;
      padding: 4px;
      color: var(--muted-foreground);
      background: transparent;
      border: 0;
      border-radius: 8px;
      font-size: 11px;
      font-weight: 500;
      line-height: 1;
      transition:
        color 180ms ease,
        background-color 180ms ease,
        transform 160ms cubic-bezier(0.2, 0.8, 0.2, 1);
    }

    .primary-nav .nav-item > span {
      display: inline;
    }

    .primary-nav .nav-item :global(svg) {
      width: 18px;
      height: 18px;
      stroke-width: 1.8;
    }

    @media (hover: hover) {
      .primary-nav .nav-item:hover {
        color: var(--foreground);
        background: color-mix(in oklab, var(--muted) 48%, transparent);
      }
    }

    .primary-nav .nav-item.active,
    .primary-nav .nav-item.active:hover {
      color: var(--foreground);
      background: var(--accent);
      font-weight: 600;
    }

    .primary-nav .nav-item:active {
      transform: scale(0.97);
    }

    .primary-nav .nav-item:focus-visible {
      outline: 2px solid var(--foreground);
      outline-offset: -3px;
    }
  }
</style>
