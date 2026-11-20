import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import App from './App.svelte';
import { getSession, login, logout } from './lib/api/auth';
import { listLibraryItems } from './lib/api/library';
import { createNote, listNotes, listTags } from './lib/api/notes';
import { getAiSettings, getGeneralSettings, saveGeneralSettings } from './lib/api/settings';
import { listTasks } from './lib/api/tasks';
import type { SessionInfo } from './lib/api/types';

vi.mock('./lib/api/auth', () => ({
  getSession: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
}));

vi.mock('./lib/api/notes', () => ({
  createNote: vi.fn(),
  deleteNote: vi.fn(),
  listNotes: vi.fn(),
  listTags: vi.fn(),
  updateNote: vi.fn(),
}));

vi.mock('./lib/api/library', () => ({
  createLibraryItem: vi.fn(),
  deleteLibraryItem: vi.fn(),
  getLibraryContent: vi.fn(),
  getLibraryItem: vi.fn(),
  listLibraryItems: vi.fn(),
  retryLibraryItem: vi.fn(),
  updateLibraryItem: vi.fn(),
}));

vi.mock('./lib/api/tasks', () => ({
  createTask: vi.fn(),
  deleteTask: vi.fn(),
  listTasks: vi.fn(),
  updateTask: vi.fn(),
}));

vi.mock('./lib/api/settings', () => ({
  getAiSettings: vi.fn(),
  getGeneralSettings: vi.fn(),
  saveGeneralSettings: vi.fn(),
}));

const oldSession = session('old-owner', '2026-08-23');
const newSession = session('new-owner', '2026-08-24');

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  localStorage.removeItem('locus.language');
  vi.stubGlobal(
    'matchMedia',
    vi.fn(
      (query: string) =>
        ({
          addEventListener: vi.fn(),
          addListener: vi.fn(),
          dispatchEvent: vi.fn(),
          matches: false,
          media: query,
          onchange: null,
          removeEventListener: vi.fn(),
          removeListener: vi.fn(),
        }) as unknown as MediaQueryList,
    ),
  );
  vi.mocked(listNotes).mockResolvedValue({ items: [], page: 1, pageSize: 30, total: 0 });
  vi.mocked(listLibraryItems).mockResolvedValue({ items: [], page: 1, pageSize: 30, total: 0 });
  vi.mocked(listTags).mockResolvedValue({ items: [] });
  vi.mocked(listTasks).mockResolvedValue({ items: [] });
  vi.mocked(getGeneralSettings).mockResolvedValue({ language: 'en' });
  vi.mocked(getAiSettings).mockResolvedValue({ baseUrl: '', model: '', hasApiKey: false });
  vi.mocked(login).mockResolvedValue(newSession);
  vi.mocked(logout).mockResolvedValue();
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('App language preference', () => {
  it('updates the mounted interface after saving and restores the account language on reload', async () => {
    window.history.replaceState({}, '', '/settings');
    vi.mocked(getSession).mockResolvedValue(oldSession);
    const save = deferred<{ language: 'zh-CN' }>();
    vi.mocked(saveGeneralSettings).mockReturnValueOnce(save.promise);
    const { component, target } = mountApp();

    try {
      await vi.waitFor(() => expect(target.querySelector('#ai-model')).not.toBeNull());
      const model = target.querySelector<HTMLInputElement>('#ai-model')!;
      const chinese = target.querySelector<HTMLButtonElement>('button[lang="zh-CN"]')!;
      model.value = 'unsaved-model';
      model.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      chinese.focus();
      chinese.click();
      await vi.waitFor(() =>
        expect(saveGeneralSettings).toHaveBeenCalledWith(
          { language: 'zh-CN' },
          expect.any(AbortSignal),
        ),
      );
      expect(document.documentElement.lang).toBe('en');
      expect(getGeneralSettings).toHaveBeenCalledOnce();

      save.resolve({ language: 'zh-CN' });
      await vi.waitFor(() => expect(document.title).toBe('设置 · Locus Desk'));
      expect(document.documentElement.lang).toBe('zh-CN');
      expect(target.querySelector('a[href="/notes"]')?.textContent).toContain('备忘录');
      expect(target.textContent).toContain('语言已保存。');
      expect(target.querySelector('#ai-model')).toBe(model);
      expect(model.value).toBe('unsaved-model');
      expect(document.activeElement).toBe(chinese);
    } finally {
      await unmount(component);
    }

    localStorage.removeItem('locus.language');
    window.history.replaceState({}, '', '/notes');
    vi.mocked(getGeneralSettings).mockResolvedValue({ language: 'zh-CN' });
    vi.mocked(listNotes).mockResolvedValue({
      items: [
        {
          uid: 'saved-memo',
          content: 'A saved memo',
          createdAt: '2026-08-23T16:30:00.000Z',
          updatedAt: '2026-08-23T16:30:00.000Z',
          pinned: false,
          status: 'ACTIVE',
          tags: [],
        },
      ],
      page: 1,
      pageSize: 30,
      total: 1,
    });
    const reloaded = mountApp();
    try {
      await vi.waitFor(() => expect(reloaded.target.textContent).toContain('A saved memo'));
      expect(document.documentElement.lang).toBe('zh-CN');
      expect(document.title).toBe('备忘录 · Locus Desk');
      expect(reloaded.target.querySelector('input[placeholder="搜索备忘录"]')).not.toBeNull();
      expect(reloaded.target.textContent).toContain('2026年8月');
      expect(reloaded.target.querySelector('time')?.textContent).toBe('8月24日 · 00:30');
    } finally {
      await unmount(reloaded.component);
    }
  });
});

