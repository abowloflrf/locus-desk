import { mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LibraryItem } from '../api/types';
import LibraryCaptureForm from './LibraryCaptureForm.svelte';

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('LibraryCaptureForm', () => {
  it('submits one URL once, then closes the modal and restores trigger focus', async () => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    let resolveCreate: ((item: LibraryItem) => void) | undefined;
    const onCreate = vi.fn(
      () =>
        new Promise<LibraryItem>((resolve) => {
          resolveCreate = resolve;
        }),
    );
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(LibraryCaptureForm, { props: { onCreate }, target });

    try {
      await tick();
      const trigger = target.querySelector<HTMLButtonElement>('[aria-label="Add a link"]')!;
      trigger.click();
      const url = await vi.waitFor(() => {
        const input = document.body.querySelector<HTMLInputElement>('#library-url');
        expect(input).not.toBeNull();
        return input!;
      });
      const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
      expect(dialog.getAttribute('aria-modal')).toBe('true');
      expect(document.body.querySelector('[data-slot="dialog-overlay"]')).not.toBeNull();
      await vi.waitFor(() => expect(document.activeElement).toBe(url));
      url.value = 'https://example.com/design';
      url.dispatchEvent(new Event('input', { bubbles: true }));

      const submit = [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(
        (button) => button.textContent?.trim() === 'Save',
      )!;
      await vi.waitFor(() => expect(submit.disabled).toBe(false));
      submit.click();
      submit.click();
      await vi.waitFor(() => expect(onCreate).toHaveBeenCalledOnce());
      expect(onCreate).toHaveBeenCalledWith({ url: 'https://example.com/design' });
      expect(submit.disabled).toBe(true);
      expect(submit.textContent?.trim()).toBe('Saving…');
      dialog.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      await tick();
      expect(document.body.querySelector('[role="dialog"]')).toBe(dialog);

      resolveCreate?.(libraryItem());
      await vi.waitFor(() => expect(document.body.querySelector('#library-url')).toBeNull());
      expect(document.activeElement).toBe(trigger);
    } finally {
      await unmount(component);
    }
  });

  it('dismisses with Escape, restores focus, and retains the unsaved URL', async () => {
    const onCreate = vi.fn();
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(LibraryCaptureForm, { props: { onCreate }, target });
    try {
      await tick();
      const trigger = target.querySelector<HTMLButtonElement>('[aria-label="Add a link"]')!;
      trigger.click();
      const url = await vi.waitFor(() => {
        const input = document.body.querySelector<HTMLInputElement>('#library-url');
        expect(input).not.toBeNull();
        return input!;
      });
      await vi.waitFor(() => expect(document.activeElement).toBe(url));
      url.value = 'https://example.com/draft';
      url.dispatchEvent(new Event('input', { bubbles: true }));
      url.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      await vi.waitFor(() => expect(document.body.querySelector('[role="dialog"]')).toBeNull());
      await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
      expect(onCreate).not.toHaveBeenCalled();
      trigger.click();
      await vi.waitFor(() =>
        expect(document.body.querySelector<HTMLInputElement>('#library-url')?.value).toBe(
          'https://example.com/draft',
        ),
      );
      document.body.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]')!.click();
      await vi.waitFor(() => expect(document.body.querySelector('[role="dialog"]')).toBeNull());
      await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
    } finally {
      await unmount(component);
    }
  });

  it('normalizes bare domains, supports tags, and resets draft after saving', async () => {
    const onCreate = vi.fn().mockResolvedValue(libraryItem());
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(LibraryCaptureForm, {
      props: { availableTags: ['rust', 'systems'], onCreate },
      target,
    });

    try {
      await tick();
      target.querySelector<HTMLButtonElement>('[aria-label="Add a link"]')!.click();
      const url = await vi.waitFor(() => {
        const input = document.body.querySelector<HTMLInputElement>('#library-url');
        expect(input).not.toBeNull();
        return input!;
      });

      url.value = 'example.com/mobile-guide';
      url.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      expect(document.body.textContent).toContain('example.com');
      expect(document.body.textContent).toContain('https://');

      const toggle = document.body.querySelector<HTMLButtonElement>(
        '[aria-controls="library-capture-tags-panel"]',
      )!;
      toggle.click();
      await tick();

      const rustSuggestion = [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(
        (button) => button.textContent?.trim() === '#rust',
      )!;
      rustSuggestion.click();
      await tick();

      const tagInput = document.body.querySelector<HTMLInputElement>('#library-capture-tag-input')!;
      tagInput.value = 'design';
      tagInput.dispatchEvent(new Event('input', { bubbles: true }));

      const save = [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(
        (button) => button.textContent?.trim() === 'Save',
      )!;
      save.click();

      await vi.waitFor(() => expect(onCreate).toHaveBeenCalledOnce());
      expect(onCreate).toHaveBeenCalledWith({
        tags: ['rust', 'design'],
        url: 'https://example.com/mobile-guide',
      });
      await vi.waitFor(() => expect(document.body.querySelector('[role="dialog"]')).toBeNull());
    } finally {
      await unmount(component);
    }
  });

  it('pastes from clipboard, clears input, and rejects invalid URLs', async () => {
    const readText = vi.fn().mockResolvedValue('https://example.com/from-clipboard');
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } });

    const onCreate = vi.fn();
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(LibraryCaptureForm, { props: { onCreate }, target });

    try {
      await tick();
      target.querySelector<HTMLButtonElement>('[aria-label="Add a link"]')!.click();
      const url = await vi.waitFor(() => {
        const input = document.body.querySelector<HTMLInputElement>('#library-url');
        expect(input).not.toBeNull();
        return input!;
      });

      document.body
        .querySelector<HTMLButtonElement>('[aria-label="Paste link from clipboard"]')!
        .click();
      await vi.waitFor(() => expect(url.value).toBe('https://example.com/from-clipboard'));

      document.body.querySelector<HTMLButtonElement>('[aria-label="Clear URL"]')!.click();
      await tick();
      expect(url.value).toBe('');

      url.value = 'ftp://example.com/file';
      url.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      const save = [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(
        (button) => button.textContent?.trim() === 'Save',
      )!;
      save.click();
      await tick();
      expect(onCreate).not.toHaveBeenCalled();
      expect(document.body.querySelector('#library-url-error')?.textContent).toContain(
        'Enter a complete http or https URL.',
      );
    } finally {
      await unmount(component);
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });
});

function libraryItem(): LibraryItem {
  return {
    author: null,
    canonicalUrl: 'https://example.com/design',
    captures: [],
    contentAvailable: false,
    contentVersion: 0,
    createdAt: '2026-08-24T01:00:00.000Z',
    excerpt: '',
    fetchedAt: null,
    itemKind: 'BOOKMARK',
    lastError: null,
    normalizedUrl: 'https://example.com/design',
    originalUrl: 'https://example.com/design',
    processingStatus: 'NOT_FETCHED',
    publishedAt: null,
    readAt: null,
    siteName: 'Example',
    starred: false,
    status: 'ACTIVE',
    tags: ['Architecture', 'rust'],
    title: 'A calm system design',
    uid: 'library-1',
    updatedAt: '2026-08-24T01:00:00.000Z',
  };
}
