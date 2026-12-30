import { installDialogPolyfill, uninstallDialogPolyfill, waitForDialog } from '../../test/dialog';
import { mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createNote, deleteNote, listNotes, listTags, updateNote } from '../api/notes';
import type { ListNotesResponse, Note, SessionInfo } from '../api/types';
import ArchivePage from './ArchivePage.svelte';
import NotesPage from './NotesPage.svelte';

vi.mock('../api/notes', () => ({
  createNote: vi.fn(),
  deleteNote: vi.fn(),
  listNotes: vi.fn(),
  listTags: vi.fn(),
  updateNote: vi.fn(),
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

function note(content: string, tags: string[] = []): Note {
  return {
    content,
    createdAt: '2026-08-23T12:00:00.000Z',
    pinned: false,
    status: 'ACTIVE',
    tags,
    uid: content.toLocaleLowerCase().replaceAll(' ', '-'),
    updatedAt: '2026-08-23T12:00:00.000Z',
  };
}

function page(items: Note[]): ListNotesResponse {
  return { items, page: 1, pageSize: 30, total: items.length };
}

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('NotesPage request ordering', () => {
  it('keeps loaded memos on a pagination failure and refreshes the full loaded range after saving', async () => {
    const firstPage = Array.from({ length: 30 }, (_, index) => note(`Memo ${index}`));
    const older = note('Older memo');
    const saved = note('New memo');
    vi.mocked(listNotes)
      .mockResolvedValueOnce({ items: firstPage, page: 1, pageSize: 30, total: 31 })
      .mockRejectedValueOnce(new Error('Could not fetch page two'))
      .mockResolvedValueOnce({ items: [older], page: 2, pageSize: 30, total: 31 })
      .mockResolvedValueOnce({
        items: [saved, ...firstPage.slice(0, 29)],
        page: 1,
        pageSize: 30,
        total: 32,
      })
      .mockResolvedValueOnce({ items: [firstPage[29], older], page: 2, pageSize: 30, total: 32 });
    vi.mocked(listTags).mockResolvedValue({ items: [] });
    vi.mocked(createNote).mockResolvedValue(saved);
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(NotesPage, { props: { session }, target });
    const rows = () => target.querySelectorAll('[data-focus-uid]');
    const continuation = () => target.querySelector<HTMLButtonElement>('[data-list-continuation]');

    try {
      await vi.waitFor(() => expect(rows()).toHaveLength(30));
      continuation()?.click();
      await vi.waitFor(() => expect(target.textContent).toContain('Could not fetch page two'));
      expect(rows()).toHaveLength(30);
      continuation()?.click();
      await vi.waitFor(() => expect(rows()).toHaveLength(31));

      const composer = target.querySelector<HTMLTextAreaElement>('#note-composer-input')!;
      composer.value = saved.content;
      composer.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      const save = target.querySelector<HTMLButtonElement>('.composer-submit')!;
      await vi.waitFor(() => expect(save.disabled).toBe(false));
      save.click();
      await vi.waitFor(() => expect(listNotes).toHaveBeenCalledTimes(5));
      await vi.waitFor(() => expect(rows()).toHaveLength(32));
      expect(target.textContent).toContain(older.content);
      expect(vi.mocked(listNotes).mock.calls.map(([params]) => params?.page)).toEqual([
        1, 2, 2, 1, 2,
      ]);
    } finally {
      await unmount(component);
    }
  });

  it('filters by an inline tag and resets the filter', async () => {
    const tags = ['dev', 'llm', 'visa'];
    vi.mocked(listNotes).mockResolvedValue(page([]));
    vi.mocked(listTags).mockResolvedValue({ items: tags });
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(NotesPage, { props: { session }, target });

    try {
      const buttons = () => [...target.querySelectorAll<HTMLButtonElement>('.tag-filter button')];
      await vi.waitFor(() =>
        expect(buttons().map((button) => button.textContent?.trim())).toEqual([
          'All',
          '#dev',
          '#llm',
          '#visa',
        ]),
      );
      buttons()[3].click();
      await vi.waitFor(() =>
        expect(listNotes).toHaveBeenLastCalledWith(
          expect.objectContaining({ tag: 'visa', page: 1 }),
          expect.any(AbortSignal),
        ),
      );
      expect(buttons()[3].dataset.state).toBe('on');
      buttons()[0].click();
      await vi.waitFor(() =>
        expect(listNotes).toHaveBeenLastCalledWith(
          expect.objectContaining({ tag: '' }),
          expect.any(AbortSignal),
        ),
      );
      expect(buttons()[0].dataset.state).toBe('on');
    } finally {
      await unmount(component);
    }
  });

  it('keeps a mobile tag selection visible when returning to the collapsed desktop filter', async () => {
    const media = Object.assign(new EventTarget(), { matches: true });
    vi.stubGlobal('matchMedia', () => media);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    const tags = ['ai', 'dev', 'llm', 'visa', 'linux', 'ios', 'rust', 'work'];
    vi.mocked(listTags).mockResolvedValue({ items: tags });
    vi.mocked(listNotes).mockResolvedValue(page([]));
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(NotesPage, { props: { session }, target });

    try {
      const buttons = () => target.querySelectorAll<HTMLButtonElement>('.tag-filter button');
      await vi.waitFor(() => expect(buttons()).toHaveLength(tags.length + 1));
      expect(target.querySelector('.tag-expand-toggle')).toBeNull();
      buttons()[tags.length].click();
      await tick();
      media.dispatchEvent(Object.assign(new Event('change'), { matches: false }));
      await tick();
      expect(target.querySelector('.tag-expand-toggle')?.textContent).toContain('+1');
      expect(target.querySelector('.tag-filter [data-state="on"]')?.textContent).toContain('#work');
    } finally {
      await unmount(component);
    }
  });

  it('does not let an older tag response replace post-mutation tags', async () => {
    let resolveStaleTags: ((response: { items: string[] }) => void) | undefined;
    const staleTags = new Promise<{ items: string[] }>((resolve) => {
      resolveStaleTags = resolve;
    });
    vi.mocked(listNotes).mockResolvedValue(page([]));
    vi.mocked(listTags)
      .mockReturnValueOnce(staleTags)
      .mockResolvedValueOnce({ items: ['new'] });
    vi.mocked(createNote).mockResolvedValue(note('Created #new', ['new']));
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(NotesPage, { props: { session }, target });

    try {
      await vi.waitFor(() => expect(listTags).toHaveBeenCalledOnce());
      const textarea = target.querySelector<HTMLTextAreaElement>('#note-composer-input')!;
      textarea.value = 'Created #new';
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      const submit = target.querySelector<HTMLButtonElement>('.composer-submit')!;
      await vi.waitFor(() => expect(submit.disabled).toBe(false));
      submit.click();

      await vi.waitFor(() => expect(listTags).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => expect(target.textContent).toContain('#new'));
      resolveStaleTags?.({ items: ['old'] });
      await Promise.resolve();
      expect(target.textContent).not.toContain('#old');
    } finally {
      await unmount(component);
    }
  });

  it('keeps delete failures inside the confirmation dialog and clears them when reopened', async () => {
    installDialogPolyfill();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.mocked(listNotes).mockResolvedValue(page([note('Keep me')]));
    vi.mocked(listTags).mockResolvedValue({ items: [] });
    vi.mocked(deleteNote).mockRejectedValue(new Error('Delete failed.'));
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(NotesPage, { props: { session }, target });

    try {
      (await openNoteAction(target, 'keep-me', 'Delete memo')).click();
      await waitForDialog(true);
      document.body.querySelector<HTMLButtonElement>('[data-slot="alert-dialog-action"]')?.click();

      await vi.waitFor(() =>
        expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
          'Delete failed.',
        ),
      );
      expect(document.body.querySelector('[role="alert"]')?.getAttribute('aria-live')).toBe(
        'assertive',
      );

      document.body.querySelector<HTMLButtonElement>('[data-slot="alert-dialog-cancel"]')?.click();
      await waitForDialog(false);
      (await openNoteAction(target, 'keep-me', 'Delete memo')).click();
      await waitForDialog(true);
      expect(document.body.querySelector('[role="alert"]')).toBeNull();
    } finally {
      await unmount(component);
      uninstallDialogPolyfill();
    }
  });

  it('focuses the adjacent note when an edit no longer matches the active tag', async () => {
    const first = note('First work', ['work']);
    const second = note('Second work', ['work']);
    vi.mocked(listNotes)
      .mockResolvedValueOnce(page([first, second]))
      .mockResolvedValueOnce(page([first, second]))
      .mockResolvedValue(page([second]));
    vi.mocked(listTags).mockResolvedValue({ items: ['work'] });
    vi.mocked(updateNote).mockResolvedValue({
      ...first,
      content: 'No longer tagged',
      tags: [],
    });
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(NotesPage, { props: { session }, target });

    try {
      const tagFilter = await vi.waitFor(() => {
        const button = target.querySelector<HTMLButtonElement>('.tag-filter button:last-child');
        expect(button?.textContent).toContain('#work');
        return button!;
      });
      tagFilter.click();
      await vi.waitFor(() => expect(tagFilter.dataset.state).toBe('on'));
      await vi.waitFor(() => expect(listNotes).toHaveBeenCalledTimes(2));
      (await openNoteAction(target, 'first-work', 'Edit memo')).click();
      const editor = await vi.waitFor(() => {
        const textarea = target.querySelector<HTMLTextAreaElement>('#edit-note-first-work');
        expect(textarea).not.toBeNull();
        return textarea!;
      });
      editor.value = 'No longer tagged';
      editor.dispatchEvent(new Event('input', { bubbles: true }));
      target
        .querySelector<HTMLButtonElement>(
          '[data-focus-uid="first-work"] .note-edit-form button:last-child',
        )
        ?.click();

      await vi.waitFor(() =>
        expect(
          document.activeElement?.closest('[data-focus-uid]')?.getAttribute('data-focus-uid'),
        ).toBe('second-work'),
      );
      expect(target.querySelector('[data-focus-uid="first-work"]')).toBeNull();
    } finally {
      await unmount(component);
    }
  });

  it('moves focus to the adjacent note and announces a successful archive', async () => {
    const first = note('First note');
    const second = note('Second note');
    vi.mocked(listNotes)
      .mockResolvedValueOnce(page([first, second]))
      .mockResolvedValue(page([second]));
    vi.mocked(listTags).mockResolvedValue({ items: [] });
    vi.mocked(updateNote).mockResolvedValue({ ...first, status: 'ARCHIVED' });
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(NotesPage, { props: { session }, target });

    try {
      const archive = await openNoteAction(target, 'first-note', 'Archive memo');
      archive.focus();
      archive.click();

      await vi.waitFor(() =>
        expect(
          document.activeElement?.closest('[data-focus-uid]')?.getAttribute('data-focus-uid'),
        ).toBe('second-note'),
      );
      await vi.waitFor(() =>
        expect(target.querySelector('[data-action-status]')?.textContent).toContain(
          'Memo archived.',
        ),
      );
    } finally {
      await unmount(component);
    }
  });
});

it('keeps the archive search active when a restore fails', async () => {
  const archived = { ...note('Archived memo'), status: 'ARCHIVED' as const };
  vi.mocked(listNotes).mockResolvedValue(page([archived]));
  vi.mocked(updateNote).mockRejectedValueOnce(new Error('Restore failed'));
  const target = document.createElement('div');
  document.body.append(target);
  const component = mount(ArchivePage, {
    props: { session, listView: { query: 'memo', tag: '', pages: 1, scrollTop: 0 } },
    target,
  });
  try {
    const restore = await openNoteAction(target, archived.uid, 'Restore memo');
    restore.click();
    await vi.waitFor(() => expect(target.textContent).toContain('Restore failed'));
    expect(updateNote).toHaveBeenCalledWith(archived.uid, { status: 'ACTIVE' });
    expect(vi.mocked(listNotes).mock.calls.at(-1)?.[0]).toMatchObject({
      q: 'memo',
      status: 'ARCHIVED',
    });
    expect(target.textContent).toContain(archived.content);
  } finally {
    await unmount(component);
  }
});

async function openNoteAction(
  target: HTMLElement,
  uid: string,
  actionLabel: string,
): Promise<HTMLElement> {
  const trigger = await vi.waitFor(() => {
    const button = target.querySelector<HTMLButtonElement>(
      `[data-focus-uid="${uid}"] [aria-label="More memo actions"]`,
    );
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
