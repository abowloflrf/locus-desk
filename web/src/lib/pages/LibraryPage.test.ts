import { installDialogPolyfill, uninstallDialogPolyfill, waitForDialog } from '../../test/dialog';
import { deferred } from '../../test/deferred';
import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  acceptLibraryRefreshCandidate,
  createLibraryItem,
  deleteLibraryItem,
  discardLibraryRefreshCandidate,
  getLibraryContent,
  getLibraryItem,
  listLibraryItems,
  retryLibraryItem,
  updateLibraryItem,
} from '../api/library';
import type { LibraryItem, ListLibraryItemsResponse, SessionInfo } from '../api/types';
import LibraryPage from './LibraryPage.svelte';

vi.mock('../api/library', () => ({
  acceptLibraryRefreshCandidate: vi.fn(),
  createLibraryItem: vi.fn(),
  deleteLibraryItem: vi.fn(),
  discardLibraryRefreshCandidate: vi.fn(),
  getLibraryContent: vi.fn(),
  getLibraryItem: vi.fn(),
  listLibraryItems: vi.fn(),
  retryLibraryItem: vi.fn(),
  updateLibraryItem: vi.fn(),
}));

const session: SessionInfo = {
  user: { uid: 'user-1', username: 'owner' },
  workspace: {
    name: 'Personal',
    role: 'OWNER',
    timezone: 'Asia/Singapore',
    today: '2026-08-24',
    uid: 'workspace-1',
  },
};