describe('App session generations', () => {
  it.each(['success', 'failure'] as const)(
    'ignores a stale refresh %s after logout and a new login',
    async (outcome) => {
      const staleRefresh = deferred<SessionInfo>();
      vi.mocked(getSession)
        .mockResolvedValueOnce(oldSession)
        .mockReturnValueOnce(staleRefresh.promise);
      const { component, target } = mountApp();

      try {
        await vi.waitFor(() => expect(currentUsername(target)).toBe('old-owner'));
        window.dispatchEvent(new Event('focus'));
        await vi.waitFor(() => expect(getSession).toHaveBeenCalledTimes(2));
        const staleSignal = vi.mocked(getSession).mock.calls[1]?.[0];

        target.querySelector<HTMLButtonElement>('[aria-label="Sign out"]')?.click();
        await vi.waitFor(() => expect(target.querySelector('.login-page')).not.toBeNull());
        expect(staleSignal?.aborted).toBe(true);
        await signIn(target);
        await vi.waitFor(() => expect(currentUsername(target)).toBe('new-owner'));

        if (outcome === 'success') staleRefresh.resolve(oldSession);
        else staleRefresh.reject(new Error('Stale refresh failed.'));
        await staleRefresh.promise.catch(() => undefined);
        await Promise.resolve();

        expect(currentUsername(target)).toBe('new-owner');
        expect(target.querySelector('.global-notice')).toBeNull();
      } finally {
        await unmount(component);
      }
    },
  );

  it('clears an earlier refresh notice after a successful login', async () => {
    vi.mocked(getSession)
      .mockResolvedValueOnce(oldSession)
      .mockRejectedValueOnce(new Error('Workspace refresh failed.'));
    const { component, target } = mountApp();

    try {
      await vi.waitFor(() => expect(currentUsername(target)).toBe('old-owner'));
      window.dispatchEvent(new Event('focus'));
      await vi.waitFor(() =>
        expect(target.querySelector('.global-notice')?.textContent).toContain(
          'Workspace refresh failed.',
        ),
      );

      target.querySelector<HTMLButtonElement>('[aria-label="Sign out"]')?.click();
      await vi.waitFor(() => expect(target.querySelector('.login-page')).not.toBeNull());
      await signIn(target);

      await vi.waitFor(() => expect(currentUsername(target)).toBe('new-owner'));
      await vi.waitFor(() => expect(document.activeElement?.id).toBe('note-composer-input'));
      expect(target.querySelector('.global-notice')).toBeNull();
    } finally {
      await unmount(component);
    }
  });
});

