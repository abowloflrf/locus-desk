import { deferred } from './test/deferred';
import { redo, undo } from '@codemirror/commands';
import { EditorView } from 'codemirror';
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import App from './App.svelte';
import { getSession, login, logout } from './lib/api/auth';
import { ApiClientError } from './lib/api/client';
import { getLibraryItem, listLibraryItems } from './lib/api/library';
import { createNote, getNote, listNotes, listTags, updateNote } from './lib/api/notes';
import { getAiSettings, getGeneralSettings, saveGeneralSettings } from './lib/api/settings';
import { listTasks } from './lib/api/tasks';
import type { Note, SessionInfo } from './lib/api/types';

vi.mock('./lib/api/auth', () => ({
  getSession: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
}));

vi.mock('./lib/api/notes', () => ({
  createNote: vi.fn(),
  deleteNote: vi.fn(),
  getNote: vi.fn(),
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

const libraryItem: import('./lib/api/types').LibraryItem = {
  uid: 'article-1',
  title: 'Saved article',
  author: null,
  canonicalUrl: 'https://example.com',
  captures: [],
  contentAvailable: false,
  contentVersion: 0,
  createdAt: '2026-08-24T01:00:00.000Z',
  excerpt: '',
  fetchedAt: null,
  itemKind: 'BOOKMARK',
  lastError: null,
  normalizedUrl: 'https://example.com',
  originalUrl: 'https://example.com',
  processingStatus: 'NOT_FETCHED',
  publishedAt: null,
  readAt: null,
  siteName: 'Example',
  starred: false,
  status: 'ACTIVE',
  tags: [],
  updatedAt: '2026-08-24T01:00:00.000Z',
};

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
  vi.mocked(getAiSettings).mockResolvedValue({
    baseUrl: '',
    model: '',
    hasApiKey: false,
    autoSummarize: false,
  });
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
    vi.mocked(saveGeneralSettings)
      .mockRejectedValueOnce(new Error('Language update failed.'))
      .mockReturnValueOnce(save.promise);
    const { component, target } = mountApp();

    try {
      await vi.waitFor(() => expect(target.querySelector('#ai-model')).not.toBeNull(), {
        timeout: 5_000,
      });
      const model = target.querySelector<HTMLInputElement>('#ai-model')!;
      const chinese = target.querySelector<HTMLButtonElement>('button[lang="zh-CN"]')!;
      model.value = 'unsaved-model';
      model.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      chinese.focus();
      chinese.click();
      await vi.waitFor(() => expect(target.textContent).toContain('Language update failed.'));
      expect(chinese.getAttribute('data-state')).toBe('off');
      chinese.click();
      await vi.waitFor(() =>
        expect(saveGeneralSettings).toHaveBeenLastCalledWith(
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

        await signOutFromSettings(target);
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

      await signOutFromSettings(target);
      await vi.waitFor(() => expect(target.querySelector('.login-page')).not.toBeNull());
      await signIn(target);

      await vi.waitFor(() => expect(currentUsername(target)).toBe('new-owner'));
      expect(window.location.pathname).toBe('/settings');
      await vi.waitFor(() => expect(document.activeElement?.id).toBe('main-content'));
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
      } finally {
        await unmount(component);
      }
    },
  );

  it('opens the search dialog from the sidebar and navigates to a result', async () => {
    vi.mocked(getSession).mockResolvedValue(oldSession);
    const memo: Note = {
      uid: 'memo-search-1',
      content: 'Design tokens keep the interface consistent.',
      status: 'ACTIVE',
      pinned: false,
      tags: [],
      createdAt: '2026-08-23T12:00:00.000Z',
      updatedAt: '2026-08-23T12:00:00.000Z',
    };
    vi.mocked(getNote).mockResolvedValue(memo);
    vi.mocked(listNotes).mockImplementation((params = {}) =>
      Promise.resolve(
        params.q?.trim()
          ? { items: [memo], page: 1, pageSize: 20, total: 1 }
          : { items: [], page: 1, pageSize: 30, total: 0 },
      ),
    );
    const { component, target } = mountApp();

    try {
      await vi.waitFor(() => expect(target.querySelector('.sidebar-search')).not.toBeNull());
      target.querySelector<HTMLButtonElement>('.sidebar-search')!.click();

      const input = await vi.waitFor(() => {
        const field = document.querySelector<HTMLInputElement>(
          '[data-slot="dialog-content"] input[type="search"]',
        );
        expect(field).not.toBeNull();
        return field!;
      });
      expect(document.activeElement).toBe(input);

      input.value = 'design';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      expect(vi.mocked(listNotes).mock.calls.some(([params]) => params?.q)).toBe(false);
      const result = await vi.waitFor(() => {
        const link = document.querySelector<HTMLAnchorElement>('[data-search-result]');
        expect(link).not.toBeNull();
        return link!;
      });
      expect(result.querySelector('mark')?.textContent).toBe('Design');

      result.click();
      await vi.waitFor(() => expect(window.location.pathname).toBe('/notes/memo-search-1'));
      await vi.waitFor(() =>
        expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull(),
      );
    } finally {
      await unmount(component);
    }
  });

  it('restarts an interrupted search when the dialog is reopened', async () => {
    vi.mocked(getSession).mockResolvedValue(oldSession);
    const memo: Note = {
      uid: 'memo-search-2',
      content: 'Design tokens keep the interface consistent.',
      status: 'ACTIVE',
      pinned: false,
      tags: [],
      createdAt: '2026-08-23T12:00:00.000Z',
      updatedAt: '2026-08-23T12:00:00.000Z',
    };
    let searches = 0;
    vi.mocked(listNotes).mockImplementation((params = {}) => {
      if (!params.q?.trim()) return Promise.resolve({ items: [], page: 1, pageSize: 30, total: 0 });
      searches += 1;
      return searches === 1
        ? new Promise<never>(() => {})
        : Promise.resolve({ items: [memo], page: 1, pageSize: 20, total: 1 });
    });
    const { component } = mountApp();
    const searchInput = () =>
      document.querySelector<HTMLInputElement>('[data-slot="dialog-content"] input[type="search"]');
    const toggleSearch = () =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true }));

    try {
      await vi.waitFor(() => expect(document.querySelector('.sidebar-search')).not.toBeNull());
      toggleSearch();

      const input = await vi.waitFor(() => {
        const field = searchInput();
        expect(field).not.toBeNull();
        return field!;
      });
      expect(document.activeElement).toBe(input);
      input.value = 'design';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document
        .querySelector('[data-slot="dialog-content"] form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await vi.waitFor(() => expect(searches).toBe(1));

      toggleSearch();
      await vi.waitFor(() =>
        expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull(),
      );

      toggleSearch();
      const reopened = await vi.waitFor(() => {
        const field = searchInput();
        expect(field).not.toBeNull();
        return field!;
      });
      expect(reopened.value).toBe('design');

      await vi.waitFor(() => expect(searches).toBe(2), { timeout: 3000 });
      await vi.waitFor(() =>
        expect(document.querySelector('[data-search-result] mark')?.textContent).toBe('Design'),
      );
    } finally {
      await unmount(component);
    }
  });

  it('restores the memo draft when returning to a history entry', async () => {
    vi.mocked(getSession).mockResolvedValue(oldSession);
    const { component, target } = mountApp();
    const getComposer = () => target.querySelector<HTMLTextAreaElement>('#note-composer-input');

    try {
      await vi.waitFor(() => expect(getComposer()).not.toBeNull());
      const draft = getComposer()!;
      draft.value = 'Unsubmitted draft';
      draft.dispatchEvent(new Event('input', { bubbles: true }));

      const memoEntry = window.history.state;
      target.querySelector<HTMLAnchorElement>('.nav-item[title="Tasks"]')?.click();
      await vi.waitFor(() => expect(target.querySelector('.tasks-page')).not.toBeNull());
      window.history.replaceState(memoEntry, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));

      await vi.waitFor(() => expect(getComposer()?.value).toBe('Unsubmitted draft'));
      expect(document.activeElement?.id).toBe('main-content');
      expect(JSON.stringify(memoEntry)).not.toContain('Unsubmitted draft');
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
      target.querySelector<HTMLAnchorElement>('.nav-item[title="Library"]')?.click();
      await vi.waitFor(() => expect(window.location.pathname).toBe('/library'));
      await vi.waitFor(() => expect(target.querySelector('.library-page')).not.toBeNull());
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

describe('Memo focus view', () => {
  const note: Note = {
    uid: 'focus-memo',
    content: '# Focused memo\n\n![Diagram](images/diagram.png)\n\nThe end.',
    createdAt: '2026-08-23T12:00:00.000Z',
    updatedAt: '2026-08-23T12:00:00.000Z',
    pinned: false,
    status: 'ACTIVE',
    tags: [],
  };

  it('opens the menu link and returns to the originating list and memo', async () => {
    window.history.replaceState({}, '', '/notes');
    vi.mocked(getSession).mockResolvedValue(oldSession);
    vi.mocked(getNote).mockResolvedValue(note);
    vi.mocked(listNotes).mockResolvedValue({ items: [note], page: 1, pageSize: 30, total: 1 });
    const { component, target } = mountApp();
    const getMore = () =>
      target.querySelector<HTMLButtonElement>('[aria-label="More memo actions"]');

    try {
      await vi.waitFor(() => expect(getMore()).not.toBeNull());
      target.querySelector<HTMLElement>('.workspace-column')!.scrollTop = 480;

      getMore()!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
      const focusLink = await vi.waitFor(() => {
        const link = document.querySelector<HTMLAnchorElement>(
          'a[role="menuitem"][href="/notes/focus-memo"]',
        );
        expect(link).not.toBeNull();
        return link!;
      });
      focusLink.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );

      await vi.waitFor(() =>
        expect(target.querySelector('main > .page > article h1')?.textContent).toBe('Focused memo'),
      );
      expect(window.location.pathname).toBe('/notes/focus-memo');
      expect(getNote).toHaveBeenCalledExactlyOnceWith(note.uid, expect.any(AbortSignal));
      expect(target.querySelector('.sidebar, .note-timeline, .note-preview')).toBeNull();
      expect(target.querySelector('article img')?.getAttribute('src')).toBe(
        `${window.location.origin}/images/diagram.png`,
      );
      expect(target.querySelector('article p:last-child')?.textContent).toBe('The end.');
      expect(document.activeElement?.id).toBe('main-content');

      target.querySelector<HTMLAnchorElement>('main a[href="/notes"]')!.click();
      await vi.waitFor(() => expect(window.location.pathname).toBe('/notes'));
      await vi.waitFor(() => {
        expect(document.activeElement).toBe(getMore());
        expect(target.querySelector<HTMLElement>('.workspace-column')?.scrollTop).toBe(480);
      });
      window.history.forward();
      await vi.waitFor(() => expect(window.location.pathname).toBe('/notes/focus-memo'));
      await vi.waitFor(() =>
        expect(target.querySelector('main > .page > article h1')?.textContent).toBe('Focused memo'),
      );
    } finally {
      await unmount(component);
    }
  });

  it('returns to a library article after sign-in', async () => {
    window.history.replaceState({}, '', '/library/article-1');
    vi.mocked(getSession).mockRejectedValueOnce(
      new ApiClientError(401, 'unauthorized', 'Sign in.'),
    );
    vi.mocked(getLibraryItem).mockResolvedValue(libraryItem);
    const { component, target } = mountApp();
    try {
      await vi.waitFor(() => expect(target.querySelector('.login-page')).not.toBeNull());
      await signIn(target);
      await vi.waitFor(() =>
        expect(target.querySelector('#library-reader-title')?.textContent).toBe('Saved article'),
      );
      expect(window.location.pathname).toBe('/library/article-1');
      target.querySelector<HTMLButtonElement>('[aria-label="Back to Library"]')!.click();
      await vi.waitFor(() => expect(window.location.pathname).toBe('/library'));
    } finally {
      await unmount(component);
    }
  });

  it('restores a library reader when navigating back and forward', async () => {
    window.history.replaceState({}, '', '/library');
    vi.mocked(getSession).mockResolvedValue(oldSession);
    vi.mocked(listLibraryItems).mockResolvedValue({
      items: [libraryItem],
      page: 1,
      pageSize: 30,
      total: 1,
    });
    vi.mocked(getLibraryItem).mockResolvedValue(libraryItem);
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: ['(max-width: 1199px)', '(max-width: 1023px)'].includes(query),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
        media: query,
      })),
    );
    const { component, target } = mountApp();
    try {
      const row = await vi.waitFor(() => {
        const button = target.querySelector<HTMLButtonElement>('[data-library-select="article-1"]');
        expect(button).not.toBeNull();
        return button!;
      });
      row.click();
      await vi.waitFor(() => expect(window.location.pathname).toBe('/library/article-1'));
      await vi.waitFor(() =>
        expect(target.querySelector('#library-reader-title')?.textContent).toBe('Saved article'),
      );
      window.history.back();
      await vi.waitFor(() => expect(window.location.pathname).toBe('/library'));
      await vi.waitFor(() => expect(target.querySelector('.library-reader')).toBeNull());
      window.history.forward();
      await vi.waitFor(() => expect(window.location.pathname).toBe('/library/article-1'));
      await vi.waitFor(() =>
        expect(target.querySelector('#library-reader-title')?.textContent).toBe('Saved article'),
      );
    } finally {
      await unmount(component);
    }
  });

  it('returns to an archived memo deep link after sign-in', async () => {
    window.history.replaceState({}, '', '/notes/focus-memo');
    vi.mocked(getSession).mockRejectedValueOnce(
      new ApiClientError(401, 'unauthorized', 'Sign in.'),
    );
    vi.mocked(getNote).mockResolvedValue({ ...note, status: 'ARCHIVED' });
    const { component, target } = mountApp();

    try {
      await vi.waitFor(() => expect(target.querySelector('.login-page')).not.toBeNull());
      expect(getNote).not.toHaveBeenCalled();
      await signIn(target);
      await vi.waitFor(() => {
        expect(target.querySelector('article h1')?.textContent).toBe('Focused memo');
        expect(target.querySelector('main a[href="/archive"]')?.textContent).toContain(
          'Back to Archive',
        );
      });
      expect(window.location.pathname).toBe('/notes/focus-memo');
    } finally {
      await unmount(component);
    }
  });

  it('shows a missing memo without opening the timeline', async () => {
    window.history.replaceState({}, '', '/notes/missing');
    vi.mocked(getSession).mockResolvedValue(oldSession);
    vi.mocked(getNote).mockRejectedValue(new ApiClientError(404, 'not_found', 'Not found.'));
    const { component, target } = mountApp();

    try {
      await vi.waitFor(() =>
        expect(target.querySelector('[role="alert"]')?.textContent).toContain('Memo not found.'),
      );
      expect(target.querySelector('main a[href="/notes"]')?.textContent).toContain('Back to Memos');
      expect(listNotes).not.toHaveBeenCalled();
    } finally {
      await unmount(component);
    }
  });
});

