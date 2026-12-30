<script lang="ts">
  import PanelRight from '@lucide/svelte/icons/panel-right';
  import { onMount } from 'svelte';

  import { getSession, login, logout } from './lib/api/auth';
  import { advanceAuthGeneration, ApiClientError, setUnauthorizedHandler } from './lib/api/client';
  import type { SessionInfo } from './lib/api/types';
  import { provideLocale, setDocumentLanguage, type UiError } from './lib/locale';
  import type { MemoListView } from './lib/memo-view';
  import { theme } from './lib/theme';
  import { Button } from './lib/components/ui/button';
  import { Spinner } from './lib/components/ui/spinner';
  import LoginPage from './lib/pages/LoginPage.svelte';
  import CommandPalette from './lib/components/CommandPalette.svelte';
  import {
    isMemoListRoute,
    libraryUidFromPath,
    pathForLibraryItem,
    memoUidFromPath,
    pathForMemo,
    pathForMemoEditor,
    pathForRoute,
    routeFromPath,
    routeLabel,
    safeReturnPath,
    type AppRoute,
    type MemoListRoute,
    type OpenMemo,
    type ProtectedRoute,
    type StaticRoute,
  } from './lib/routes';

  const locale = provideLocale();
  const { language, t } = locale;

  type AuthStatus = 'checking' | 'anonymous' | 'authenticated' | 'error';
  type MemoSource = { route: MemoListRoute; inlineEdit: boolean };

  const TODO_RAIL_STORAGE_KEY = 'locus:todo-rail-open';

  function readTodoRailPreference(): boolean {
    try {
      return window.localStorage.getItem(TODO_RAIL_STORAGE_KEY) !== 'false';
    } catch {
      return true;
    }
  }

  let pathname = $state(window.location.pathname);
  let route = $derived(routeFromPath(pathname));
  let memoEditing = $derived(route === 'memo-editor');
  let memoUid = $derived(memoUidFromPath(pathname, memoEditing));
  let memoSource = $state.raw(readMemoSource());
  let memoExit: { saved: boolean } | undefined;
  let authStatus = $state<AuthStatus>('checking');
  let session = $state<SessionInfo | null>(null);
  let authError = $state<UiError | null>(null);
  let returnPath = $state(safeReturnPath(window.location.pathname));
  let taskRefreshToken = $state(0);
  let immersive = $state(false);
  let mainContent = $state<HTMLElement>();
  let focusMainRequested = $state(false);
  let searchOpen = $state(false);
  let focusComposerOnOpen = $state(true);
  let todoCount = $state<number | null>(null);
  let todoRailOpen = $state(readTodoRailPreference());
  let libraryFocusUid = $state<string | null>(null);
  const historyKey = 'locusMemoView';
  const historyStart = Date.now();
  const memoViews = new Map<string, MemoListView>();
  let nextHistoryId = 0;
  let memoView = $state.raw<MemoListView | undefined>(undefined);
  let sessionGeneration = 0;
  let sessionRefresh: { controller: AbortController; generation: number } | null = null;

  const pageTitle = $derived(
    $t(route === 'memo-editor' ? (memoUid ? 'Edit memo' : 'New memo') : routeLabel[route]),
  );
  const notice = $derived(authError && $t.error(authError.cause, authError.fallback));

  $effect(() => setDocumentLanguage($language));

  $effect(() => {
    if (authStatus === 'authenticated' && route === 'login') {
      queueMicrotask(() => navigate('notes', true));
    }
  });

  $effect(() => {
    if (focusMainRequested && mainContent) {
      mainContent.focus({ preventScroll: true });
      focusMainRequested = false;
    }
  });

  onMount(() => {
    const teardownTheme = theme.init();
    setUnauthorizedHandler(handleUnauthorized);
    memoView = getMemoView(route);
    const handlePopState = () => {
      const nextPath = window.location.pathname;
      const next = routeFromPath(nextPath);
      const view = getMemoView(next, route === next ? memoView : undefined);
      const fromMemo = memoSource?.route === next;
      if (fromMemo && view) {
        view.focusUid = memoUid;
        if (memoEditing && memoSource?.inlineEdit && !memoExit?.saved) view.resumeEditUid = memoUid;
      }
      focusComposerOnOpen = fromMemo && memoEditing && !memoUid;
      const focusMain = authStatus === 'authenticated' && pathname !== nextPath;
      if (memoView !== view) saveMemoScroll();
      memoView = view;
      memoSource = readMemoSource();
      memoExit = undefined;
      pathname = nextPath;
      focusMainRequested = focusMain && !focusComposerOnOpen;
    };
    const handleFocus = () => {
      if (authStatus === 'authenticated') void refreshSession();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && authStatus === 'authenticated') {
        void refreshSession();
      }
    };
    const handleTasksChanged = () => {
      taskRefreshToken += 1;
    };

    window.addEventListener('focus', handleFocus);
    window.addEventListener('popstate', handlePopState);
    window.addEventListener('locus:tasks-changed', handleTasksChanged);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    const sessionRefreshTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && authStatus === 'authenticated') {
        void refreshSession();
      }
    }, 60_000);
    void checkSession();

    return () => {
      teardownTheme();
      window.clearInterval(sessionRefreshTimer);
      setUnauthorizedHandler(null);
      advanceSessionGeneration();
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('locus:tasks-changed', handleTasksChanged);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  });

  async function checkSession(currentSession?: SessionInfo): Promise<void> {
    const generation = sessionGeneration;
    authStatus = 'checking';
    authError = null;
    try {
      const current = currentSession ?? (await getSession());
      if (generation !== sessionGeneration) return;
      await loadLanguage();
      if (generation !== sessionGeneration) return;
      session = current;
      authError = null;
      authStatus = 'authenticated';
      if (route === 'login') navigateToPath(returnPath, true);
    } catch (cause) {
      if (generation !== sessionGeneration) return;
      if (cause instanceof ApiClientError && cause.status === 401) {
        handleUnauthorized();
        return;
      }
      authStatus = 'error';
      authError = { cause, fallback: 'Unable to reach Locus Desk.' };
    }
  }

  async function loadLanguage(): Promise<void> {
    try {
      await locale.load();
    } catch {
      // An unavailable preference can be retried from Settings.
    }
  }

  async function refreshSession(): Promise<void> {
    const generation = sessionGeneration;
    if (sessionRefresh?.generation === generation) return;
    sessionRefresh?.controller.abort();
    const controller = new AbortController();
    sessionRefresh = { controller, generation };
    try {
      const current = await getSession(controller.signal);
      if (generation !== sessionGeneration) return;
      if (session && current.user.uid !== session.user.uid) {
        advanceSessionGeneration();
        memoViews.clear();
        memoView = getMemoView(route);
        void checkSession(current);
        return;
      }
      if (session && current.workspace.today !== session.workspace.today) {
        taskRefreshToken += 1;
      }
      session = current;
      authError = null;
    } catch (cause) {
      if (generation !== sessionGeneration) return;
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      if (!(cause instanceof ApiClientError && cause.status === 401)) {
        authError = { cause, fallback: 'Unable to refresh the workspace.' };
      }
    } finally {
      if (sessionRefresh?.controller === controller) sessionRefresh = null;
    }
  }

  async function handleLogin(username: string, password: string): Promise<SessionInfo> {
    const generation = sessionGeneration;
    const current = await login({ username, password });
    if (generation !== sessionGeneration) return current;
    advanceSessionGeneration();
    const loginGeneration = sessionGeneration;
    await loadLanguage();
    if (loginGeneration !== sessionGeneration) return current;
    session = current;
    authError = null;
    authStatus = 'authenticated';
    navigateToPath(returnPath, true);
    return current;
  }

  async function handleLogout(): Promise<void> {
    const generation = sessionGeneration;
    try {
      await logout();
      if (generation !== sessionGeneration) return;
      handleUnauthorized();
    } catch (cause) {
      if (generation !== sessionGeneration) return;
      authError = { cause, fallback: 'Unable to sign out.' };
    }
  }

  function handleUnauthorized(): void {
    advanceSessionGeneration();
    if (route !== 'login') returnPath = safeReturnPath(pathname);
    memoViews.clear();
    memoView = undefined;
    session = null;
    authStatus = 'anonymous';
    navigate('login', true);
  }

  function advanceSessionGeneration(): void {
    sessionGeneration += 1;
    locale.reset();
    sessionRefresh?.controller.abort();
    sessionRefresh = null;
    advanceAuthGeneration();
  }

  function getMemoView(next: AppRoute, currentView?: MemoListView): MemoListView | undefined {
    if (!isMemoListRoute(next)) return;
    let id: string | undefined = window.history.state?.[historyKey];
    if (!id || !memoViews.has(id)) {
      id = `${historyStart}-${++nextHistoryId}`;
      window.history.replaceState({ ...window.history.state, [historyKey]: id }, '');
      memoViews.set(id, currentView ?? { query: '', tag: '', pages: 1, scrollTop: 0 });
    }
    return memoViews.get(id);
  }

  function saveMemoScroll(): void {
    if (!memoView) return;
    const scroller = document
      .getElementById('main-content')
      ?.closest<HTMLElement>('.workspace-column');
    if (scroller) memoView.scrollTop = scroller.scrollTop;
  }

  function navigate(next: StaticRoute, replace = false): void {
    navigateToPath(pathForRoute(next), replace);
  }

  function navigateToPath(path: string, replace: boolean, source?: MemoSource): void {
    const next = routeFromPath(path);
    immersive = false;
    searchOpen = false;
    focusComposerOnOpen = route === 'login' && next === 'notes';
    const focusMain = authStatus === 'authenticated' && pathname !== path && !focusComposerOnOpen;
    if (window.location.pathname !== path) {
      saveMemoScroll();
      if (replace) {
        window.history.replaceState({}, '', path);
      } else {
        window.history.pushState(
          source ? { memoSource: source.route, inlineEdit: source.inlineEdit } : {},
          '',
          path,
        );
      }
      memoView = getMemoView(next);
    }
    memoSource = readMemoSource();
    memoExit = undefined;
    pathname = path;
    focusMainRequested = focusMain;
  }

  function readMemoSource(): MemoSource | undefined {
    const source: unknown = window.history.state?.memoSource;
    if (isMemoListRoute(source))
      return { route: source, inlineEdit: window.history.state?.inlineEdit === true };
  }

  const openMemo: OpenMemo = (uid, mode = 'view') => {
    if (!isMemoListRoute(route)) return;
    const path = mode === 'view' ? uid && pathForMemo(uid) : pathForMemoEditor(uid);
    if (!path) return;
    navigateToPath(path, false, { route, inlineEdit: mode === 'expand' });
  };

  function leaveMemo(fallback: MemoListRoute, saved = false): void {
    if (memoExit) return;
    memoExit = { saved };
    if (memoSource) window.history.back();
    else navigate(fallback, true);
  }

  function openSearch(): void {
    if (authStatus !== 'authenticated') return;
    searchOpen = true;
  }

  function openSearchResult(uid: string): void {
    searchOpen = false;
    const source = isMemoListRoute(route) ? { route, inlineEdit: false } : undefined;
    navigateToPath(pathForMemo(uid), false, source);
  }

  function openNewMemoFromPalette(): void {
    searchOpen = false;
    const source = isMemoListRoute(route) ? { route, inlineEdit: false } : undefined;
    navigateToPath(pathForMemoEditor(), false, source);
  }

  function openLibraryItemFromPalette(uid: string): void {
    searchOpen = false;
    libraryFocusUid = uid;
    if (route !== 'library' || libraryUidFromPath(pathname)) navigate('library');
  }

  function toggleTodoRail(): void {
    todoRailOpen = !todoRailOpen;
    try {
      window.localStorage.setItem(TODO_RAIL_STORAGE_KEY, String(todoRailOpen));
    } catch {
      // Keep the updated panel state in memory if storage is unavailable.
    }
  }

  function handleGlobalKeydown(event: KeyboardEvent): void {
    if (authStatus !== 'authenticated' || event.defaultPrevented) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLocaleLowerCase() === 'k') {
      event.preventDefault();
      if (searchOpen) searchOpen = false;
      else openSearch();
    }
  }
