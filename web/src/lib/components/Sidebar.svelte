<script lang="ts">
  import { getLocale } from '$lib/locale';

  import Archive from '@lucide/svelte/icons/archive';
  import BookOpen from '@lucide/svelte/icons/book-open';
  import FileText from '@lucide/svelte/icons/file-text';
  import ListTodo from '@lucide/svelte/icons/list-todo';
  import Settings from '@lucide/svelte/icons/settings';
  import Search from '@lucide/svelte/icons/search';
  import type { Component } from 'svelte';

  import type { SessionInfo } from '../api/types';
  import { pathForRoute, routeLabel, type ProtectedRoute } from '../routes';
  import { autoHideScrollbar } from '../utils/scrollbar';
  import { Button } from './ui/button';

  const { t } = getLocale();

  let {
    current,
    session,
    onNavigate,
    onSearch,
    onToggleCollapsed,
    todoOpen,
    blocked = false,
    collapsed = false,
    mobile = false,
  }: {
    current: ProtectedRoute;
    session: SessionInfo;
    onNavigate: (route: ProtectedRoute) => void;
    onSearch?: () => void;
    onToggleCollapsed: () => void;
    todoOpen: boolean;
    blocked?: boolean;
    collapsed?: boolean;
    mobile?: boolean;
  } = $props();

  const roleLabel = { OWNER: 'owner', ADMIN: 'admin', MEMBER: 'member' } as const;

  const coreItems: Array<{
    route: ProtectedRoute;
    icon: Component;
  }> = [
    { icon: FileText, route: 'notes' },
    { icon: BookOpen, route: 'library' },
    { icon: ListTodo, route: 'tasks' },
  ];

  const mobileItems = [
    ...coreItems,
    { icon: Archive, route: 'archive' },
    { icon: Settings, route: 'settings' },
  ] as const;

  const activeMobileIndex = $derived(mobileItems.findIndex((item) => item.route === current));

  let gesture = $state<{
    id: number;
    startX: number;
    center: number;
    dragging: boolean;
    index: number;
    step: number;
    position: number;
  } | null>(null);
  let suppressClick = false;
  // Keep taps on the current route until click commits the new one.
  const indicatorIndex = $derived(gesture?.dragging ? gesture.position : activeMobileIndex);
  const pressed = $derived(gesture?.dragging || gesture?.index === activeMobileIndex);

  $effect(() => {
    current;
    mobile;
    blocked;
    gesture = null;
  });

  function pressItem(event: PointerEvent, index: number): void {
    if (!event.isPrimary || event.button !== 0 || gesture) return;
    suppressClick = false;
    const link = event.currentTarget as HTMLAnchorElement;
    const { left, width } = link.getBoundingClientRect();
    if (!width) return;
    link.setPointerCapture(event.pointerId);
    gesture = {
      id: event.pointerId,
      startX: event.clientX,
      index,
      center: left + width / 2,
      dragging: false,
      step: link.matches(':dir(rtl)') ? -width : width,
      position: index,
    };
  }

  function dragItem(event: PointerEvent): void {
    if (!gesture || gesture.id !== event.pointerId) return;
    const delta = event.clientX - gesture.startX;
    if (!gesture.dragging && Math.abs(delta) < 5) return;
    gesture.dragging = true;
    gesture.position = Math.max(
      0,
      Math.min(
        mobileItems.length - 1,
        gesture.index + (event.clientX - gesture.center) / gesture.step,
      ),
    );
  }

  function releaseItem(event: PointerEvent): void {
    if (!gesture || gesture.id !== event.pointerId) return;
    dragItem(event);
    suppressClick = gesture.dragging;
    const route = mobileItems[Math.round(gesture.position)].route;
    gesture = null;
    if (suppressClick && route !== current) onNavigate(route);
  }

  function cancelItem(event: PointerEvent): void {
    if (gesture?.id === event.pointerId) gesture = null;
  }

  function openRoute(event: MouseEvent, route: ProtectedRoute): void {
    event.preventDefault();
    onNavigate(route);
  }

  function focusSearch(): void {
    if (onSearch) onSearch();
    else onNavigate('notes');
  }
</script>