describe('Memo focus editing', () => {
  beforeEach(() => {
    Object.defineProperties(Range.prototype, {
      getClientRects: { configurable: true, value: () => [] },
      getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(Range.prototype, 'getClientRects');
    Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
  });

  const note: Note = {
    uid: 'archived-edit-memo',
    content: 'Original memo',
    createdAt: '2026-08-23T12:00:00.000Z',
    updatedAt: '2026-08-23T12:00:00.000Z',
    pinned: false,
    status: 'ARCHIVED',
    tags: [],
  };

  it('continues a new draft in both editors and creates the memo with the save shortcut', async () => {
    window.history.replaceState({}, '', '/notes');
    vi.mocked(getSession).mockResolvedValue(session('focus-composer', '2026-08-23'));
    vi.mocked(createNote).mockImplementation(async ({ content }) => {
      const saved = { ...note, uid: 'new-focused-memo', status: 'ACTIVE' as const, content };
      vi.mocked(listNotes).mockResolvedValue({ items: [saved], page: 1, pageSize: 30, total: 1 });
      return saved;
    });

    const { component, target } = mountApp();
    const compose = () => target.querySelector<HTMLTextAreaElement>('#note-composer-input');
    const drafted = 'Started on the timeline';
    const submitted = '# Written in focus\n\n  Keep this line.\n';
    try {
      await vi.waitFor(() => expect(document.activeElement).toBe(compose()));
      expect(target.querySelector('.composer-actions')?.hasAttribute('inert')).toBe(true);
      compose()!.value = drafted;
      compose()!.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      compose()!.setSelectionRange(2, 7, 'backward');
      await openComposerFocusEdit(target);

      const editor = await getMemoEditor(target);
      expect(window.location.pathname).toBe('/notes/new');
      expect(target.querySelector('.sidebar, .note-composer, .note-timeline')).toBeNull();
      expect(document.activeElement).toBe(editor.contentDOM);
      expect(editor.state.doc.toString()).toBe(drafted);
      expect(editor.state.selection.main).toMatchObject({ anchor: 7, head: 2 });
      editor.contentDOM.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          ctrlKey: true,
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      expect(createNote).not.toHaveBeenCalled();

      replaceMemoContent(editor, submitted);
      editor.dispatch({ selection: { anchor: 5, head: 9 } });
      editor.contentDOM.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      await vi.waitFor(() => {
        expect(compose()?.value).toBe(submitted);
        expect(document.activeElement).toBe(compose());
        expect(compose()?.selectionStart).toBe(5);
        expect(compose()?.selectionEnd).toBe(9);
      });
      await openComposerFocusEdit(target);
      const resumed = await getMemoEditor(target);
      expect(resumed.state.doc.toString()).toBe(submitted);
      expect(resumed.state.selection.main).toMatchObject({ anchor: 5, head: 9 });
      expect(undo(resumed)).toBe(true);
      expect(redo(resumed)).toBe(true);
      expect(resumed.state.doc.toString()).toBe(submitted);
      resumed.contentDOM.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );

      await vi.waitFor(() =>
        expect(target.querySelector('[data-focus-uid="new-focused-memo"]')).not.toBeNull(),
      );
      expect(window.location.pathname).toBe('/notes');
      expect(createNote).toHaveBeenCalledExactlyOnceWith({ content: submitted });
      expect(compose()?.value).toBe('');
    } finally {
      await unmount(component);
    }
  });

  it('preserves an archived memo edit on error and restores it inline on return', async () => {
    window.history.replaceState({}, '', '/archive');
    vi.mocked(getSession).mockResolvedValue(session('focus-archive', '2026-08-23'));
    vi.mocked(getNote).mockResolvedValue(note);
    vi.mocked(listNotes).mockResolvedValue({ items: [note], page: 1, pageSize: 30, total: 1 });
    vi.mocked(updateNote)
      .mockRejectedValueOnce(new Error('Connection lost'))
      .mockImplementation(async (_uid, { content }) => {
        const saved = { ...note, content: content! };
        vi.mocked(listNotes).mockResolvedValue({ items: [saved], page: 1, pageSize: 30, total: 1 });
        return saved;
      });
    const getMore = () =>
      target.querySelector<HTMLButtonElement>('[aria-label="More memo actions"]');
    const focusEdit = () =>
      target.querySelector<HTMLAnchorElement>(`a[href="/notes/${note.uid}/edit"]`)!.click();
    const { component, target } = mountApp();

    try {
      await vi.waitFor(() => expect(getMore()).not.toBeNull());
      getMore()!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
      const edit = await vi.waitFor(() => {
        const action = document.querySelector<HTMLElement>(
          '[role="menuitem"][aria-label="Edit memo"]',
        );
        expect(action).not.toBeNull();
        return action!;
      });
      edit.click();
      const initial = await getMemoEditor(target);
      replaceMemoContent(initial, 'Draft from inline');
      initial.dispatch({ selection: { anchor: 4, head: 8 } });
      focusEdit();

      await vi.waitFor(() => expect(target.querySelector('.archive-page')).toBeNull());
      const focused = await getMemoEditor(target);
      expect(focused.state.doc.toString()).toBe('Draft from inline');
      expect(focused.state.selection.main).toMatchObject({ anchor: 4, head: 8 });
      expect(undo(focused)).toBe(true);
      expect(focused.state.doc.toString()).toBe(note.content);
      expect(redo(focused)).toBe(true);
      expect(focused.state.doc.toString()).toBe('Draft from inline');
      const submitted = 'Draft continued in focus';
      replaceMemoContent(focused, submitted);
      focused.dispatch({ selection: { anchor: 11 } });
      target.querySelector<HTMLButtonElement>('.note-edit-form button:last-child')!.click();
      await vi.waitFor(() => expect(target.textContent).toContain('Connection lost'));
      expect(focused.state.doc.toString()).toBe(submitted);
      focused.contentDOM.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );

      await vi.waitFor(() => expect(target.querySelector('.archive-page')).not.toBeNull());
      const inline = await getMemoEditor(target);
      expect(inline.state.doc.toString()).toBe(submitted);
      expect(inline.state.selection.main.head).toBe(11);
      expect(document.activeElement).toBe(inline.contentDOM);
      inline.contentDOM.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      const resumeDraft = await vi.waitFor(() => {
        const button = [...target.querySelectorAll('button')].find(
          (item) => item.textContent?.trim() === 'Resume draft',
        );
        expect(button).toBeDefined();
        return button!;
      });
      resumeDraft.click();
      expect((await getMemoEditor(target)).state.doc.toString()).toBe(submitted);
      focusEdit();
      await vi.waitFor(() => expect(target.querySelector('.archive-page')).toBeNull());
      await getMemoEditor(target);
      target.querySelector<HTMLButtonElement>('.note-edit-form button:last-child')!.click();

      await vi.waitFor(() => {
        expect(target.querySelector('.archive-page .note-preview')?.textContent).toContain(
          submitted,
        );
        expect(document.activeElement).toBe(getMore());
      });
      expect(updateNote).toHaveBeenCalledTimes(2);
      expect(updateNote).toHaveBeenLastCalledWith(note.uid, { content: submitted });
    } finally {
      await unmount(component);
    }
  });

  it('opens focus editing from the localized menu and requires confirmation to discard the draft', async () => {
    window.history.replaceState({}, '', '/archive');
    vi.mocked(getSession).mockResolvedValue(session('focus-menu-language', '2026-08-23'));
    vi.mocked(getGeneralSettings).mockResolvedValue({ language: 'zh-CN' });
    vi.mocked(getNote).mockResolvedValue(note);
    vi.mocked(listNotes).mockResolvedValue({ items: [note], page: 1, pageSize: 30, total: 1 });
    const { component, target } = mountApp();
    const getMore = () => target.querySelector<HTMLButtonElement>('[aria-label="更多备忘录操作"]');
    const getButton = (root: ParentNode, name: string) =>
      [...root.querySelectorAll('button')].find((button) => button.textContent?.trim() === name);

    try {
      await vi.waitFor(() => expect(getMore()).not.toBeNull());
      getMore()!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
      const focusEdit = await vi.waitFor(() => {
        const item = document.querySelector<HTMLAnchorElement>(
          `a[role="menuitem"][href="/notes/${note.uid}/edit"]`,
        );
        expect(item?.textContent).toContain('聚焦编辑');
        return item!;
      });
      focusEdit.click();
      const editor = await getMemoEditor(target);
      expect(document.title).toBe('编辑备忘录 · Locus Desk');
      expect(target.querySelector('main a[href="/archive"]')?.textContent).toContain('返回归档');
      replaceMemoContent(editor, 'Unsaved changes');
      editor.contentDOM.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      await vi.waitFor(() => expect(document.activeElement).toBe(getMore()));
      expect(target.querySelector('.cm-editor')).toBeNull();
      getButton(target, '继续编辑草稿')!.click();
      await getMemoEditor(target);
      getButton(target, '丢弃草稿')!.click();
      const dialog = await vi.waitFor(() => {
        const node = document.querySelector('[role="alertdialog"]');
        expect(node?.textContent).toContain('丢弃这份草稿？');
        return node!;
      });
      getButton(dialog, '丢弃草稿')!.click();
      await vi.waitFor(() => expect(document.activeElement).toBe(getMore()));
      expect(getButton(target, '继续编辑草稿')).toBeUndefined();
      expect(target.querySelector('.note-preview')?.textContent).toContain(note.content);
      expect(updateNote).not.toHaveBeenCalled();
    } finally {
      await unmount(component);
    }
  });

  it('prevents a second create while a focus save is in flight after browser Back', async () => {
    window.history.replaceState({}, '', '/notes');
    vi.mocked(getSession).mockResolvedValue(session('focus-save-in-flight', '2026-08-23'));
    const pending = deferred<Note>();
    vi.mocked(createNote).mockReturnValue(pending.promise);
    const { component, target } = mountApp();
    try {
      const input = await vi.waitFor(() => {
        const textarea = target.querySelector<HTMLTextAreaElement>('#note-composer-input');
        expect(document.activeElement).toBe(textarea);
        return textarea!;
      });
      input.click();
      await tick();
      expect(target.querySelector('.composer-actions')?.hasAttribute('inert')).toBe(false);
      expect(target.querySelector<HTMLButtonElement>('.composer-submit')?.disabled).toBe(true);
      await openComposerFocusEdit(target);
      const editor = await getMemoEditor(target);
      replaceMemoContent(editor, 'Saving in the background');
      await tick();
      target.querySelector<HTMLButtonElement>('.note-edit-form button:last-child')!.click();
      expect(createNote).toHaveBeenCalledOnce();

      window.history.back();
      const composer = await vi.waitFor(() => {
        const input = target.querySelector<HTMLTextAreaElement>('#note-composer-input');
        expect(input?.disabled).toBe(true);
        return input!;
      });
      target.querySelector<HTMLButtonElement>('.composer-submit')!.click();
      expect(createNote).toHaveBeenCalledOnce();

      const saved = {
        ...note,
        uid: 'background-save',
        status: 'ACTIVE' as const,
        content: 'Saving in the background',
      };
      vi.mocked(listNotes).mockResolvedValue({ items: [saved], page: 1, pageSize: 30, total: 1 });
      pending.resolve(saved);
      await vi.waitFor(() => {
        expect(composer.value).toBe('');
        expect(composer.disabled).toBe(false);
        expect(target.querySelector('[data-focus-uid="background-save"]')).not.toBeNull();
      });
    } finally {
      await unmount(component);
    }
  });
});

async function openComposerFocusEdit(root: HTMLElement): Promise<void> {
  const link = await vi.waitFor(() => {
    const anchor = root.querySelector<HTMLAnchorElement>('a[href="/notes/new"]');
    expect(anchor).not.toBeNull();
    return anchor!;
  });
  link.click();
}

async function getMemoEditor(root: HTMLElement): Promise<EditorView> {
  return vi.waitFor(() => {
    const node = root.querySelector<HTMLElement>('.cm-editor');
    expect(node).not.toBeNull();
    return EditorView.findFromDOM(node!)!;
  });
}

function replaceMemoContent(editor: EditorView, content: string): void {
  editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: content } });
}

function mountApp(): { component: ReturnType<typeof mount>; target: HTMLDivElement } {
  const target = document.createElement('div');
  document.body.append(target);
  return { component: mount(App, { target }), target };
}

async function signOutFromSettings(target: HTMLElement): Promise<void> {
  target.querySelector<HTMLAnchorElement>('.sidebar-footer a[href="/settings"]')!.click();
  const button = await vi.waitFor(() => {
    const signOut = target.querySelector<HTMLButtonElement>('.account-section button');
    expect(signOut).toBeTruthy();
    return signOut!;
  });
  button.click();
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
