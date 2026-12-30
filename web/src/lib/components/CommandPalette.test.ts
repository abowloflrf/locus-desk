import { deferred } from '../../test/deferred';
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { listLibraryItems } from '../api/library';
import { listNotes } from '../api/notes';
import { listTasks } from '../api/tasks';
import type { LibraryItem, Note, Task } from '../api/types';
import { theme } from '../theme';
import CommandPalette from './CommandPalette.svelte';

vi.mock('../api/notes', () => ({
  listNotes: vi.fn(),
}));

vi.mock('../api/tasks', () => ({
  listTasks: vi.fn(),
}));

vi.mock('../api/library', () => ({
  listLibraryItems: vi.fn(),
}));

const note: Note = {
  uid: 'memo-1',
  content: 'Notes on design tokens and typography.',
  status: 'ACTIVE',
  pinned: false,
  tags: ['design'],
  createdAt: '2026-08-23T12:00:00.000Z',
  updatedAt: '2026-08-23T12:00:00.000Z',
};

const task: Task = {
  uid: 'task-1',
  title: 'Review design checklist',
  description: 'Verify color contrast and keyboard flow.',
  status: 'TODO',
  priority: 0,
  dueDate: '2026-08-25',
  dueTime: null,
  sortKey: 1,
  completedAt: null,
  createdAt: '2026-08-23T12:00:00.000Z',
  updatedAt: '2026-08-23T12:00:00.000Z',
};

const libraryItem: LibraryItem = {
  uid: 'lib-1',
  originalUrl: 'https://example.com/design-systems',
  normalizedUrl: 'https://example.com/design-systems',
  canonicalUrl: null,
  title: 'Design Systems Handbook',
  siteName: 'Example Press',
  author: null,
  publishedAt: null,
  excerpt: 'A guide to design systems.',
  itemKind: 'ARTICLE',
  status: 'ACTIVE',
  readAt: null,
  starred: false,
  processingStatus: 'READY',
  lastError: null,
  fetchedAt: '2026-08-23T12:00:00.000Z',
  contentVersion: 1,
  contentAvailable: true,
  tags: [],
  captures: [],
  createdAt: '2026-08-23T12:00:00.000Z',
  updatedAt: '2026-08-23T12:00:00.000Z',
};

const notePage = { items: [note], page: 1, pageSize: 20, total: 1 };
const taskPage = { items: [task] };
const libraryPage = { items: [libraryItem], page: 1, pageSize: 5, total: 1 };

function dialogInput(): HTMLInputElement | null {
  return document.querySelector<HTMLInputElement>(
    '[data-slot="dialog-content"] input[type="search"]',
  );
}

async function type(input: HTMLInputElement, value: string): Promise<void> {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
}