describe('App navigation focus', () => {
  it.each(['/', '/notes'])(
    'opens %s ready to type and save a memo with Cmd+Enter',
    async (path) => {
      window.history.replaceState({}, '', path);
      vi.mocked(getSession).mockResolvedValue(oldSession);
      const saved = {
        uid: 'new-memo',
        content: 'A quick memo',
        createdAt: '2026-08-23T12:00:00.000Z',
        updatedAt: '2026-08-23T12:00:00.000Z',
        pinned: false,
        status: 'ACTIVE' as const,
        tags: [],
      };
      vi.mocked(createNote).mockResolvedValue(saved);
      const { component, target } = mountApp();

      try {
        await vi.waitFor(() => expect(document.activeElement?.id).toBe('note-composer-input'));
        const composer = document.activeElement as HTMLTextAreaElement;
        composer.value = saved.content;
        composer.dispatchEvent(new Event('input', { bubbles: true }));
        vi.mocked(listNotes).mockResolvedValueOnce({
          items: [saved],
          page: 1,
          pageSize: 30,
          total: 1,
        });
        composer.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Enter',
            metaKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );

        expect(createNote).toHaveBeenCalledExactlyOnceWith({ content: saved.content });
        await vi.waitFor(() => expect(composer.value).toBe(''));
        expect(target.querySelector('[data-focus-uid="new-memo"]')?.textContent).toContain(
          saved.content,
        );
        expect(document.activeElement).toBe(composer);

        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true }));
        await vi.waitFor(() =>
          expect(document.activeElement).toBe(target.querySelector('input[type="search"]')),
        );
      } finally {
        await unmount(component);
      }
    },
  );

  it('restores the memo draft and private search when returning to a history entry', async () => {
    vi.mocked(getSession).mockResolvedValue(oldSession);
    const { component, target } = mountApp();
    const getComposer = () => target.querySelector<HTMLTextAreaElement>('#note-composer-input');
    const getSearch = () =>
      target.querySelector<HTMLInputElement>('.notes-page input[type="search"]');

    try {
      await vi.waitFor(() => expect(getComposer()).not.toBeNull());
      const draft = getComposer()!;
      draft.value = 'Unsubmitted draft';
      draft.dispatchEvent(new Event('input', { bubbles: true }));
      const search = getSearch()!;
      search.value = 'private query';
      search.dispatchEvent(new Event('input', { bubbles: true }));

      const memoEntry = window.history.state;
      target.querySelector<HTMLAnchorElement>('.nav-item[title="Tasks"]')?.click();
      await vi.waitFor(() => expect(target.querySelector('.tasks-page')).not.toBeNull());
      window.history.replaceState(memoEntry, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));

      await vi.waitFor(() => expect(getComposer()?.value).toBe('Unsubmitted draft'));
      expect(getSearch()?.value).toBe('private query');
      expect(document.activeElement?.id).toBe('main-content');
      expect(JSON.stringify(memoEntry)).not.toContain('private query');
    } finally {
      await unmount(component);
    }
  });

  it('offers a skip link and focuses main content after SPA navigation', async () => {
    vi.mocked(getSession).mockResolvedValue(oldSession);
    const { component, target } = mountApp();

    try {
      await vi.waitFor(() => expect(currentUsername(target)).toBe('old-owner'));
      const skipLink = target.querySelector<HTMLAnchorElement>('.skip-link')!;
      expect(skipLink.getAttribute('href')).toBe('#main-content');
      skipLink.focus();
      expect(document.activeElement).toBe(skipLink);

      target.querySelector<HTMLAnchorElement>('.nav-item[title="Memos"]')?.click();
      await vi.waitFor(() => expect(window.location.pathname).toBe('/notes'));
      await vi.waitFor(() => expect(document.activeElement?.id).toBe('main-content'));
      expect(target.querySelector('.todo-rail')).toBeNull();

      target.querySelector<HTMLAnchorElement>('.nav-item[title="Library"]')?.click();
      await vi.waitFor(() => expect(window.location.pathname).toBe('/library'));
      await vi.waitFor(() => expect(target.querySelector('.library-page')).not.toBeNull());
      await vi.waitFor(() => expect(document.activeElement?.id).toBe('main-content'));

      target.querySelector<HTMLAnchorElement>('.nav-item[title="Workspace"]')?.click();
      await vi.waitFor(() => expect(window.location.pathname).toBe('/'));
      await vi.waitFor(() => expect(target.querySelector('.todo-rail')).not.toBeNull());

      target.querySelector<HTMLAnchorElement>('.nav-item[title="Tasks"]')?.click();
      await vi.waitFor(() => expect(window.location.pathname).toBe('/tasks'));
      await vi.waitFor(() => expect(document.activeElement?.id).toBe('main-content'));

      target.querySelector<HTMLAnchorElement>('.nav-item[title="Archive"]')?.click();
      await vi.waitFor(() => expect(window.location.pathname).toBe('/archive'));
      await vi.waitFor(() => expect(document.activeElement?.id).toBe('main-content'));
    } finally {
      await unmount(component);
    }
  });

  it('focuses main content on popstate without pushing another history entry', async () => {
    vi.mocked(getSession).mockResolvedValue(oldSession);
    const { component, target } = mountApp();
    const pushState = vi.spyOn(window.history, 'pushState');

    try {
      await vi.waitFor(() => expect(currentUsername(target)).toBe('old-owner'));
      target.querySelector<HTMLAnchorElement>('.skip-link')?.focus();
      window.history.replaceState({}, '', '/tasks');
      window.dispatchEvent(new PopStateEvent('popstate'));

      await vi.waitFor(() => expect(target.querySelector('.tasks-page')).not.toBeNull());
      expect(target.querySelector('.nav-item[title="Tasks"]')?.getAttribute('aria-current')).toBe(
        'page',
      );
      await vi.waitFor(() => expect(document.activeElement?.id).toBe('main-content'));
      expect(pushState).not.toHaveBeenCalled();
    } finally {
      pushState.mockRestore();
      await unmount(component);
    }
  });
});

