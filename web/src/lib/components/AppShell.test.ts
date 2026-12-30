import { createRawSnippet, mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { listTasks } from '../api/tasks';
import type { SessionInfo } from '../api/types';
import AppShell from './AppShell.svelte';

vi.mock('../api/tasks', () => ({
  createTask: vi.fn(),
  deleteTask: vi.fn(),
  listTasks: vi.fn(),
  updateTask: vi.fn(),
}));

const session: SessionInfo = {
  user: { uid: 'user-1', username: 'owner' },
  workspace: {
    name: 'Personal',
    role: 'OWNER',
    timezone: 'Asia/Singapore',
    today: '2026-08-23',
    uid: 'workspace-1',
  },
};

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(
      (query: string) =>
        ({
          addEventListener: vi.fn(),
          matches: true,
          media: query,
          removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList,
    ),
  );
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  vi.mocked(listTasks).mockResolvedValue({ items: [] });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('AppShell modal boundaries and responsive navigation', () => {
  it('makes sidebar navigation inert while an immersive reader is open', async () => {
    const target = document.createElement('div');
    document.body.append(target);
    const children = createRawSnippet(() => ({ render: () => '<article>Reader</article>' }));
    const component = mount(AppShell, {
      props: {
        children,
        current: 'library',
        immersive: true,
        onDismissNotice: vi.fn(),
        onNavigate: vi.fn(),
        session,
      },
      target,
    });

    try {
      await tick();
      expect(inertState(target.querySelector('.sidebar'))).toBe(true);
    } finally {
      await unmount(component);
    }
  });

  it('provides unified navigation to Memos, Tasks, Library, Archive, and Settings on mobile', async () => {
    const target = document.createElement('div');
    document.body.append(target);
    const children = createRawSnippet(() => ({ render: () => '<h1>Memos</h1>' }));
    const component = mount(AppShell, {
      props: {
        children,
        current: 'notes',
        onDismissNotice: vi.fn(),
        onNavigate: vi.fn(),
        session,
      },
      target,
    });

    try {
      await tick();
      const links = [...target.querySelectorAll<HTMLAnchorElement>('a.nav-item')];
      expect(links.map((link) => link.pathname).sort()).toEqual([
        '/archive',
        '/library',
        '/notes',
        '/settings',
        '/tasks',
      ]);
      expect(target.querySelector('.todo-trigger')).toBeNull();
      expect(listTasks).not.toHaveBeenCalled();
      expect(target.querySelector('.compact-topbar [aria-label="Sign out"]')).toBeNull();
    } finally {
      await unmount(component);
    }
  });

  it('isolates the notice while the tablet Todo drawer is open', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(
        (query: string) =>
          ({
            addEventListener: vi.fn(),
            matches: query === '(max-width: 1199px)',
            media: query,
            removeEventListener: vi.fn(),
          }) as unknown as MediaQueryList,
      ),
    );
    const target = document.createElement('div');
    document.body.append(target);
    const children = createRawSnippet(() => ({ render: () => '<h1>Memos</h1>' }));
    const component = mount(AppShell, {
      props: {
        children,
        current: 'notes',
        notice: 'Refresh failed.',
        onDismissNotice: vi.fn(),
        onNavigate: vi.fn(),
        session,
      },
      target,
    });

    try {
      await tick();
      const todoButton = [
        ...target.querySelectorAll<HTMLButtonElement>('.compact-topbar button'),
      ].find((button) => button.textContent?.trim() === 'Todo')!;
      todoButton.click();
      await vi.waitFor(() =>
        expect(document.body.querySelector('[data-slot="sheet-content"]')).not.toBeNull(),
      );

      expect(todoButton.getAttribute('aria-expanded')).toBe('true');
      const notice = target.querySelector<HTMLElement>('.global-notice');
      expect(notice?.hasAttribute('inert')).toBe(true);
      expect(notice?.hidden).toBe(true);
      document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
      await vi.waitFor(() =>
        expect(document.body.querySelector('[data-slot="sheet-content"]')).toBeNull(),
      );
      expect(notice?.hasAttribute('inert')).toBe(false);
      expect(notice?.hidden).toBe(false);
    } finally {
      await unmount(component);
    }
  });

  it.each(['notes', 'library'] as const)(
    'keeps sidebar focus and persists both states on %s at 1280px',
    async (current) => {
      vi.mocked(window.matchMedia).mockImplementation(
        (query) =>
          ({
            addEventListener: vi.fn(),
            matches: Number(query.match(/max-width: (\d+)px/)?.[1]) >= 1280,
            media: query,
            removeEventListener: vi.fn(),
          }) as unknown as MediaQueryList,
      );
      localStorage.setItem('locus:sidebar-collapsed', 'true');
      const target = document.createElement('div');
      document.body.append(target);
      const children = createRawSnippet(() => ({ render: () => '<h1>Memos</h1>' }));
      const component = mount(AppShell, {
        props: {
          children,
          current,
          onDismissNotice: vi.fn(),
          onNavigate: vi.fn(),
          session,
        },
        target,
      });

      try {
        await tick();
        const toggle = target.querySelector<HTMLButtonElement>('.sidebar-toggle')!;
        const navigation = target.querySelector<HTMLElement>('#sidebar-navigation')!;
        expect(toggle.getAttribute('aria-controls')).toBe(navigation.id);
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        toggle.focus();

        for (const expanded of [true, false]) {
          toggle.click();
          await tick();
          expect(target.querySelector('.sidebar-toggle')).toBe(toggle);
          expect(document.activeElement).toBe(toggle);
          expect(toggle.getAttribute('aria-expanded')).toBe(String(expanded));
          expect(localStorage.getItem('locus:sidebar-collapsed')).toBe(String(!expanded));
        }
      } finally {
        localStorage.removeItem('locus:sidebar-collapsed');
        await unmount(component);
      }
    },
  );

  it('renders unified desktop navigation and a toggleable Todo context rail on Memos', async () => {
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
    const target = document.createElement('div');
    document.body.append(target);
    const children = createRawSnippet(() => ({ render: () => '<h1>Memos</h1>' }));
    const onToggleTodoRail = vi.fn();
    const onNavigate = vi.fn();
    const component = mount(AppShell, {
      props: {
        children,
        current: 'notes',
        onDismissNotice: vi.fn(),
        onNavigate,
        onToggleTodoRail,
        session,
        todoRailOpen: true,
      },
      target,
    });

    try {
      await tick();
      expect(target.querySelectorAll('.sidebar .nav-item[aria-current="page"]')).toHaveLength(1);
      expect(target.querySelector('.sidebar .nav-item[title="Workspace"]')).toBeNull();
      expect(target.querySelector('.sidebar .nav-item[title="Memos"]')).not.toBeNull();
      expect(target.querySelector('.sidebar .nav-item[title="Tasks"]')).not.toBeNull();
      expect(target.querySelector('.sidebar .nav-item[title="Library"]')).not.toBeNull();
      expect(target.querySelector('.sidebar .nav-item[title="Archive"]')).not.toBeNull();

      const stage = target.querySelector('.workspace-stage')!;
      const todoRail = target.querySelector<HTMLElement>('#todo-panel')!;
      expect(stage.classList.contains('has-todo-rail')).toBe(true);
      expect(stage.classList.contains('todo-rail-open')).toBe(true);
      expect(inertState(todoRail)).toBe(false);
      await vi.waitFor(() => expect(listTasks).toHaveBeenCalledOnce());

      const slider = target.querySelector<HTMLElement>('[role="slider"]')!;
      slider.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'End' }));
      slider.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' }));
      await tick();
      expect(slider.getAttribute('aria-valuenow')).toBe(slider.getAttribute('aria-valuemax'));
      slider.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
      await tick();
      expect(Number(slider.getAttribute('aria-valuenow'))).toBeLessThan(
        Number(slider.getAttribute('aria-valuemax')),
      );
      expect(localStorage.getItem('locus:todo-width')).toBe(slider.getAttribute('aria-valuenow'));

      target.querySelector<HTMLButtonElement>('[aria-label="Hide Todo panel"]')?.click();
      expect(onToggleTodoRail).toHaveBeenCalledOnce();

      target.querySelector<HTMLAnchorElement>('[aria-label="Open all tasks"]')?.click();
      expect(onNavigate).toHaveBeenCalledWith('tasks');
    } finally {
      localStorage.removeItem('locus:todo-width');
      await unmount(component);
    }
  });

  it('marks the desktop Todo context rail inert when collapsed', async () => {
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
    const target = document.createElement('div');
    document.body.append(target);
    const children = createRawSnippet(() => ({ render: () => '<h1>Memos</h1>' }));
    const component = mount(AppShell, {
      props: {
        children,
        current: 'notes',
        onDismissNotice: vi.fn(),
        onNavigate: vi.fn(),
        session,
        todoRailOpen: false,
      },
      target,
    });

    try {
      await tick();
      const stage = target.querySelector('.workspace-stage')!;
      const todoRail = target.querySelector<HTMLElement>('#todo-panel')!;
      expect(stage.classList.contains('has-todo-rail')).toBe(true);
      expect(stage.classList.contains('todo-rail-open')).toBe(false);
      expect(inertState(todoRail)).toBe(true);
      expect(target.querySelector('[role="slider"]')).toBeNull();
      expect(todoRail.getAttribute('aria-hidden')).toBe('true');
    } finally {
      await unmount(component);
    }
  });
});

function inertState(element: Element | null): boolean | undefined {
  return (element as (HTMLElement & { inert?: boolean }) | null)?.inert;
}