</script>

<svelte:head><title>{pageTitle} · Locus Desk</title></svelte:head>
<svelte:window onkeydown={handleGlobalKeydown} />

{#if authStatus === 'checking'}
  {@render openingWorkspace()}
{:else if authStatus === 'error'}
  <main
    class="boot-screen grid min-h-dvh place-content-center justify-items-center gap-4 px-8 py-[calc(2rem+env(safe-area-inset-top))] text-center"
  >
    <img src="/icons/logo.svg" width="32" height="32" alt="" />
    <div class="grid max-w-md gap-1.5">
      <h1 class="text-xl font-semibold tracking-tight">{$t('Workspace unavailable')}</h1>
      <p class="text-sm leading-6 text-muted-foreground">{notice}</p>
    </div>
    <Button onclick={() => void checkSession()}>{$t('Try again')}</Button>
  </main>
{:else if authStatus === 'anonymous' || !session}
  <LoginPage onLogin={handleLogin} />
{:else if memoUid || memoEditing}
  <main
    bind:this={mainContent}
    class="h-full overflow-y-auto scroll-pt-[calc(4rem+env(safe-area-inset-top))]"
    id="main-content"
    tabindex="-1"
  >
    {#await import('./lib/pages/MemoFocusPage.svelte')}
      {@render openingPage()}
    {:then { default: MemoFocusPage }}
      {#key pathname}
        <MemoFocusPage
          uid={memoUid}
          editing={memoEditing}
          source={memoSource?.route}
          onBack={leaveMemo}
          {session}
        />
      {/key}
    {:catch}
      {@render pageUnavailable()}
    {/await}
  </main>
{:else}
  {#await import('./lib/components/AppShell.svelte')}
    {@render openingWorkspace()}
  {:then { default: AppShell }}
    <AppShell
      bind:mainContent
      current={route as ProtectedRoute}
      immersive={immersive || Boolean(libraryUidFromPath(pathname))}
      {notice}
      onDismissNotice={() => (authError = null)}
      onNavigate={navigate}
      onSearch={openSearch}
      onTodoCount={(count) => (todoCount = count)}
      onToggleTodoRail={toggleTodoRail}
      refreshToken={taskRefreshToken}
      {session}
      {todoRailOpen}
    >
      {#if route === 'tasks'}
        {#await import('./lib/pages/TasksPage.svelte')}
          {@render openingPage()}
        {:then { default: TasksPage }}
          <TasksPage refreshToken={taskRefreshToken} {session} />
        {:catch}
          {@render pageUnavailable()}
        {/await}
      {:else if route === 'library'}
        {#await import('./lib/pages/LibraryPage.svelte')}
          {@render openingPage()}
        {:then { default: LibraryPage }}
          <LibraryPage
            articleUid={libraryUidFromPath(pathname)}
            onOpenArticle={(uid) => {
              navigateToPath(pathForLibraryItem(uid), false);
              window.history.replaceState({ ...window.history.state, librarySource: true }, '');
            }}
            onLeaveArticle={() => {
              if (window.history.state?.librarySource) window.history.back();
              else navigate('library', true);
            }}
            focusItemUid={libraryFocusUid}
            onFocusItemHandled={() => (libraryFocusUid = null)}
            onImmersiveChange={(open) => (immersive = open)}
            {session}
          />
        {:catch}
          {@render pageUnavailable()}
        {/await}
      {:else if route === 'settings'}
        {#await import('./lib/pages/SettingsPage.svelte')}
          {@render openingPage()}
        {:then { default: SettingsPage }}
          <SettingsPage onLogout={handleLogout} {session} />
        {:catch}
          {@render pageUnavailable()}
        {/await}
      {:else if route === 'archive'}
        {#await import('./lib/pages/ArchivePage.svelte')}
          {@render openingPage()}
        {:then { default: ArchivePage }}
          {#key memoView}
            <ArchivePage listView={memoView} onOpenMemo={openMemo} {session} />
          {/key}
        {:catch}
          {@render pageUnavailable()}
        {/await}
      {:else}
        {#await import('./lib/pages/NotesPage.svelte')}
          {@render openingPage()}
        {:then { default: NotesPage }}
          {#key memoView}
            <NotesPage listView={memoView} onOpenMemo={openMemo} {focusComposerOnOpen} {session}>
              {#snippet headerActions()}
                <Button
                  aria-controls="todo-panel"
                  aria-expanded={todoRailOpen}
                  aria-label={todoRailOpen ? $t('Hide Todo panel') : $t('Show Todo panel')}
                  class="hidden min-[1200px]:inline-flex"
                  onclick={toggleTodoRail}
                  size="sm"
                  title={todoRailOpen ? $t('Hide Todo panel') : $t('Show Todo panel')}
                  variant={todoRailOpen ? 'secondary' : 'outline'}
                >
                  <PanelRight data-icon="inline-start" aria-hidden="true" />
                  {#if todoRailOpen}{$t('Todo')}{/if}
                  {#if todoCount !== null}<span class="font-mono text-xs">{todoCount}</span>{/if}
                </Button>
              {/snippet}
            </NotesPage>
          {/key}
        {:catch}
          {@render pageUnavailable()}
        {/await}
      {/if}
    </AppShell>
  {:catch}
    <main>{@render pageUnavailable()}</main>
  {/await}
{/if}

{#if authStatus === 'authenticated' && session}
  <CommandPalette
    bind:open={searchOpen}
    currentRoute={route === 'memo' || route === 'memo-editor' || route === 'login'
      ? 'notes'
      : route}
    onNavigate={(next) => navigate(next)}
    onNewMemo={openNewMemoFromPalette}
    onOpenLibraryItem={openLibraryItemFromPalette}
    onOpenMemo={openSearchResult}
    onToggleTodoPanel={route === 'notes' ? toggleTodoRail : undefined}
    timeZone={session.workspace.timezone}
    todoPanelAvailable={route === 'notes'}
    todoPanelOpen={todoRailOpen}
  />
{/if}

{#snippet openingWorkspace()}
  <main
    class="boot-screen grid min-h-dvh place-content-center justify-items-center gap-4 px-8 py-[calc(2rem+env(safe-area-inset-top))] text-center"
    aria-live="polite"
  >
    <img src="/icons/logo.svg" width="32" height="32" alt="" />
    <p class="flex items-center gap-2 text-sm text-muted-foreground">
      <Spinner />
      {$t('Opening your workspace…')}
    </p>
  </main>
{/snippet}

{#snippet openingPage()}
  <div class="loading-state flex items-center justify-center gap-2" role="status">
    <Spinner />
    {$t('Opening page…')}
  </div>
{/snippet}

{#snippet pageUnavailable()}
  <div class="grid justify-items-center gap-3 px-6 py-12 text-center" role="alert">
    <p class="m-0 text-sm">{$t('Unable to load this page.')}</p>
    <Button onclick={() => window.location.reload()} variant="secondary">{$t('Reload page')}</Button
    >
  </div>
{/snippet}
