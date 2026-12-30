import { mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LibraryItem } from '../api/types';
import LibraryInlineCapture from './LibraryInlineCapture.svelte';

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('LibraryInlineCapture', () => {
  it('submits a URL with toggled and typed tags once while busy, then resets', async () => {
    let resolveCreate: ((item: LibraryItem) => void) | undefined;
    const onCreate = vi.fn(
      () =>
        new Promise<LibraryItem>((resolve) => {
          resolveCreate = resolve;
        }),
    );
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(LibraryInlineCapture, {
      props: {
        availableTags: ['rust', 'systems'],
        hasItems: true,
        onCreate,
        starredCount: 1,
        unreadCount: 4,
      },
      target,
    });

    try {
      await tick();
      const url = target.querySelector<HTMLInputElement>('#library-inline-url')!;
      const toggle = target.querySelector<HTMLButtonElement>(
        '[aria-controls="library-inline-tags-panel"]',
      )!;
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(target.querySelector('#library-inline-tags-panel')).toBeNull();

      toggle.click();
      await tick();
      expect(toggle.getAttribute('aria-expanded')).toBe('true');

      const tagInput = target.querySelector<HTMLInputElement>('#library-inline-tag-input')!;
      await vi.waitFor(() => expect(document.activeElement).toBe(tagInput));

      const rustSuggestion = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
        (button) => button.textContent?.trim() === '#rust',
      )!;
      rustSuggestion.click();
      await tick();
      expect(rustSuggestion.getAttribute('aria-pressed')).toBe('true');

      tagInput.value = '#AI-Infra';
      tagInput.dispatchEvent(new Event('input', { bubbles: true }));
      tagInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await tick();
      expect(tagInput.value).toBe('');
      expect(target.textContent).toContain('#ai-infra');

      // Leave an uncommitted valid tag draft to verify submit includes it.
      tagInput.value = 'reading';
      tagInput.dispatchEvent(new Event('input', { bubbles: true }));

      url.value = 'https://example.com/deep-dive';
      url.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();

      const submit = target.querySelector<HTMLButtonElement>('button[type="submit"]')!;
      submit.click();
      submit.click();

      await vi.waitFor(() => expect(onCreate).toHaveBeenCalledOnce());
      expect(onCreate).toHaveBeenCalledWith({
        tags: ['rust', 'ai-infra', 'reading'],
        url: 'https://example.com/deep-dive',
      });
      expect(submit.disabled).toBe(true);
      expect(submit.textContent?.trim()).toBe('Saving…');

      resolveCreate?.(libraryItem());
      await vi.waitFor(() => expect(url.value).toBe(''));
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(target.querySelector('#library-inline-tags-panel')).toBeNull();
    } finally {
      await unmount(component);
    }
  });

  it('validates URLs after interaction, clears on fix, and preserves draft on error', async () => {
    const onCreate = vi.fn().mockRejectedValue(new Error('Network offline'));
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(LibraryInlineCapture, { props: { onCreate }, target });

    try {
      await tick();
      const url = target.querySelector<HTMLInputElement>('#library-inline-url')!;
      expect(url.getAttribute('aria-invalid')).toBe('false');

      url.value = 'not-a-url';
      url.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      // Do not show validation error while actively typing before blur/submit.
      expect(target.querySelector('#library-inline-url-error')).toBeNull();

      url.dispatchEvent(new FocusEvent('blur'));
      await tick();
      expect(url.getAttribute('aria-invalid')).toBe('true');
      expect(target.querySelector('#library-inline-url-error')?.textContent).toContain(
        'Enter a complete http or https URL.',
      );

      url.value = 'https://example.com/ok';
      url.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      expect(url.getAttribute('aria-invalid')).toBe('false');
      expect(target.querySelector('#library-inline-url-error')).toBeNull();

      target.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
      await vi.waitFor(() =>
        expect(target.querySelector('#library-inline-url-error')?.textContent).toContain(
          'Network offline',
        ),
      );
      expect(url.value).toBe('https://example.com/ok');
    } finally {
      await unmount(component);
    }
  });

  it('blocks submit when an invalid tag draft is present and focuses the tag field', async () => {
    const onCreate = vi.fn();
    const target = document.createElement('div');
    document.body.append(target);
    const component = mount(LibraryInlineCapture, { props: { onCreate }, target });

    try {
      await tick();
      const url = target.querySelector<HTMLInputElement>('#library-inline-url')!;
      url.value = 'https://example.com/post';
      url.dispatchEvent(new Event('input', { bubbles: true }));

      target
        .querySelector<HTMLButtonElement>('[aria-controls="library-inline-tags-panel"]')!
        .click();
      await tick();

      const tagInput = target.querySelector<HTMLInputElement>('#library-inline-tag-input')!;
      tagInput.value = 'bad tag!';
      tagInput.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();

      target.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
      await tick();
      expect(onCreate).not.toHaveBeenCalled();
      expect(tagInput.getAttribute('aria-invalid')).toBe('true');
      expect(target.querySelector('#library-inline-tag-error')).not.toBeNull();
      expect(document.activeElement).toBe(tagInput);
    } finally {
      await unmount(component);
    }
  });

  it('pastes an HTTP URL via the clipboard button or global paste without hijacking inputs', async () => {
    const readText = vi.fn().mockResolvedValue('https://example.com/from-clipboard');
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } });

    const target = document.createElement('div');
    const externalInput = document.createElement('input');
    document.body.append(externalInput, target);
    const component = mount(LibraryInlineCapture, {
      props: { onCreate: vi.fn().mockResolvedValue(libraryItem()) },
      target,
    });

    try {
      await tick();
      const url = target.querySelector<HTMLInputElement>('#library-inline-url')!;

      // Pasting inside another input should not populate the inline capture field.
      const inputPaste = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(inputPaste, 'clipboardData', {
        value: { getData: () => 'https://example.com/ignored' },
      });
      externalInput.dispatchEvent(inputPaste);
      await tick();
      expect(url.value).toBe('');

      // Global paste of a valid URL outside inputs populates and focuses the URL input.
      const windowPaste = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(windowPaste, 'clipboardData', {
        value: { getData: () => 'https://example.com/window-paste' },
      });
      window.dispatchEvent(windowPaste);
      await tick();
      expect(url.value).toBe('https://example.com/window-paste');
      expect(document.activeElement).toBe(url);

      // Clear URL and test the clipboard paste button.
      url.value = '';
      url.dispatchEvent(new Event('input', { bubbles: true }));
      await tick();
      const pasteButton = target.querySelector<HTMLButtonElement>(
        '[aria-label="Paste link from clipboard"]',
      )!;
      pasteButton.click();
      await vi.waitFor(() => expect(url.value).toBe('https://example.com/from-clipboard'));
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
    canonicalUrl: 'https://example.com/deep-dive',
    captures: [],
    contentAvailable: false,
    contentVersion: 0,
    createdAt: '2026-08-24T01:00:00.000Z',
    excerpt: '',
    fetchedAt: null,
    itemKind: 'BOOKMARK',
    lastError: null,
    normalizedUrl: 'https://example.com/deep-dive',
    originalUrl: 'https://example.com/deep-dive',
    processingStatus: 'PENDING',
    publishedAt: null,
    readAt: null,
    siteName: 'Example',
    starred: false,
    status: 'ACTIVE',
    tags: ['rust', 'ai-infra', 'reading'],
    title: 'Deep dive',
    uid: 'library-1',
    updatedAt: '2026-08-24T01:00:00.000Z',
  };
}
