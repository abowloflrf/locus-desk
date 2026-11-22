import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { listNotes } from '../api/notes';
import type { Note } from '../api/types';
import MemoSearchDialog from './MemoSearchDialog.svelte';

vi.mock('../api/notes', () => ({
  listNotes: vi.fn(),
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

const emptyPage = { items: [], page: 1, pageSize: 20, total: 0 };
const notePage = { items: [note], page: 1, pageSize: 20, total: 1 };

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

async function mountDialog() {
  const target = document.createElement('div');
  document.body.append(target);
  const onOpenMemo = vi.fn();
  const component = mount(MemoSearchDialog, {
    props: { open: true, timeZone: 'Asia/Singapore', onOpenMemo },
    target,
  });
  await tick();
  return { component, onOpenMemo };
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
  vi.mocked(listNotes).mockResolvedValue(notePage);
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('MemoSearchDialog', () => {
  it('searches after a typing pause and highlights the keyword', async () => {
    const { component } = await mountDialog();

    try {
      const input = dialogInput()!;
      await type(input, 'design');

      expect(listNotes).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(listNotes).toHaveBeenCalledTimes(1), { timeout: 2000 });
      expect(listNotes).toHaveBeenCalledWith(
        { page: 1, pageSize: 20, q: 'design', status: 'ACTIVE' },
        expect.any(AbortSignal),
      );

      await vi.waitFor(() => expect(document.querySelector('mark')?.textContent).toBe('design'));
      const result = document.querySelector('[data-search-result]');
      expect(result?.textContent).toContain('design tokens');
      expect(result?.textContent).toContain('#design');
      expect(document.querySelector('.search-summary')?.textContent).toContain('1 result');
    } finally {
      await unmount(component);
    }
  });

  it('searches immediately when the form is submitted', async () => {
    const { component } = await mountDialog();

    try {
      const input = dialogInput()!;
      await type(input, 'tokens');

      document
        .querySelector('[data-slot="dialog-content"] form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

      expect(listNotes).toHaveBeenCalledTimes(1);
      expect(listNotes).toHaveBeenCalledWith(
        { page: 1, pageSize: 20, q: 'tokens', status: 'ACTIVE' },
        expect.any(AbortSignal),
      );
      await vi.waitFor(() => expect(document.querySelector('mark')?.textContent).toBe('tokens'));
    } finally {
      await unmount(component);
    }
  });

  it('opens the first result with Enter once results are ready', async () => {
    const { component, onOpenMemo } = await mountDialog();

    try {
      const input = dialogInput()!;
      await type(input, 'design');
      await vi.waitFor(() => expect(document.querySelector('mark')).not.toBeNull());
      expect(document.querySelector('.search-footer')?.textContent).toContain('Open memo');

      input.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }),
      );

      expect(onOpenMemo).toHaveBeenCalledExactlyOnceWith('memo-1');
    } finally {
      await unmount(component);
    }
  });

  it('searches again with Cmd+Enter instead of opening a result', async () => {
    const { component, onOpenMemo } = await mountDialog();

    try {
      const input = dialogInput()!;
      await type(input, 'design');
      await vi.waitFor(() => expect(document.querySelector('mark')).not.toBeNull());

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
    } finally {
      await unmount(component);
    }
  });

  it('closes from the narrow-screen close button', async () => {
    const { component } = await mountDialog();

    try {
      document.querySelector<HTMLButtonElement>('.search-close')!.click();
      await vi.waitFor(() => expect(dialogInput()).toBeNull());
    } finally {
      await unmount(component);
    }
  });

  it('loads the next page when the sentinel enters the viewport', async () => {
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
    const { component } = await mountDialog();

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

  it('opens the selected memo and closes', async () => {
    vi.mocked(listNotes).mockResolvedValue(notePage);
    const { component, onOpenMemo } = await mountDialog();

    try {
      await type(dialogInput()!, 'design');
      const result = await vi.waitFor(() => {
        const link = document.querySelector<HTMLAnchorElement>('[data-search-result]');
        expect(link).not.toBeNull();
        return link!;
      });

      result.click();

      expect(onOpenMemo).toHaveBeenCalledExactlyOnceWith('memo-1');
      await vi.waitFor(() => expect(dialogInput()).toBeNull());
    } finally {
      await unmount(component);
    }
  });

  it('reports an empty result set', async () => {
    vi.mocked(listNotes).mockResolvedValue(emptyPage);
    const { component } = await mountDialog();

    try {
      await type(dialogInput()!, 'missing');

      await vi.waitFor(() =>
        expect(document.querySelector('.search-empty-title')?.textContent).toBe('No memos found'),
      );
      expect(listNotes).toHaveBeenCalledTimes(1);
    } finally {
      await unmount(component);
    }
  });
});