async function mountPalette(overrides: Record<string, unknown> = {}) {
  const target = document.createElement('div');
  document.body.append(target);
  const onNavigate = vi.fn();
  const onOpenMemo = vi.fn();
  const onNewMemo = vi.fn();
  const onOpenLibraryItem = vi.fn();
  const onToggleTodoPanel = vi.fn();
  const component = mount(CommandPalette, {
    props: {
      open: true,
      currentRoute: 'notes' as const,
      timeZone: 'Asia/Singapore',
      todoPanelAvailable: true,
      todoPanelOpen: false,
      onNavigate,
      onOpenMemo,
      onNewMemo,
      onOpenLibraryItem,
      onToggleTodoPanel,
      ...overrides,
    },
    target,
  });
  await tick();
  return {
    component,
    onNavigate,
    onOpenMemo,
    onNewMemo,
    onOpenLibraryItem,
    onToggleTodoPanel,
  };
}

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(
      (query: string) =>
        ({
          addEventListener: vi.fn(),
          matches: false,
          media: query,
          removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList,
    ),
  );
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  theme.setPreference('system');
  vi.mocked(listNotes).mockResolvedValue(notePage);
  vi.mocked(listTasks).mockResolvedValue({ items: [] });
  vi.mocked(listLibraryItems).mockResolvedValue({ items: [], page: 1, pageSize: 5, total: 0 });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('CommandPalette', () => {
  it('shows quick actions and navigation when query is empty and runs theme toggle and navigation', async () => {
    const toggleSpy = vi.spyOn(theme, 'toggle');
    const { component, onNavigate } = await mountPalette();

    try {
      const items = Array.from(document.querySelectorAll<HTMLElement>('[data-palette-item]'));
      expect(items.some((el) => el.textContent?.includes('New memo'))).toBe(true);
      expect(items.some((el) => el.textContent?.includes('Show Todo panel'))).toBe(true);
      expect(items.some((el) => el.textContent?.includes('Library'))).toBe(true);
      expect(items.some((el) => el.textContent?.includes('Current'))).toBe(true);

      const themeButton = items.find((el) =>
        el.textContent?.includes('Switch to dark mode'),
      ) as HTMLButtonElement;
      themeButton.click();
      expect(toggleSpy).toHaveBeenCalledOnce();
      await vi.waitFor(() => expect(dialogInput()).toBeNull());
    } finally {
      await unmount(component);
    }

    const second = await mountPalette();
    try {
      const libraryLink = Array.from(
        document.querySelectorAll<HTMLElement>('[data-palette-item]'),
      ).find((el) => el.textContent?.includes('Library')) as HTMLAnchorElement;
      libraryLink.click();
      expect(second.onNavigate).toHaveBeenCalledExactlyOnceWith('library');
    } finally {
      await unmount(second.component);
    }
  });

  it('keeps navigation matches out of the quick actions group', async () => {
    const { component } = await mountPalette();
    try {
      await type(dialogInput()!, 'library');
      await vi.waitFor(() => expect(listNotes).toHaveBeenCalled());
      const navigation = document.querySelector('section[aria-label="Go to"]');
      expect(navigation?.querySelector('a')?.textContent).toContain('Library');
      expect(document.querySelector('section[aria-label="Quick actions"] a')).toBeNull();
    } finally {
      await unmount(component);
    }
  });

  it('searches across memos, tasks, and library, opens first result with Enter, and re-searches with Cmd+Enter', async () => {
    vi.mocked(listTasks).mockResolvedValue(taskPage);
    vi.mocked(listLibraryItems).mockResolvedValue(libraryPage);
    const { component, onNavigate, onOpenMemo } = await mountPalette();

    try {
      const input = dialogInput()!;
      await type(input, 'design');
      await vi.waitFor(() => expect(document.querySelector('mark')).not.toBeNull());

      const bodyText = document.body.textContent ?? '';
      expect(bodyText).toContain('Review design checklist');
      expect(bodyText).toContain('Design Systems Handbook');
      expect(bodyText).toContain('Notes on design tokens');

      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          key: 'Enter',
          metaKey: true,
        }),
      );

      expect(listNotes).toHaveBeenCalledTimes(2);
      expect(onOpenMemo).not.toHaveBeenCalled();
      expect(onNavigate).not.toHaveBeenCalled();

      await tick();
      await vi.waitFor(() =>
        expect(document.querySelector('.palette-body')?.getAttribute('aria-busy')).toBe('false'),
      );
      input.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }),
      );

      // Tasks appear before Library and Memos in result order.
      expect(onNavigate).toHaveBeenCalledExactlyOnceWith('tasks');
    } finally {
      await unmount(component);
    }
  });

  it('opens the first memo with Enter when only memos match', async () => {
    const { component, onOpenMemo } = await mountPalette();

    try {
      const input = dialogInput()!;
      await type(input, 'design');
      await vi.waitFor(() => expect(document.querySelector('mark')).not.toBeNull());

      input.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }),
      );

      expect(onOpenMemo).toHaveBeenCalledExactlyOnceWith('memo-1');
    } finally {
      await unmount(component);
    }
  });

  it('closes from the narrow-screen close button', async () => {
    const { component } = await mountPalette();

    try {
      document.querySelector<HTMLButtonElement>('.palette-close')!.click();
      await vi.waitFor(() => expect(dialogInput()).toBeNull());
    } finally {
      await unmount(component);
    }
  });

  it('aborts superseded searches immediately and cancels all sources on unmount', async () => {
    const pending = deferred<typeof notePage>();
    vi.mocked(listNotes).mockReturnValue(pending.promise);
    const { component } = await mountPalette();
    const input = dialogInput()!;
    const submit = () =>
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    try {
      await type(input, 'first');
      submit();
      const first = vi.mocked(listNotes).mock.calls[0][1]!;
      expect(first.aborted).toBe(false);
      await type(input, 'second');
      expect(first.aborted).toBe(true);
      submit();
      expect(listNotes).toHaveBeenCalledTimes(2);
    } finally {
      await unmount(component);
      pending.resolve(notePage);
    }
    for (const source of [listNotes, listTasks, listLibraryItems]) {
      expect(vi.mocked(source).mock.calls.at(-1)?.[1]?.aborted).toBe(true);
    }
  });

  it('loads the next memo page when the sentinel enters the viewport', async () => {
    let notify: (() => void) | undefined;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          notify = () =>
            callback(
              [{ isIntersecting: true } as IntersectionObserverEntry],
              this as unknown as IntersectionObserver,
            );
        }
        observe() {}
        disconnect() {}
      },
    );
    const nextNote: Note = { ...note, uid: 'memo-2', pinned: false, tags: [] };
    vi.mocked(listNotes).mockImplementation((params = {}) =>
      Promise.resolve(
        params.page === 2
          ? { items: [nextNote], page: 2, pageSize: 20, total: 2 }
          : { items: [note], page: 1, pageSize: 20, total: 2 },
      ),
    );
    const { component } = await mountPalette();

    try {
      await type(dialogInput()!, 'design');
      await vi.waitFor(() =>
        expect(document.querySelectorAll('[data-search-result]')).toHaveLength(1),
      );
      await vi.waitFor(() => expect(notify).toBeTypeOf('function'));

      notify!();

      await vi.waitFor(() =>
        expect(document.querySelectorAll('[data-search-result]')).toHaveLength(2),
      );
      expect(listNotes).toHaveBeenLastCalledWith(
        { page: 2, pageSize: 20, q: 'design', status: 'ACTIVE' },
        expect.any(AbortSignal),
      );
    } finally {
      await unmount(component);
    }
  });

  it('still shows memo results when tasks and library searches fail', async () => {
    vi.mocked(listTasks).mockRejectedValue(new Error('Tasks unavailable'));
    vi.mocked(listLibraryItems).mockRejectedValue(new Error('Library unavailable'));
    const { component, onOpenMemo } = await mountPalette();

    try {
      const input = dialogInput()!;
      await type(input, 'design');
      await vi.waitFor(() => expect(document.querySelector('mark')).not.toBeNull());

      expect(document.querySelectorAll('[data-search-result]')).toHaveLength(1);
      input.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }),
      );
      expect(onOpenMemo).toHaveBeenCalledExactlyOnceWith('memo-1');
    } finally {
      await unmount(component);
    }
  });
});
