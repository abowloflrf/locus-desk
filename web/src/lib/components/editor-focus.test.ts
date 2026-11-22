import { EditorView } from 'codemirror';
import { mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Note, Task } from '../api/types';
import NoteItem from './NoteItem.svelte';
import TaskRow from './TaskRow.svelte';

const note: Note = {
  content: 'A note to edit',
  createdAt: '2026-08-23T12:00:00.000Z',
  pinned: false,
  status: 'ACTIVE',
  tags: [],
  uid: 'note-1',
  updatedAt: '2026-08-23T12:00:00.000Z',
};

const task: Task = {
  completedAt: null,
  createdAt: '2026-08-23T12:00:00.000Z',
  description: '',
  dueDate: null,
  dueTime: null,
  priority: 0,
  sortKey: 0,
  status: 'TODO',
  title: 'A task to edit',
  uid: 'task-1',
  updatedAt: '2026-08-23T12:00:00.000Z',
};

afterEach(() => {
  document.body.replaceChildren();
});

describe('inline editor focus', () => {
  it('associates a failed save with the memo editor and preserves focus when retrying', async () => {
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(new Error('Unable to save offline.'))
      .mockResolvedValueOnce(undefined);
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(NoteItem, {
      target,
      props: { busy: false, note, onDelete: vi.fn(), onSave, timeZone: 'UTC' },
    });
    try {
      (await openAction(target, 'More memo actions', 'Edit memo')).click();
      const editor = await vi.waitFor(() => {
        const node = target.querySelector<HTMLElement>('.cm-content');
        expect(node).not.toBeNull();
        return node!;
      });
      const save = () =>
        editor.dispatchEvent(
          new KeyboardEvent('keydown', {
            bubbles: true,
            cancelable: true,
            key: 'Enter',
            ctrlKey: true,
          }),
        );
      save();
      await vi.waitFor(() => expect(editor.getAttribute('aria-invalid')).toBe('true'));
      const error = document.getElementById(editor.getAttribute('aria-describedby')!);
      expect(error?.getAttribute('role')).toBe('alert');
      expect(error?.textContent).toContain('Unable to save offline.');
      expect(editor.textContent).toContain(note.content);
      expect(document.activeElement).toBe(editor);
      save();
      await vi.waitFor(() => expect(target.querySelector('.cm-content')).toBeNull());
      expect(onSave).toHaveBeenCalledTimes(2);
      expect(document.activeElement?.getAttribute('aria-label')).toBe('More memo actions');
    } finally {
      await unmount(component);
    }
  });

  it('passes the original Markdown string when saving a note', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(NoteItem, {
      props: {
        busy: false,
        note,
        onDelete: vi.fn(),
        onSave,
        timeZone: 'Asia/Singapore',
      },
      target,
    });

    try {
      (await openAction(target, 'More memo actions', 'Edit memo')).click();
      const view = await vi.waitFor(() => {
        const editor = target.querySelector<HTMLElement>('.cm-editor');
        expect(editor).not.toBeNull();
        const nextView = EditorView.findFromDOM(editor!);
        expect(nextView).not.toBeNull();
        return nextView!;
      });
      const markdown = '    indented code\nline with spaces  \n';
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: markdown } });
      await tick();
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
          key: 'Enter',
        }),
      );

      await vi.waitFor(() => expect(onSave).toHaveBeenCalledOnce());
      expect(onSave).toHaveBeenCalledWith(note, markdown);
    } finally {
      await unmount(component);
    }
  });

  it('auto-saves a task when focus leaves the title editor', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const target = document.createElement('div');
    const outside = document.createElement('button');
    document.body.append(target, outside);
    const component = mount(TaskRow, {
      props: {
        busy: false,
        onDelete: vi.fn(),
        onSave,
        onToggle: vi.fn().mockResolvedValue(undefined),
        task: { ...task, description: 'Existing details' },
        today: '2026-08-23',
      },
      target,
    });

    try {
      target.querySelector<HTMLButtonElement>('[aria-label="Edit A task to edit"]')?.click();
      const title = await vi.waitFor(() => {
        const input = target.querySelector<HTMLInputElement>('#task-title-task-1');
        expect(input).not.toBeNull();
        return input!;
      });
      title.value = 'Updated task';
      title.dispatchEvent(new Event('input', { bubbles: true }));
      outside.focus();

      await vi.waitFor(() => expect(onSave).toHaveBeenCalledOnce());
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ uid: 'task-1' }), {
        title: 'Updated task',
      });
      expect(document.activeElement).toBe(outside);
    } finally {
      await unmount(component);
    }
  });
});

async function openAction(
  target: HTMLElement,
  triggerLabel: string,
  actionLabel: string,
): Promise<HTMLElement> {
  const trigger = target.querySelector<HTMLButtonElement>(`[aria-label="${triggerLabel}"]`)!;
  trigger.click();
  return vi.waitFor(() => {
    const action = document.body.querySelector<HTMLElement>(`[aria-label="${actionLabel}"]`);
    expect(action).not.toBeNull();
    return action!;
  });
}