beforeEach(() => {
  window.history.replaceState({}, '', '/library');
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
  vi.mocked(createLibraryItem).mockResolvedValue(item('created', 'Created link'));
  vi.mocked(acceptLibraryRefreshCandidate).mockImplementation(async (uid) => item(uid, uid));
  vi.mocked(deleteLibraryItem).mockResolvedValue();
  vi.mocked(discardLibraryRefreshCandidate).mockImplementation(async (uid) => item(uid, uid));
  vi.mocked(getLibraryContent).mockResolvedValue({
    contentVersion: 1,
    fetchedAt: '2026-08-24T02:00:00.000Z',
    plainText: 'Readable content.',
    safeHtml: '<p>Readable content.</p>',
  });
  vi.mocked(getLibraryItem).mockImplementation(async (uid) => item(uid, uid));
  vi.mocked(listLibraryItems).mockResolvedValue(page([]));
  vi.mocked(retryLibraryItem).mockImplementation(async (uid) =>
    item(uid, uid, { processingStatus: 'PENDING' }),
  );
  vi.mocked(updateLibraryItem).mockImplementation(async (uid, payload) => ({
    ...item(uid, uid),
    ...payload,
    readAt: payload.read === undefined ? null : payload.read ? '2026-08-24T02:00:00.000Z' : null,
  }));
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('LibraryPage', () => {
  it('edits title and tags together and keeps the draft after a failed save', async () => {
    const original = item('alpha', 'Alpha', { tags: ['old'] });
    vi.mocked(listLibraryItems).mockResolvedValue(
      page([original, item('beta', 'Beta', { tags: ['systems'] })]),
    );
    vi.mocked(updateLibraryItem).mockRejectedValueOnce(new Error('Save failed.'));
    const { component, target } = mountPage();
    try {
      (await openLibraryAction(target, 'Alpha', 'Edit Alpha')).click();
      const title = await vi.waitFor(() => {
        const field = document.querySelector<HTMLTextAreaElement>('#library-edit-title');
        expect(field?.value).toBe('Alpha');
        return field!;
      });
      const form = title.form!;
      expect(form.querySelector<HTMLInputElement>('input[readonly]')?.value).toBe(
        original.originalUrl,
      );
      title.value = '  Renamed  ';
      title.dispatchEvent(new Event('input', { bubbles: true }));
      form.querySelector<HTMLButtonElement>('[aria-label="Remove tag old"]')!.click();
      form.querySelector<HTMLButtonElement>('.suggested-tag')!.click();
      const draft = form.querySelector<HTMLInputElement>('[name="tag"]')!;
      draft.value = '#Research';
      draft.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      form.requestSubmit();
      await vi.waitFor(() => expect(form.textContent).toContain('Save failed.'));
      expect(target.querySelector('.item-title')?.textContent).toBe('Alpha');
      expect(title.value.trim()).toBe('Renamed');
      form.requestSubmit();
      await vi.waitFor(() =>
        expect(target.querySelector('.item-title')?.textContent).toBe('Renamed'),
      );
      expect(updateLibraryItem).toHaveBeenLastCalledWith('alpha', {
        title: 'Renamed',
        tags: ['systems', 'research'],
      });
      expect(document.querySelector('#library-edit-title')).toBeNull();
    } finally {
      await unmount(component);
    }
  });

  it('clears the last tag from the reader without resubmitting the title or leaving the article', async () => {
    const original = item('alpha', 'Alpha', { tags: ['old'] });
    vi.mocked(getLibraryItem).mockResolvedValue(original);
    vi.mocked(updateLibraryItem).mockResolvedValue({ ...original, tags: [] });
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(LibraryPage, { props: { articleUid: 'alpha', session }, target });
    try {
      await vi.waitFor(() =>
        expect(target.querySelector('#library-reader-title')?.textContent).toBe('Alpha'),
      );
      target.querySelector<HTMLButtonElement>('[aria-label="More article actions"]')!.click();
      const edit = await vi.waitFor(() => {
        const entry = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
          (el) => el.textContent?.trim() === 'Edit article',
        );
        expect(entry).toBeDefined();
        return entry!;
      });
      edit.click();
      const remove = await vi.waitFor(() => {
        const button = document.querySelector<HTMLButtonElement>('[aria-label="Remove tag old"]');
        expect(button).not.toBeNull();
        return button!;
      });
      const form = remove.form!;
      remove.click();
      await tick();
      form.requestSubmit();
      await vi.waitFor(() => expect(updateLibraryItem).toHaveBeenCalledWith('alpha', { tags: [] }));
      expect(target.querySelector('#library-reader-title')?.textContent).toBe('Alpha');
    } finally {
      await unmount(component);
    }
  });

  it('combines quick views with tag and archive filters and resets them', async () => {
    const { component, target } = mountPage();
    try {
      await vi.waitFor(() => expect(listLibraryItems).toHaveBeenCalledOnce());
      await chooseFilter(target, 'Unread');
      await vi.waitFor(() =>
        expect(listLibraryItems).toHaveBeenLastCalledWith(
          expect.objectContaining({ read: false, starred: undefined, page: 1 }),
          expect.any(AbortSignal),
        ),
      );
      await chooseFilter(target, 'Starred');
      await vi.waitFor(() =>
        expect(listLibraryItems).toHaveBeenLastCalledWith(
          expect.objectContaining({ starred: true, read: undefined }),
          expect.any(AbortSignal),
        ),
      );
      await chooseFilter(target, 'Archived');
      await chooseFilter(target, 'Tag');
      const tagInput = await vi.waitFor(() => {
        const input = document.querySelector<HTMLInputElement>('#library-tag-filter');
        expect(input).not.toBeNull();
        return input!;
      });
      tagInput.value = '#Research';
      tagInput.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      tagInput.closest('form')!.requestSubmit();
      await vi.waitFor(() =>
        expect(listLibraryItems).toHaveBeenLastCalledWith(
          expect.objectContaining({ starred: true, tag: 'research', status: 'ARCHIVED', page: 1 }),
          expect.any(AbortSignal),
        ),
      );
      expect(target.querySelector('[aria-label^="Filters:"]')?.textContent).toContain('#research');
      await chooseFilter(target, 'Reset filters');
      await vi.waitFor(() =>
        expect(listLibraryItems).toHaveBeenLastCalledWith(
          expect.objectContaining({
            status: 'ACTIVE',
            tag: undefined,
            starred: undefined,
            read: undefined,
          }),
          expect.any(AbortSignal),
        ),
      );
    } finally {
      await unmount(component);
    }
  });

  it('keeps a starred item on failure and removes it after unstar succeeds', async () => {
    let starred = true;
    const alpha = item('alpha', 'Alpha', { starred: true });
    vi.mocked(listLibraryItems).mockImplementation(async (params) =>
      page(!params?.starred || starred ? [alpha] : []),
    );
    vi.mocked(updateLibraryItem)
      .mockRejectedValueOnce(new Error('Connection lost'))
      .mockImplementationOnce(async () => {
        starred = false;
        return { ...alpha, starred: false };
      });
    const { component, target } = mountPage();
    try {
      await vi.waitFor(() => expect(target.textContent).toContain('Alpha'));
      await chooseFilter(target, 'Starred');
      await vi.waitFor(() => expect(listLibraryItems).toHaveBeenCalledTimes(2));
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const unstar = await vi.waitFor(() => {
          const action = target.querySelector<HTMLButtonElement>('[aria-label="Unstar Alpha"]');
          expect(action).not.toBeNull();
          return action!;
        });
        unstar.click();
        if (attempt === 0) {
          await vi.waitFor(() => expect(target.textContent).toContain('Connection lost'));
          expect(target.querySelector('[data-library-select="alpha"]')).not.toBeNull();
        }
      }
      await vi.waitFor(() =>
        expect(target.querySelector('[data-library-select="alpha"]')).toBeNull(),
      );
      expect(updateLibraryItem).toHaveBeenCalledTimes(2);
    } finally {
      await unmount(component);
    }
  });

  it('keeps a deduplicated create at one row and one total item', async () => {
    const existing = item('alpha', 'Alpha');
    vi.mocked(listLibraryItems).mockResolvedValue(page([existing]));
    vi.mocked(createLibraryItem).mockResolvedValue({
      ...existing,
      captures: [
        {
          capturedTitle: 'Alpha',
          createdAt: '2026-08-24T02:00:00.000Z',
          note: 'Second capture',
          selectedText: '',
          uid: 'capture-2',
        },
      ],
    });
    const { component, target } = mountPage();

    try {
      await vi.waitFor(() => expect(target.textContent).toContain('Alpha'));
      target.querySelector<HTMLButtonElement>('[aria-label="Add a link"]')!.click();
      await tick();
      const url = document.body.querySelector<HTMLInputElement>('#library-url')!;
      url.value = 'https://example.com/alpha';
      url.dispatchEvent(new Event('input', { bubbles: true }));
      const save = [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(
        (button) => button.textContent?.trim() === 'Save',
      )!;
      await vi.waitFor(() => expect(save.disabled).toBe(false));
      save.click();

      await vi.waitFor(() => expect(createLibraryItem).toHaveBeenCalledOnce());
      await vi.waitFor(() =>
        expect(target.querySelector('[data-library-count]')?.textContent).toContain(
          '1 item in this view',
        ),
      );
      expect(target.querySelectorAll('[data-focus-uid="alpha"]')).toHaveLength(1);
      await vi.waitFor(() =>
        expect(target.querySelector('.library-reader.preview')).not.toBeNull(),
      );
      expect(target.querySelector('.detail-metadata')).toBeNull();
    } finally {
      await unmount(component);
    }
  });

  it('saves a tagged link from the desktop list and opens its preview', async () => {
    const existing = item('alpha', 'Alpha', { tags: ['systems'] });
    const created = item('beta', 'Beta', { processingStatus: 'PENDING', tags: ['systems'] });
    vi.mocked(listLibraryItems)
      .mockResolvedValueOnce(page([existing]))
      .mockResolvedValue(page([created, existing]));
    vi.mocked(createLibraryItem).mockResolvedValue(created);
    const { component, target } = mountPage();

    try {
      await vi.waitFor(() => expect(target.textContent).toContain('Alpha'));

      const inlineUrl = target.querySelector<HTMLInputElement>('#library-inline-url')!;
      inlineUrl.value = 'https://example.com/beta';
      inlineUrl.dispatchEvent(new Event('input', { bubbles: true }));

      target
        .querySelector<HTMLButtonElement>('[aria-controls="library-inline-tags-panel"]')!
        .click();
      await tick();

      const suggestedTag = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
        (button) => button.textContent?.trim() === '#systems',
      )!;
      suggestedTag.click();
      await tick();

      const saveLink = [
        ...target.querySelectorAll<HTMLButtonElement>('button[type="submit"]'),
      ].find((button) => button.textContent?.trim() === 'Save link')!;
      saveLink.click();

      await vi.waitFor(() =>
        expect(createLibraryItem).toHaveBeenCalledWith({
          tags: ['systems'],
          url: 'https://example.com/beta',
        }),
      );
      await vi.waitFor(() =>
        expect(target.querySelector('.library-reader.preview')).not.toBeNull(),
      );
    } finally {
      await unmount(component);
    }
  });

  it('invalidates stale searches and clears the old view while changing status', async () => {
    const stale = deferred<ListLibraryItemsResponse>();
    const fresh = item('fresh', 'Fresh result');
    const archiveRequest = deferred<ListLibraryItemsResponse>();
    const archived = item('archived', 'Archived result', { status: 'ARCHIVED' });
    vi.mocked(listLibraryItems)
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(page([fresh]))
      .mockReturnValueOnce(archiveRequest.promise);
    const { component, target } = mountPage();

    try {
      await vi.waitFor(() => expect(listLibraryItems).toHaveBeenCalledOnce());
      const initialSignal = vi.mocked(listLibraryItems).mock.calls[0]?.[1];
      const search = target.querySelector<HTMLInputElement>('[placeholder="Search links"]')!;
      search.value = 'fresh';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      expect(initialSignal?.aborted).toBe(true);

      await vi.waitFor(() => expect(listLibraryItems).toHaveBeenCalledTimes(2), { timeout: 1_000 });
      await vi.waitFor(() => expect(target.textContent).toContain('Fresh result'));
      stale.resolve(page([item('stale', 'Stale result')]));
      await Promise.resolve();
      expect(target.textContent).not.toContain('Stale result');

      await chooseFilter(target, 'Archived');
      await tick();
      expect(target.textContent).not.toContain('Fresh result');
      expect(target.querySelector('.library-results')?.getAttribute('aria-busy')).toBe('true');
      archiveRequest.resolve(page([archived]));
      await vi.waitFor(() => expect(target.textContent).toContain('Archived result'));
      expect(vi.mocked(listLibraryItems).mock.calls[2]?.[0]).toEqual(
        expect.objectContaining({ q: 'fresh', status: 'ARCHIVED' }),
      );
    } finally {
      await unmount(component);
    }
  });

  it('restores an archived row and its focus when the optimistic request fails', async () => {
    const alpha = item('alpha', 'Alpha');
    const beta = item('beta', 'Beta');
    const update = deferred<LibraryItem>();
    vi.mocked(listLibraryItems).mockResolvedValue(page([alpha, beta]));
    vi.mocked(updateLibraryItem).mockReturnValue(update.promise);
    const { component, target } = mountPage();

    try {
      const archive = await openLibraryAction(target, 'Alpha', 'Archive Alpha');
      archive.focus();
      archive.click();
      await vi.waitFor(() => expect(target.querySelector('[data-focus-uid="alpha"]')).toBeNull());
      expect(
        document.activeElement?.closest('[data-focus-uid]')?.getAttribute('data-focus-uid'),
      ).toBe('beta');

      update.reject(new Error('Archive failed.'));
      await vi.waitFor(() =>
        expect(target.querySelector('[data-focus-uid="alpha"]')).not.toBeNull(),
      );
      expect(
        document.activeElement?.closest('[data-focus-uid]')?.getAttribute('data-focus-uid'),
      ).toBe('alpha');
      expect(target.querySelector('.status-error')?.textContent).toContain('Archive failed.');
    } finally {
      await unmount(component);
    }
  });

  it('closes a side preview when resizing into the list-only layout', async () => {
    let listOnly = false;
    let mediaChange: ((event: MediaQueryListEvent) => void) | undefined;
    vi.stubGlobal(
      'matchMedia',
      vi.fn(
        (query: string) =>
          ({
            addEventListener: vi.fn((_type, listener) => {
              mediaChange = listener as (event: MediaQueryListEvent) => void;
            }),
            get matches() {
              return listOnly;
            },
            media: query,
            removeEventListener: vi.fn(),
          }) as unknown as MediaQueryList,
      ),
    );
    const ready = item('alpha', 'Alpha', {
      contentAvailable: true,
      contentVersion: 1,
      processingStatus: 'READY',
    });
    vi.mocked(listLibraryItems).mockResolvedValue(page([ready]));
    vi.mocked(getLibraryItem).mockResolvedValue(ready);
    const { component, target } = mountPage();

    try {
      const select = await vi.waitFor(() => {
        const button = target.querySelector<HTMLButtonElement>('[data-library-select="alpha"]');
        expect(button).not.toBeNull();
        return button!;
      });
      select.click();
      await vi.waitFor(() =>
        expect(target.querySelector('.library-reader.preview')).not.toBeNull(),
      );

      listOnly = true;
      mediaChange?.({ matches: true, media: '(max-width: 1023px)' } as MediaQueryListEvent);

      await vi.waitFor(() => expect(target.querySelector('.library-reader.preview')).toBeNull());
      await vi.waitFor(() => expect(document.activeElement).toBe(select));
      expect(target.querySelector('[data-library-select="alpha"]')).not.toBeNull();
      expect(document.body.querySelector('[data-slot="sheet-content"]')).toBeNull();

      select.click();
      await vi.waitFor(() => expect(target.querySelector('.library-reader')).not.toBeNull());
      expect(target.querySelector('.library-reader.preview')).toBeNull();
      expect(getLibraryItem).toHaveBeenCalledOnce();
    } finally {
      await unmount(component);
    }
  });

  it('opens a mobile article directly and restores the Library list on browser Back', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(
        (query: string) =>
          ({
            addEventListener: vi.fn(),
            matches: query === '(max-width: 1023px)' || query === '(max-width: 767px)',
            media: query,
            removeEventListener: vi.fn(),
          }) as unknown as MediaQueryList,
      ),
    );
    const ready = item('alpha', 'Alpha', {
      contentAvailable: true,
      contentVersion: 1,
      processingStatus: 'READY',
    });
    vi.mocked(listLibraryItems).mockResolvedValue(page([ready]));
    const onImmersiveChange = vi.fn();
    const { component, target } = mountPage(onImmersiveChange);

    try {
      const select = await vi.waitFor(() => {
        const button = target.querySelector<HTMLButtonElement>('[data-library-select="alpha"]');
        expect(button).not.toBeNull();
        return button!;
      });
      const list = target.querySelector<HTMLElement>('.library-page')!;
      const favicon = select.querySelector<HTMLImageElement>('.item-favicon img')!;
      select.focus();
      select.click();

      await vi.waitFor(() => expect(target.querySelector('.library-reader')).not.toBeNull());
      expect(target.querySelector('.library-reader.preview')).toBeNull();
      expect(document.body.querySelector('[data-slot="sheet-content"]')).toBeNull();
      expect(list.hidden).toBe(true);
      expect(list.inert).toBe(true);
      expect(favicon.isConnected).toBe(true);
      expect(getLibraryItem).not.toHaveBeenCalled();
      expect(onImmersiveChange).toHaveBeenLastCalledWith(true);
      expect(window.history.state?.locusLibraryReader).toBe('alpha');

      window.history.replaceState({}, '', '/library');
      window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));

      const restored = await vi.waitFor(() => {
        const button = target.querySelector<HTMLButtonElement>('[data-library-select="alpha"]');
        expect(button).not.toBeNull();
        return button!;
      });
      await vi.waitFor(() => expect(document.activeElement).toBe(restored));
      expect(onImmersiveChange).toHaveBeenLastCalledWith(false);
      expect(restored).toBe(select);
      expect(restored.querySelector('.item-favicon img')).toBe(favicon);
      expect(list.hidden).toBe(false);
      expect(list.inert).toBe(false);
      expect(listLibraryItems).toHaveBeenCalledOnce();
    } finally {
      await unmount(component);
    }
  });

  it('keeps delete failures in the confirmation dialog, then focuses the neighbor on success', async () => {
    installDialogPolyfill();
    const alpha = item('alpha', 'Alpha');
    const beta = item('beta', 'Beta');
    vi.mocked(listLibraryItems)
      .mockResolvedValueOnce(page([alpha, beta]))
      .mockResolvedValue(page([beta]));
    vi.mocked(deleteLibraryItem)
      .mockRejectedValueOnce(new Error('Delete failed.'))
      .mockResolvedValue();
    const { component, target } = mountPage();

    try {
      const deleteButton = await openLibraryAction(target, 'Alpha', 'Delete Alpha');
      deleteButton.focus();
      deleteButton.click();
      await waitForDialog(true);
      const confirm = document.body.querySelector<HTMLButtonElement>(
        '[data-slot="alert-dialog-action"]',
      )!;
      confirm.click();

      await vi.waitFor(() =>
        expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
          'Delete failed.',
        ),
      );
      expect(document.body.querySelector('[data-slot="alert-dialog-content"]')).not.toBeNull();
      expect(target.querySelector('[data-focus-uid="alpha"]')).not.toBeNull();

      confirm.click();
      await waitForDialog(false);
      await vi.waitFor(() => expect(target.querySelector('[data-focus-uid="alpha"]')).toBeNull());
      await vi.waitFor(() =>
        expect(
          document.activeElement?.closest('[data-focus-uid]')?.getAttribute('data-focus-uid'),
        ).toBe('beta'),
      );
      expect(target.querySelector('[data-action-status]')?.textContent).toContain(
        'Library item deleted.',
      );
    } finally {
      await unmount(component);
      uninstallDialogPolyfill();
    }
  });

  it('retries failed capture and moves the detail into a stable pending state', async () => {
    const failed = item('alpha', 'Alpha', {
      lastError: 'The source timed out.',
      processingStatus: 'FAILED',
    });
    const pending = item('alpha', 'Alpha', {
      processingStatus: 'PENDING',
    });
    vi.mocked(listLibraryItems).mockResolvedValue(page([failed]));
    vi.mocked(getLibraryItem).mockResolvedValue(failed);
    vi.mocked(retryLibraryItem).mockResolvedValue(pending);
    const { component, target } = mountPage();

    try {
      const select = await vi.waitFor(() => {
        const button = target.querySelector<HTMLButtonElement>('[data-library-select="alpha"]');
        expect(button).not.toBeNull();
        return button!;
      });
      select.click();
      const retry = await vi.waitFor(() => {
        expect(target.textContent).toContain('The source timed out.');
        const button = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
          (entry) => entry.textContent?.trim() === 'Retry',
        );
        expect(button).not.toBeUndefined();
        return button!;
      });
      retry.click();

      await vi.waitFor(() =>
        expect(retryLibraryItem).toHaveBeenCalledWith('alpha', expect.any(AbortSignal)),
      );
      await vi.waitFor(() => expect(target.textContent).toContain('Preparing article'));
      expect(target.querySelector('[data-action-status]')?.textContent).toContain(
        'Content capture queued.',
      );
      expect(target.textContent).not.toContain('The source timed out.');
    } finally {
      await unmount(component);
    }
  });

  it('cancels a pending search result lookup when leaving Library', async () => {
    const lookup = deferred<LibraryItem>();
    vi.mocked(getLibraryItem).mockReturnValueOnce(lookup.promise);
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(LibraryPage, { target, props: { session, focusItemUid: 'missing' } });
    await flushUpdates();
    await unmount(component);
    expect(getLibraryItem).toHaveBeenCalledOnce();
    expect(vi.mocked(getLibraryItem).mock.calls[0][1]?.aborted).toBe(true);
    lookup.resolve(item('missing', 'Late result'));
    await flushUpdates();
    expect(getLibraryItem).toHaveBeenCalledOnce();
  });

  it('aborts an in-flight pending poll and clears its timer when details close', async () => {
    vi.useFakeTimers();
    const pendingItem = item('alpha', 'Alpha', { processingStatus: 'PENDING' });
    const pendingPoll = deferred<LibraryItem>();
    vi.mocked(listLibraryItems).mockResolvedValue(page([pendingItem]));
    vi.mocked(getLibraryItem)
      .mockResolvedValueOnce(pendingItem)
      .mockReturnValueOnce(pendingPoll.promise);
    const { component, target } = mountPage();

    try {
      await flushUpdates();
      const select = target.querySelector<HTMLButtonElement>('[data-library-select="alpha"]')!;
      expect(select).not.toBeNull();
      select.click();
      await flushUpdates();
      expect(getLibraryItem).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(2_000);
      await flushUpdates();
      expect(getLibraryItem).toHaveBeenCalledTimes(2);
      const pollSignal = vi.mocked(getLibraryItem).mock.calls[1]?.[1];
      expect(pollSignal?.aborted).toBe(false);

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await flushUpdates();
      expect(pollSignal?.aborted).toBe(true);
      await vi.advanceTimersByTimeAsync(6_000);
      expect(getLibraryItem).toHaveBeenCalledTimes(2);
    } finally {
      await unmount(component);
      vi.useRealTimers();
    }
  });

  it('previews ready content and restores the expand button after full-screen reading', async () => {
    const ready = item('alpha', 'Alpha', {
      contentAvailable: true,
      contentVersion: 1,
      processingStatus: 'READY',
    });
    vi.mocked(listLibraryItems).mockResolvedValue(page([ready, item('beta', 'Beta')]));
    vi.mocked(getLibraryItem).mockResolvedValue(ready);
    const { component, target } = mountPage();

    try {
      const select = await vi.waitFor(() => {
        const button = target.querySelector<HTMLButtonElement>('[data-library-select="alpha"]');
        expect(button).not.toBeNull();
        return button!;
      });
      const list = target.querySelector<HTMLElement>('.library-page')!;
      const favicons = [...target.querySelectorAll<HTMLImageElement>('.item-favicon img')];
      favicons[1]!.dispatchEvent(new Event('error'));
      select.click();
      const expand = await vi.waitFor(() => {
        expect(target.querySelector('.library-reader.preview')).not.toBeNull();
        const button = target.querySelector<HTMLButtonElement>('[data-library-expand="alpha"]');
        expect(button).not.toBeNull();
        return button!;
      });
      expect([...target.querySelectorAll('.item-favicon img')]).toEqual(favicons);
      expand.focus();
      expand.click();

      await vi.waitFor(() => expect(document.activeElement?.id).toBe('library-reader-title'));
      expect(target.querySelector('.library-reader.preview')).toBeNull();
      expect(list.hidden).toBe(true);
      expect(list.inert).toBe(true);
      expect(favicons.every((favicon) => favicon.isConnected)).toBe(true);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

      const restored = await vi.waitFor(() => {
        const button = target.querySelector<HTMLButtonElement>('[data-library-expand="alpha"]');
        expect(button).not.toBeNull();
        return button!;
      });
      await vi.waitFor(() => expect(document.activeElement).toBe(restored));
      expect(target.querySelector('.library-reader.preview')).not.toBeNull();
      expect(list.hidden).toBe(false);
      expect(list.inert).toBe(false);
      const restoredFavicons = [...target.querySelectorAll('.item-favicon img')];
      favicons.forEach((favicon, index) => expect(restoredFavicons[index]).toBe(favicon));
      expect(favicons[1]!.hidden).toBe(true);
      expect(listLibraryItems).toHaveBeenCalledOnce();
    } finally {
      await unmount(component);
    }
  });

  it('keeps the reader preview mounted while a ready article is refreshed', async () => {
    const ready = item('alpha', 'Alpha', {
      contentAvailable: true,
      contentVersion: 1,
      processingStatus: 'READY',
    });
    const pending = item('alpha', 'Alpha', { processingStatus: 'PENDING' });
    vi.mocked(listLibraryItems).mockResolvedValue(page([ready]));
    vi.mocked(getLibraryItem).mockResolvedValue(ready);
    vi.mocked(retryLibraryItem).mockResolvedValue(pending);
    const { component, target } = mountPage();

    try {
      const select = await vi.waitFor(() => {
        const button = target.querySelector<HTMLButtonElement>('[data-library-select="alpha"]');
        expect(button).not.toBeNull();
        return button!;
      });
      select.click();
      const moreActions = await vi.waitFor(() => {
        expect(target.querySelector('.library-reader.preview')).not.toBeNull();
        const button = target.querySelector<HTMLButtonElement>(
          '[aria-label="More article actions"]',
        );
        expect(button).not.toBeNull();
        return button!;
      });
      moreActions.click();
      const refresh = await vi.waitFor(() => {
        const menuItem = document.body.querySelector<HTMLElement>('[aria-label="Refresh article"]');
        expect(menuItem).not.toBeNull();
        return menuItem!;
      });
      refresh.click();

      await vi.waitFor(() => expect(target.textContent).toContain('Preparing article…'));
      expect(target.querySelector('.library-reader.preview')).not.toBeNull();
      expect(
        target.querySelector('.detail-header, .detail-metadata, .captures-section'),
      ).toBeNull();
    } finally {
      await unmount(component);
    }
  });

  it('cancels stale retry state when switching details', async () => {
    const alpha = item('alpha', 'Alpha', { processingStatus: 'FAILED' });
    const beta = item('beta', 'Beta', { processingStatus: 'FAILED' });
    const alphaRetry = deferred<LibraryItem>();
    vi.mocked(listLibraryItems).mockResolvedValue(page([alpha, beta]));
    vi.mocked(getLibraryItem).mockImplementation(async (uid) => (uid === 'alpha' ? alpha : beta));
    vi.mocked(retryLibraryItem)
      .mockReturnValueOnce(alphaRetry.promise)
      .mockResolvedValueOnce(item('beta', 'Beta', { processingStatus: 'PENDING' }));
    const { component, target } = mountPage();

    try {
      const alphaSelect = await vi.waitFor(() => {
        const button = target.querySelector<HTMLButtonElement>('[data-library-select="alpha"]');
        expect(button).not.toBeNull();
        return button!;
      });
      alphaSelect.click();
      const alphaRetryButton = await vi.waitFor(() => {
        const button = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
          (entry) => entry.textContent?.trim() === 'Retry',
        );
        expect(button).not.toBeUndefined();
        return button!;
      });
      alphaRetryButton.click();
      await vi.waitFor(() => expect(retryLibraryItem).toHaveBeenCalledTimes(1));
      const alphaSignal = vi.mocked(retryLibraryItem).mock.calls[0]?.[1];

      target.querySelector<HTMLButtonElement>('[data-library-select="beta"]')!.click();
      await vi.waitFor(() => expect(alphaSignal?.aborted).toBe(true));
      const betaRetryButton = await vi.waitFor(() => {
        const button = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
          (entry) => entry.textContent?.trim() === 'Retry',
        );
        expect(button?.disabled).toBe(false);
        return button!;
      });
      betaRetryButton.click();
      await vi.waitFor(() => expect(retryLibraryItem).toHaveBeenCalledTimes(2));
      alphaRetry.resolve(item('alpha', 'Alpha', { processingStatus: 'PENDING' }));

      await vi.waitFor(() => expect(target.textContent).toContain('Preparing article'));
      expect(target.querySelector('#library-reader-title')?.textContent).toBe('Beta');
      expect(target.querySelector('[data-action-status]')?.textContent).toContain(
        'Content capture queued.',
      );
    } finally {
      await unmount(component);
    }
  });

  it('opens and copies an article link from the row menu', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    vi.mocked(listLibraryItems).mockResolvedValue(page([item('alpha', 'Alpha')]));
    const { component, target } = mountPage();
    try {
      await vi.waitFor(() => expect(target.textContent).toContain('Alpha'));
      target.querySelector<HTMLButtonElement>('[aria-label="Actions for Alpha"]')!.click();
      const link = await vi.waitFor(() => {
        const found = document.querySelector<HTMLAnchorElement>(
          'a[href="/library/alpha"][target="_blank"]',
        );
        expect(found).not.toBeNull();
        return found!;
      });
      expect(link.rel).toContain('noopener');
      const copy = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((entry) =>
        entry.textContent?.includes('Copy Locus article link'),
      );
      expect(copy).toBeDefined();
      copy!.click();
      await vi.waitFor(() =>
        expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/library/alpha`),
      );
    } finally {
      await unmount(component);
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('opens a direct article outside the current list and reports a missing article', async () => {
    const target = document.createElement('div');
    document.body.append(target);
    const onLeaveArticle = vi.fn();
    const component = mount(LibraryPage, {
      target,
      props: { session, articleUid: 'archived', onLeaveArticle },
    });
    try {
      await vi.waitFor(() =>
        expect(target.querySelector('#library-reader-title')?.textContent).toBe('archived'),
      );
      expect(getLibraryItem).toHaveBeenCalledWith('archived', expect.any(AbortSignal));
      target.querySelector<HTMLButtonElement>('[aria-label="Back to Library"]')!.click();
      expect(onLeaveArticle).toHaveBeenCalledOnce();
    } finally {
      await unmount(component);
    }
    vi.mocked(getLibraryItem).mockRejectedValueOnce(new Error('missing'));
    const missing = mount(LibraryPage, {
      target,
      props: { session, articleUid: 'missing', onLeaveArticle },
    });
    try {
      await vi.waitFor(() => expect(target.querySelector('[role="alert"]')).not.toBeNull());
      expect(target.querySelector('.library-reader')).toBeNull();
    } finally {
      await unmount(missing);
    }
  });

  it('copies the original link from an article row action menu', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const alpha = item('alpha', 'Alpha', {
      canonicalUrl: null,
      normalizedUrl: 'https://example.com/alpha-normalized',
      originalUrl: 'https://example.com/alpha-original',
    });
    vi.mocked(listLibraryItems).mockResolvedValue(page([alpha]));
    const { component, target } = mountPage();

    try {
      await vi.waitFor(() => expect(target.textContent).toContain('Alpha'));
      const copyAction = await openLibraryAction(target, 'Alpha', 'Copy original link for Alpha');
      copyAction.click();
      await vi.waitFor(() =>
        expect(writeText).toHaveBeenCalledWith('https://example.com/alpha-normalized'),
      );
      await vi.waitFor(() =>
        expect(
          target.querySelector('li[data-copy-feedback="success"] [role="status"]')?.textContent,
        ).toBe('Copied'),
      );

      writeText.mockRejectedValueOnce(new Error('Permission denied'));
      const retryCopy = await openLibraryAction(target, 'Alpha', 'Copy original link for Alpha');
      retryCopy.click();
      await vi.waitFor(() =>
        expect(
          target.querySelector('li[data-copy-feedback="error"] [role="status"]')?.textContent,
        ).toBe('Copy failed'),
      );
    } finally {
      await unmount(component);
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('shows a truncated article title in the delete confirmation dialog and supports deleting from the reader', async () => {
    installDialogPolyfill();
    const longTitle =
      'An extraordinarily long article title that should be cleanly truncated before stretching the confirmation modal';
    const ready = item('long-1', longTitle, {
      contentAvailable: true,
      contentVersion: 1,
      processingStatus: 'READY',
    });
    vi.mocked(listLibraryItems)
      .mockResolvedValueOnce(page([ready]))
      .mockResolvedValue(page([]));
    vi.mocked(getLibraryItem).mockResolvedValue(ready);
    vi.mocked(deleteLibraryItem).mockResolvedValue();
    const onLeaveArticle = vi.fn();
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(LibraryPage, {
      props: { articleUid: 'long-1', onLeaveArticle, session },
      target,
    });

    try {
      const moreButton = await vi.waitFor(() => {
        const button = target.querySelector<HTMLButtonElement>(
          'button[aria-label="More article actions"]',
        );
        expect(button).not.toBeNull();
        return button!;
      });
      moreButton.click();
      const deleteAction = await vi.waitFor(() => {
        const entry = document.body.querySelector<HTMLElement>(
          `[aria-label="Delete ${longTitle}"]`,
        );
        expect(entry).not.toBeNull();
        return entry!;
      });
      deleteAction.click();
      await waitForDialog(true);

      const description = document.body.querySelector<HTMLElement>(
        '[data-slot="alert-dialog-description"]',
      )?.textContent;
      expect(description).toContain('“An extraordinarily long article title that shoul…”');
      expect(description).not.toContain('stretching the confirmation modal');

      const confirm = document.body.querySelector<HTMLButtonElement>(
        '[data-slot="alert-dialog-action"]',
      )!;
      confirm.click();
      await waitForDialog(false);
      expect(deleteLibraryItem).toHaveBeenCalledWith('long-1');
      expect(onLeaveArticle).toHaveBeenCalledTimes(1);
    } finally {
      await unmount(component);
      uninstallDialogPolyfill();
    }
  });

  it('archives an opened article from the reader and returns to Library', async () => {
    const ready = item('open-1', 'Opened article', {
      contentAvailable: true,
      contentVersion: 1,
      processingStatus: 'READY',
    });
    vi.mocked(listLibraryItems)
      .mockResolvedValueOnce(page([ready]))
      .mockResolvedValue(page([]));
    vi.mocked(getLibraryItem).mockResolvedValue(ready);
    vi.mocked(updateLibraryItem).mockResolvedValue({ ...ready, status: 'ARCHIVED' });
    const onLeaveArticle = vi.fn();
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(LibraryPage, {
      props: { articleUid: 'open-1', onLeaveArticle, session },
      target,
    });

    try {
      const moreButton = await vi.waitFor(() => {
        const button = target.querySelector<HTMLButtonElement>(
          'button[aria-label="More article actions"]',
        );
        expect(button).not.toBeNull();
        return button!;
      });
      moreButton.click();
      const archiveAction = await vi.waitFor(() => {
        const entry = document.body.querySelector<HTMLElement>(
          '[aria-label="Archive Opened article"]',
        );
        expect(entry).not.toBeNull();
        return entry!;
      });
      archiveAction.click();

      await vi.waitFor(() =>
        expect(updateLibraryItem).toHaveBeenCalledWith('open-1', { status: 'ARCHIVED' }),
      );
      await vi.waitFor(() => expect(onLeaveArticle).toHaveBeenCalledTimes(1));
    } finally {
      await unmount(component);
    }
  });
});

async function chooseFilter(target: HTMLElement, label: string) {
  target
    .querySelector<HTMLButtonElement>('[aria-label="Filter Library"], [aria-label^="Filters:"]')!
    .click();
  const option = await vi.waitFor(() => {
    const button = [
      ...document.querySelectorAll<HTMLButtonElement>('[data-slot="popover-content"] button'),
    ].find((entry) => entry.textContent?.trim() === label);
    expect(button).toBeDefined();
    return button!;
  });
  option.click();
  await tick();
}

function mountPage(onImmersiveChange?: (open: boolean) => void): {
  component: ReturnType<typeof mount>;
  target: HTMLDivElement;
} {
  const target = document.createElement('div');
  document.body.append(target);
  return {
    component: mount(LibraryPage, { props: { onImmersiveChange, session }, target }),
    target,
  };
}

async function openLibraryAction(
  target: HTMLElement,
  title: string,
  actionLabel: string,
): Promise<HTMLElement> {
  const trigger = await vi.waitFor(() => {
    const button = target.querySelector<HTMLButtonElement>(`[aria-label="Actions for ${title}"]`);
    expect(button).not.toBeNull();
    return button!;
  });
  trigger.click();
  return vi.waitFor(() => {
    const action = document.body.querySelector<HTMLElement>(`[aria-label="${actionLabel}"]`);
    expect(action).not.toBeNull();
    return action!;
  });
}

function page(items: LibraryItem[]): ListLibraryItemsResponse {
  return { items, page: 1, pageSize: 30, total: items.length };
}

function item(uid: string, title: string, overrides: Partial<LibraryItem> = {}): LibraryItem {
  return {
    author: null,
    canonicalUrl: `https://example.com/${uid}`,
    captures: [],
    contentAvailable: false,
    contentVersion: 0,
    createdAt: '2026-08-24T01:00:00.000Z',
    excerpt: '',
    fetchedAt: null,
    itemKind: 'BOOKMARK',
    lastError: null,
    normalizedUrl: `https://example.com/${uid}`,
    originalUrl: `https://example.com/${uid}`,
    processingStatus: 'NOT_FETCHED',
    publishedAt: null,
    readAt: null,
    siteName: 'Example',
    starred: false,
    status: 'ACTIVE',
    tags: [],
    title,
    uid,
    updatedAt: '2026-08-24T01:00:00.000Z',
    ...overrides,
  };
}

async function flushUpdates(): Promise<void> {
  await Promise.resolve();
  await tick();
  await Promise.resolve();
}