{#snippet navLink(route: ProtectedRoute, Icon: Component, iconOnly = false)}
  <a
    aria-current={current === route ? 'page' : undefined}
    aria-label={$t(routeLabel[route])}
    class={['nav-item', { active: current === route }]}
    href={pathForRoute(route)}
    onclick={(event) => openRoute(event, route)}
    title={$t(routeLabel[route])}
  >
    <Icon aria-hidden="true" />
    {#if !iconOnly}<span aria-hidden="true">{$t(routeLabel[route])}</span>{/if}
  </a>
{/snippet}

<aside
  class={['sidebar auto-hide-scrollbar', { collapsed, 'todo-open': todoOpen }]}
  aria-label={$t('Main navigation')}
  inert={blocked}
  {@attach autoHideScrollbar}
>
  <div class="sidebar-header">
    <a
      aria-label={$t('Locus Desk home')}
      class="brand"
      href="/"
      onclick={(event) => openRoute(event, 'notes')}
    >
      Locus Desk
    </a>
    <Button
      aria-label={$t('Search or jump to…')}
      class="sidebar-search rounded-full"
      onclick={focusSearch}
      size="icon-lg"
      title={$t('Search or jump to…')}
      variant="ghost"
    >
      <Search aria-hidden="true" strokeWidth={1.75} />
    </Button>
    <Button
      aria-controls="sidebar-navigation"
      aria-expanded={!collapsed}
      aria-label={collapsed ? $t('Expand navigation') : $t('Collapse navigation')}
      class="sidebar-toggle rounded-full"
      onclick={onToggleCollapsed}
      size="icon-lg"
      title={collapsed ? $t('Expand navigation') : $t('Collapse navigation')}
      variant="ghost"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <rect x="2.5" y="2.5" width="15" height="15" rx="3.5" />
        <path d="M6 6v8" />
        {#if collapsed}
          <path d="m11 7.75 3 2.25-3 2.25" />
        {/if}
      </svg>
    </Button>
  </div>

  <nav
    id="sidebar-navigation"
    class={['primary-nav', { pressed, dragging: gesture?.dragging }]}
    style:--active-index={mobile && activeMobileIndex >= 0 ? indicatorIndex : undefined}
    style:--nav-item-count={mobile ? mobileItems.length : undefined}
  >
    {#if mobile}
      {#if activeMobileIndex >= 0}
        <div class="mobile-nav-indicator" aria-hidden="true"></div>
      {/if}
      {#each mobileItems as item, index (item.route)}
        {const NavIcon = $derived(item.icon)}
        <a
          aria-current={current === item.route ? 'page' : undefined}
          aria-label={$t(routeLabel[item.route])}
          class={['nav-item', { active: index === Math.round(indicatorIndex) }]}
          href={pathForRoute(item.route)}
          draggable="false"
          onpointerdown={(event) => pressItem(event, index)}
          onpointermove={dragItem}
          onpointerup={releaseItem}
          onpointercancel={cancelItem}
          onlostpointercapture={cancelItem}
          onclick={(event) => {
            // Pointer capture can deliver a click to the original link after a drag.
            if (suppressClick && event.detail > 0) event.preventDefault();
            else openRoute(event, item.route);
          }}
          title={$t(routeLabel[item.route])}
        >
          <NavIcon aria-hidden="true" />
          <span aria-hidden="true">{$t(routeLabel[item.route])}</span>
        </a>
      {/each}
    {:else}
      <div class="nav-group">
        <div class="nav-label">{$t('Workspace')}</div>
        {#each coreItems as item (item.route)}
          {@render navLink(item.route, item.icon)}
        {/each}
      </div>

      <div class="secondary-nav">
        {@render navLink('archive', Archive)}
      </div>
    {/if}
  </nav>

  {#if !mobile}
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
      {@render navLink('settings', Settings, true)}
    </div>
  {/if}
</aside>

<style>
  .sidebar {
    --sidebar-padding: 10px;
    --sidebar-icon-column: calc(var(--sidebar-rail-width, 52px) - 2 * var(--sidebar-padding));

    position: sticky;
    top: 0;
    z-index: 20;
    display: flex;
    min-width: 0;
    height: 100%;
    flex-direction: column;
    padding: 0 var(--sidebar-padding) var(--sidebar-padding);
    overflow-x: hidden;
    overflow-y: auto;
    background: transparent;
  }

  .brand {
    display: flex;
    min-height: 40px;
    align-items: center;
    font-size: 15px;
    font-weight: 600;
    letter-spacing: -0.02em;
    white-space: nowrap;
  }

  .sidebar-header {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    min-height: 44px;
    align-items: center;
    margin-bottom: 10px;
  }

  .sidebar-header :global(button) {
    justify-self: center;
    background: transparent;
    color: var(--muted-foreground);
  }

  .sidebar-header :global(button:is(:hover, :focus-visible)) {
    background: color-mix(in oklab, var(--foreground) 8%, transparent);
    color: var(--foreground);
  }

  .primary-nav {
    display: flex;
    flex: 1 0 auto;
    flex-direction: column;
    gap: 24px;
  }

  .nav-group {
    display: grid;
    gap: 2px;
  }

  .nav-label {
    padding: 6px 8px 4px;
    color: var(--muted-foreground);
    font: 500 11px/16px var(--font-mono);
    text-transform: uppercase;
    letter-spacing: 0.065em;
  }

  .secondary-nav {
    margin-top: auto;
  }

  .nav-item {
    position: relative;
    display: flex;
    width: 100%;
    min-height: 32px;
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
    background: light-dark(
      color-mix(in oklab, var(--primary) 22%, var(--sidebar)),
      color-mix(in oklab, var(--primary) 30%, var(--sidebar))
    );
    font-weight: 600;
  }

  .nav-item.active :global(svg) {
    color: var(--primary);
  }

  .nav-item :global(svg) {
    width: 16px;
    height: 16px;
    flex: none;
    stroke-width: 1.75;
  }

  .sidebar-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex: none;
    padding-top: 10px;
    margin-top: 8px;
    border-top: 1px solid var(--border);
  }

  .sidebar-user {
    display: flex;
    flex: 1;
    min-width: 0;
    gap: 8px;
    align-items: center;
  }

  .sidebar-footer .nav-item {
    flex: none;
    width: var(--sidebar-icon-column);
    justify-content: center;
    padding-inline: 0;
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
    .sidebar-header .brand,
    .sidebar-user {
      min-width: 0;
      padding-inline-start: 6px;
    }

    .nav-item {
      padding-inline: calc((var(--sidebar-icon-column) - 16px) / 2);
    }

    .nav-item > span {
      flex: none;
      white-space: nowrap;
    }

    .sidebar.collapsed .sidebar-header {
      grid-template-columns: minmax(0, 1fr);
      padding-top: 4px;
    }

    .sidebar.collapsed :global(.sidebar-toggle) {
      order: -1;
    }

    .sidebar.collapsed .brand,
    .sidebar.collapsed .nav-label,
    .sidebar.collapsed .nav-item > span,
    .sidebar.collapsed .sidebar-user {
      display: none;
    }

    .sidebar.collapsed .sidebar-footer {
      justify-content: center;
    }
  }

  @media (min-width: 1200px) and (prefers-reduced-motion: no-preference) {
    .brand,
    .nav-item > span,
    .sidebar-user {
      transition:
        opacity 150ms ease,
        transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1);
    }
  }

  @media (max-width: 1199px) {
    .sidebar {
      padding: 0 10px 12px;
    }

    .sidebar-header {
      grid-template-columns: minmax(0, 1fr);
    }

    .sidebar :global(.sidebar-toggle),
    .brand,
    .nav-label,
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
          var(--mobile-navigation-safe-space, max(12px, env(safe-area-inset-bottom)))
      );
      padding: 0 calc(clamp(10px, 3vw, 12px) + env(safe-area-inset-right))
        var(--mobile-navigation-safe-space, max(12px, env(safe-area-inset-bottom)))
        calc(clamp(10px, 3vw, 12px) + env(safe-area-inset-left));
      overflow: visible;
      pointer-events: none;
    }

    .sidebar::before {
      content: '';
      position: absolute;
      inset: -24px 0 0;
      background: linear-gradient(
        to bottom,
        transparent,
        color-mix(in oklab, var(--background) 75%, transparent) 40px,
        var(--background) 80px
      );
    }

    .sidebar-header,
    .sidebar-footer {
      display: none;
    }

    .primary-nav {
      --nav-padding: 4px;
      position: relative;
      z-index: 2;
      display: grid;
      width: min(100%, 420px);
      height: var(--mobile-navigation-content-height, 56px);
      grid-template-columns: repeat(var(--nav-item-count, 5), minmax(0, 1fr));
      gap: 0;
      padding: var(--nav-padding);
      margin-inline: auto;
      overflow: hidden;
      pointer-events: auto;
      touch-action: pan-y pinch-zoom;
      user-select: none;
      -webkit-user-select: none;
      -webkit-touch-callout: none;
      -webkit-tap-highlight-color: transparent;
      background: var(--glass-bar);
      backdrop-filter: var(--bar-blur);
      border: 1px solid color-mix(in oklab, var(--border) 90%, transparent);
      box-shadow:
        var(--shadow-menu),
        inset 0 1px 0 light-dark(oklch(1 0 0 / 0.72), oklch(1 0 0 / 0.08));
      border-radius: 9999px;
    }

    /* Full-pill outer and inner radii stay concentric: r_inner = H/2 - border - padding. */
    .mobile-nav-indicator {
      position: absolute;
      z-index: 0;
      inset-block: var(--nav-padding);
      inset-inline-start: var(--nav-padding);
      width: calc((100% - 2 * var(--nav-padding)) / var(--nav-item-count, 5));
      border-radius: 9999px;
      background: var(--accent);
      box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--primary) 12%, transparent);
      pointer-events: none;
      translate: calc(var(--active-index, 0) * 100%);
      transition:
        translate 280ms cubic-bezier(0.25, 0.85, 0.35, 1),
        scale 220ms ease-out,
        box-shadow 180ms ease;
      will-change: translate, scale;
    }

    .primary-nav.dragging .mobile-nav-indicator {
      transition-duration: 0ms, 220ms, 180ms;
    }

    .primary-nav.pressed .mobile-nav-indicator {
      background:
        linear-gradient(155deg, rgb(255 255 255 / 24%), transparent 55%),
        color-mix(in oklab, var(--accent) 88%, transparent);
      box-shadow:
        inset 0 1px 1px rgb(255 255 255 / 55%),
        inset 0 0 0 1px color-mix(in oklab, var(--primary) 24%, transparent),
        0 2px 6px color-mix(in oklab, var(--primary) 14%, transparent);
    }

    @media (prefers-reduced-motion: no-preference) {
      .primary-nav.pressed .mobile-nav-indicator {
        scale: 1.06 1.12;
      }

      .primary-nav.pressed .nav-item.active {
        transform: scale(1.06);
      }
    }

    .primary-nav:dir(rtl) .mobile-nav-indicator {
      translate: calc(var(--active-index, 0) * -100%);
    }

    .primary-nav .nav-item {
      position: relative;
      z-index: 1;
      display: flex;
      height: 100%;
      min-height: 44px;
      justify-content: center;
      flex-direction: column;
      gap: 3px;
      padding: 4px 2px;
      color: var(--muted-foreground);
      background: transparent;
      border: 0;
      border-radius: 9999px;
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
      white-space: nowrap;
    }

    .primary-nav .nav-item :global(svg) {
      width: 18px;
      height: 18px;
      stroke-width: 1.75;
      transition: stroke-width 180ms ease;
    }

    @media (hover: hover) {
      .primary-nav:not(.pressed) .nav-item:not(.active):hover {
        color: var(--foreground);
        background: color-mix(in oklab, var(--muted) 56%, transparent);
      }
    }

    .primary-nav .nav-item.active {
      color: var(--primary);
      background: transparent;
      box-shadow: none;
      font-weight: 600;
    }

    .primary-nav .nav-item.active :global(svg) {
      stroke-width: 2.1;
    }

    .primary-nav .nav-item:focus-visible {
      outline: 2px solid var(--ring);
      outline-offset: -2px;
    }

    @media (forced-colors: active) {
      .mobile-nav-indicator {
        display: none;
      }

      .primary-nav .nav-item.active {
        outline: 2px solid Highlight;
        outline-offset: -2px;
      }
    }
  }
</style>