function mountApp(): { component: ReturnType<typeof mount>; target: HTMLDivElement } {
  const target = document.createElement('div');
  document.body.append(target);
  return { component: mount(App, { target }), target };
}

async function signIn(target: HTMLElement): Promise<void> {
  const username = target.querySelector<HTMLInputElement>('input[autocomplete="username"]')!;
  const password = target.querySelector<HTMLInputElement>(
    'input[autocomplete="current-password"]',
  )!;
  username.value = 'new-owner';
  username.dispatchEvent(new Event('input', { bubbles: true }));
  password.value = 'new password';
  password.dispatchEvent(new Event('input', { bubbles: true }));
  target.querySelector<HTMLButtonElement>('.login-button')?.click();
  await vi.waitFor(() => expect(login).toHaveBeenCalledOnce());
}

function currentUsername(target: HTMLElement): string | undefined {
  return target.querySelector('.sidebar-user strong')?.textContent ?? undefined;
}

function session(username: string, today: string): SessionInfo {
  return {
    user: { uid: `user-${username}`, username },
    workspace: {
      name: 'Personal',
      role: 'OWNER',
      timezone: 'Asia/Singapore',
      today,
      uid: `workspace-${username}`,
    },
  };
}

function deferred<T>(): {
  promise: Promise<T>;
  reject: (cause: unknown) => void;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}
