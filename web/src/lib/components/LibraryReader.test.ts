import { deferred } from '../../test/deferred';
import { mount, tick, unmount } from 'svelte';
import { fromStore, writable } from 'svelte/store';
import { highlightLibraryHtml } from '../library-content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiClientError } from '../api/client';
import { getLibraryContent } from '../api/library';
import { getTranslations, translateSegment } from '../api/translations';
import type { LibraryItem } from '../api/types';
import { READER_PREFERENCES_STORAGE_KEY } from '../reader-preferences';
import LibraryReader from './LibraryReader.svelte';

vi.mock('../api/summaries', () => ({ getArticleSummary: vi.fn().mockResolvedValue(null) }));

vi.mock('../api/library', () => ({
  getLibraryContent: vi.fn(),
}));

vi.mock('../api/translations', () => ({
  getTranslations: vi.fn(),
  translateSegment: vi.fn(),
}));

vi.mock('../library-content', async (original) => {
  const module = await original<typeof import('../library-content')>();
  return { ...module, highlightLibraryHtml: vi.fn(module.highlightLibraryHtml) };
});

beforeEach(() => {
  vi.mocked(highlightLibraryHtml).mockReset();
  vi.mocked(highlightLibraryHtml).mockImplementation(async (source) => source);
  window.localStorage.clear();
  vi.mocked(getLibraryContent).mockResolvedValue({
    contentVersion: 3,
    fetchedAt: '2026-08-24T03:00:00.000Z',
    plainText: 'A safe article.',
    safeHtml:
      '<p>A <strong>safe</strong> article. <a href="/next">Next</a></p><img src="/media/hero.jpg" alt="Article illustration"><script>alert(1)</script>',
  });
  vi.mocked(getTranslations).mockResolvedValue({
    contentVersion: 3,
    revision: 'rev-1',
    language: 'en',
    maxConcurrency: 2,
    segments: [],
  });
  vi.mocked(translateSegment).mockImplementation(async (_uid, input) => ({
    segmentId: input.segmentId,
    contentVersion: input.contentVersion,
    revision: input.revision,
    language: input.language,
    cacheKey: `cache-${input.segmentId}`,
    translation: `Translated ${input.segmentId}`,
    cached: false,
  }));
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  document.body.replaceChildren();
});

describe('LibraryReader', () => {
  it('renders the AI summary inline in the reading column instead of a side inspector', async () => {
    vi.mocked(getLibraryContent).mockResolvedValue({
      contentVersion: 3,
      fetchedAt: '2026-08-24T03:00:00.000Z',
      plainText: 'Two sections',
      safeHtml: '<h2>First section</h2><p>One</p><h2>Last section</h2><p>Two</p>',
    });
    const { component, target } = mountReader();
    try {
      await vi.waitFor(() =>
        expect(target.querySelector('.reader-column .ai-summary')).not.toBeNull(),
      );
      expect(target.querySelector('.reader-inspector, .inspector-drawer')).toBeNull();
      expect(target.querySelector('button[aria-label="Article inspector"]')).toBeNull();
      expect(target.querySelectorAll('.toc-markers > span')).toHaveLength(2);
    } finally {
      await unmount(component);
    }
  });

  it('tracks the visible heading and navigates the reader from its outline', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)',
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    vi.mocked(getLibraryContent).mockResolvedValue({
      contentVersion: 3,
      fetchedAt: '2026-08-24T03:00:00.000Z',
      plainText: 'Article sections',
      safeHtml:
        '<h2>First section</h2><p>Introduction</p><h3>Details</h3><p>Details text</p><h2>Last section</h2>',
    });
    const onBack = vi.fn();
    const { component, target } = mountReader({ onBack });
    const scrollTo = vi.fn();
    target.scrollTo = scrollTo;
    Object.defineProperties(target, {
      clientHeight: { configurable: true, value: 800 },
      scrollHeight: { configurable: true, value: 2400 },
    });
    try {
      await vi.waitFor(() =>
        expect(target.querySelectorAll('.toc-markers > span')).toHaveLength(3),
      );
      expect(document.querySelector('.toc-list')).toBeNull();
      const headings = [
        ...target.querySelectorAll<HTMLElement>('.reader-content h2, .reader-content h3'),
      ];
      headings.forEach((heading, index) => {
        vi.spyOn(heading, 'getBoundingClientRect').mockImplementation(
          () =>
            ({
              top: 200 + index * 700 - target.scrollTop,
            }) as DOMRect,
        );
      });
      target.scrollTop = 800;
      target.dispatchEvent(new Event('scroll'));
      await vi.waitFor(() =>
        expect(target.querySelector('.toc-markers .current')?.getAttribute('data-heading-id')).toBe(
          headings[1]!.id,
        ),
      );

      const trigger = target.querySelector<HTMLButtonElement>(
        'button[aria-label="Table of contents"]',
      )!;
      const previousFocus = document.activeElement;
      const pointer = (type: string, pointerType = 'mouse') =>
        Object.assign(new Event(type, { bubbles: true }), {
          pointerType,
          clientX: 0,
          clientY: 0,
        });
      trigger.dispatchEvent(pointer('pointerenter', 'touch'));
      await tick();
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      trigger.dispatchEvent(pointer('pointerenter'));
      await vi.waitFor(() =>
        expect(document.querySelector('[data-slot="popover-content"] .toc-list a')).not.toBeNull(),
      );
      expect(document.activeElement).toBe(previousFocus);
      const ruler = [...target.querySelectorAll<HTMLElement>('.toc-markers > span')];
      ruler.forEach((marker, index) => {
        vi.spyOn(marker, 'getBoundingClientRect').mockReturnValue({
          top: 100 + index * 8,
          height: 2,
        } as DOMRect);
      });
      const hoverPanel = document.querySelector<HTMLElement>('[data-slot="popover-content"]')!;
      vi.spyOn(hoverPanel, 'getBoundingClientRect').mockReturnValue({
        top: 100,
        bottom: 300,
        height: 200,
      } as DOMRect);
      const lastLink = hoverPanel.querySelectorAll<HTMLAnchorElement>('a')[2]!;
      vi.spyOn(lastLink, 'getBoundingClientRect').mockReturnValue({
        top: 400,
        bottom: 440,
        height: 40,
      } as DOMRect);
      trigger.dispatchEvent(Object.assign(pointer('pointermove'), { clientY: 117 }));
      await vi.waitFor(() => expect(lastLink.hasAttribute('data-preview-current')).toBe(true));
      expect(hoverPanel.scrollTop).toBeGreaterThan(0);
      expect(hoverPanel.querySelector('a[aria-current="location"]')?.textContent).toBe('Details');
      expect(scrollTo).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(previousFocus);
      trigger.dispatchEvent(Object.assign(pointer('pointerdown'), { clientY: 117 }));
      trigger.dispatchEvent(
        new MouseEvent('click', { detail: 1, clientY: 117, bubbles: true, cancelable: true }),
      );
      await vi.waitFor(() => expect(document.activeElement).toBe(headings[2]));
      expect(scrollTo).toHaveBeenLastCalledWith({ top: 1520, behavior: 'instant' });
      await vi.waitFor(() =>
        expect(document.querySelector('[data-slot="popover-content"] .toc-list')).toBeNull(),
      );
      trigger.click();
      await vi.waitFor(() =>
        expect(document.querySelector('[data-slot="popover-content"] a')).not.toBeNull(),
      );
      const panel = document.querySelector<HTMLElement>('[data-slot="popover-content"]')!;
      panel.querySelectorAll<HTMLAnchorElement>('a')[2]!.click();
      await vi.waitFor(() => expect(document.activeElement).toBe(headings[2]));
      expect(scrollTo).toHaveBeenLastCalledWith({ top: 1520, behavior: 'instant' });
      expect(window.location.hash).toBe('');

      await vi.waitFor(() =>
        expect(document.querySelector('[data-slot="popover-content"]')).toBeNull(),
      );
      trigger.focus();
      trigger.click();
      await vi.waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('true'));
      await vi.waitFor(() =>
        expect(document.activeElement?.closest('[data-slot="popover-content"]')).not.toBeNull(),
      );
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      await vi.waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('false'));
      expect(onBack).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(document.activeElement).toBe(trigger));

      trigger.click();
      await vi.waitFor(() =>
        expect(
          document.querySelector('[data-slot="popover-content"] button[aria-label="Back to top"]'),
        ).not.toBeNull(),
      );
      document
        .querySelector<HTMLButtonElement>(
          '[data-slot="popover-content"] button[aria-label="Back to top"]',
        )!
        .click();
      expect(scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: 'instant' });
      await vi.waitFor(() => expect(document.activeElement?.id).toBe('library-reader-title'));
    } finally {
      await unmount(component);
    }
  });

  it('keeps the current article when an older highlight finishes later', async () => {
    const oldHighlight = deferred<string>();
    vi.mocked(highlightLibraryHtml).mockImplementation((source) =>
      source.includes('Old code') ? oldHighlight.promise : Promise.resolve(source),
    );
    vi.mocked(getLibraryContent)
      .mockResolvedValueOnce({
        contentVersion: 3,
        fetchedAt: '2026-08-24T03:00:00.000Z',
        plainText: 'Old code',
        safeHtml: '<pre data-language="js">Old code</pre>',
      })
      .mockResolvedValueOnce({
        contentVersion: 4,
        fetchedAt: '2026-08-24T03:00:00.000Z',
        plainText: 'New code',
        safeHtml: '<pre data-language="js">New code</pre>',
      });
    const item = writable(libraryItem());
    const reactive = fromStore(item);
    const component = mount(LibraryReader, {
      target: document.body,
      props: {
        get item() {
          return reactive.current;
        },
        onBack: vi.fn(),
        onToggleRead: vi.fn(),
        timeZone: 'UTC',
      },
    });
    try {
      await vi.waitFor(() =>
        expect(document.querySelector('.reader-content')?.textContent).toBe('Old code'),
      );
      item.set(libraryItem({ uid: 'library-2', contentVersion: 4 }));
      await vi.waitFor(() =>
        expect(document.querySelector('.reader-content')?.textContent).toBe('New code'),
      );
      oldHighlight.resolve('<pre>Stale highlight</pre>');
      await tick();
      expect(document.querySelector('.reader-content')?.textContent).toBe('New code');
    } finally {
      await unmount(component);
    }
  });

  it('keeps sanitized content readable when highlighting fails', async () => {
    vi.mocked(highlightLibraryHtml).mockRejectedValue(new Error('Highlight failed'));
    const { component, target } = mountReader();
    try {
      await vi.waitFor(() =>
        expect(target.querySelector('.reader-content')?.textContent).toContain('A safe article.'),
      );
      expect(target.querySelector('.reader-content script')).toBeNull();
    } finally {
      await unmount(component);
    }
  });

  it('focuses the article and sanitizes server content before rendering', async () => {
    const { component, target } = mountReader();

    try {
      const heading = target.querySelector<HTMLHeadingElement>('#library-reader-title')!;
      await vi.waitFor(() => expect(document.activeElement).toBe(heading));
      await vi.waitFor(() => expect(target.querySelector('.reader-content')).not.toBeNull());

      const content = target.querySelector<HTMLElement>('.reader-content')!;
      expect(content.textContent).toContain('A safe article.');
      expect(content.querySelector('script')).toBeNull();
    } finally {
      await unmount(component);
    }
  });

  it('keeps saved content visible while a shorter refresh waits for a decision', async () => {
    const onAcceptRefresh = vi.fn();
    const onDiscardRefresh = vi.fn();
    const { component, target } = mountReader({
      item: libraryItem({ refreshStatus: 'REVIEW' }),
      mode: 'preview',
      onAcceptRefresh,
      onDiscardRefresh,
    });

    try {
      await vi.waitFor(() => expect(target.querySelector('.reader-content')).not.toBeNull());
      expect(target.textContent).toContain('Shorter refresh needs review');
      expect(target.textContent).toContain('A safe article.');
      const keep = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
        (button) => button.textContent?.trim() === 'Keep saved version',
      )!;
      keep.click();
      expect(onDiscardRefresh).toHaveBeenCalledOnce();
      const use = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
        (button) => button.textContent?.trim() === 'Use refreshed version',
      )!;
      use.click();
      expect(onAcceptRefresh).toHaveBeenCalledOnce();
    } finally {
      await unmount(component);
    }
  });

  it('returns to the article list on Escape', async () => {
    const onBack = vi.fn();
    const { component } = mountReader({ onBack });

    try {
      await vi.waitFor(() => expect(document.activeElement?.id).toBe('library-reader-title'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(onBack).toHaveBeenCalledOnce();
    } finally {
      await unmount(component);
    }
  });

  it('loads and persists browser reading preferences', async () => {
    window.localStorage.setItem(
      READER_PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        fontPreset: 'sans',
        fontSize: 'large',
        lineHeight: 'spacious',
        width: 'wide',
      }),
    );
    const { component, target } = mountReader();

    try {
      const reader = target.querySelector<HTMLElement>('.library-reader')!;
      await vi.waitFor(() => expect(reader.dataset.readerFont).toBe('system'));
      target.querySelector<HTMLButtonElement>('[aria-label="Reading preferences"]')!.click();
      const queryButton = (selector: string) =>
        vi.waitFor(() => {
          const button = document.querySelector<HTMLElement>(selector);
          expect(button).not.toBeNull();
          return button!;
        });
      (await queryButton('#reader-font-trigger')).click();
      (await queryButton('[aria-label="Chinese Sans typeface"]')).click();
      await vi.waitFor(() => expect(reader.dataset.readerFont).toBe('noto-sans'));
      expect(document.querySelector('[data-slot="popover-content"]')).not.toBeNull();
      expect(JSON.parse(window.localStorage.getItem(READER_PREFERENCES_STORAGE_KEY)!)).toEqual({
        fontPreset: 'noto-sans',
        fontSize: 'large',
        lineHeight: 'spacious',
        width: 'wide',
        translationLanguage: 'en',
      });
    } finally {
      await unmount(component);
    }
  });

  it('translates by cache key and restores session results after toggling back on', async () => {
    window.localStorage.setItem(
      READER_PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        fontPreset: 'system',
        fontSize: 'medium',
        lineHeight: 'comfortable',
        width: 'balanced',
        translationLanguage: 'zh-CN',
      }),
    );
    vi.mocked(getLibraryContent).mockResolvedValue({
      contentVersion: 3,
      fetchedAt: '2026-08-24T03:00:00.000Z',
      plainText: 'Cache article',
      safeHtml:
        '<h2 data-segment-id="s0">Cache</h2><p data-segment-id="s1">Use <code>KV</code>.</p><p data-segment-id="s2">Use <code>KV</code>.</p>',
    });
    vi.mocked(getTranslations).mockResolvedValue({
      contentVersion: 3,
      revision: 'rev-1',
      language: 'zh-CN',
      maxConcurrency: 2,
      segments: [
        { id: 's0', index: 0, kind: 'heading', cacheKey: 'k0', translation: '缓存' },
        { id: 's1', index: 1, kind: 'paragraph', cacheKey: 'k1', translation: null },
        { id: 's2', index: 2, kind: 'paragraph', cacheKey: 'k1', translation: null },
      ],
    });
    vi.mocked(translateSegment).mockResolvedValue({
      segmentId: 's1',
      contentVersion: 3,
      revision: 'rev-1',
      language: 'zh-CN',
      cacheKey: 'k1',
      translation: '使用 ⟦0⟧。',
      cached: false,
    });
    const { component, target } = mountReader();

    try {
      await vi.waitFor(() =>
        expect(target.querySelector('button[aria-label="Translate"]')).not.toBeNull(),
      );
      const translate = target.querySelector<HTMLButtonElement>('button[aria-label="Translate"]')!;
      expect(translate.getAttribute('aria-pressed')).toBe('false');
      translate.click();

      await vi.waitFor(() =>
        expect(
          target.querySelectorAll('[data-translation-for="s1"], [data-translation-for="s2"]'),
        ).toHaveLength(2),
      );
      expect(
        target.querySelector('[data-translation-for="s0"] .reader-translation-body')?.textContent,
      ).toBe('缓存');
      expect(translateSegment).toHaveBeenCalledTimes(1);
      expect(
        [
          ...target.querySelectorAll(
            '[data-translation-for="s1"] code, [data-translation-for="s2"] code',
          ),
        ].map((code) => code.textContent),
      ).toEqual(['KV', 'KV']);
      expect(target.querySelector('.reader-actions .reader-translation-progress')).toBeNull();
      expect(target.querySelector('.reader-translation-progress:not([hidden])')).toBeNull();
      expect(translate.getAttribute('aria-pressed')).toBe('true');

      expect(target.querySelector('[data-translation-for] button')).toBeNull();

      translate.click();
      await vi.waitFor(() => expect(target.querySelector('[data-translation-for]')).toBeNull());
      translate.click();
      await vi.waitFor(() => expect(getTranslations).toHaveBeenCalledTimes(2));
      await vi.waitFor(() =>
        expect(target.querySelectorAll('[data-translation-for]')).toHaveLength(3),
      );
      expect(translateSegment).toHaveBeenCalledTimes(1);
      expect(translate.getAttribute('aria-pressed')).toBe('true');
    } finally {
      await unmount(component);
    }
  });

  it('shows a Settings link when translation is not configured', async () => {
    vi.mocked(getTranslations).mockRejectedValue(
      new ApiClientError(
        422,
        'validation_error',
        'Configure a translation model in Settings first.',
      ),
    );
    const { component, target } = mountReader();

    try {
      await vi.waitFor(() =>
        expect(target.querySelector('button[aria-label="Translate"]')).not.toBeNull(),
      );
      target.querySelector<HTMLButtonElement>('button[aria-label="Translate"]')!.click();
      await vi.waitFor(() =>
        expect(target.textContent).toContain('Translation model not configured'),
      );
      expect(target.querySelector<HTMLAnchorElement>('a[href="/settings"]')?.textContent).toContain(
        'Settings',
      );
      expect(target.querySelector('.reader-content')?.textContent).toContain('A safe article.');
    } finally {
      await unmount(component);
    }
  });

  it('pauses on 503 and resumes with a top-level Retry action', async () => {
    vi.mocked(getLibraryContent).mockResolvedValue({
      contentVersion: 3,
      fetchedAt: '2026-08-24T03:00:00.000Z',
      plainText: 'A safe article.',
      safeHtml: '<p data-segment-id="s0">A safe article.</p>',
    });
    vi.mocked(getTranslations).mockResolvedValue({
      contentVersion: 3,
      revision: 'rev-1',
      language: 'en',
      maxConcurrency: 1,
      segments: [{ id: 's0', index: 0, kind: 'paragraph', cacheKey: 'k0', translation: null }],
    });
    vi.mocked(translateSegment)
      .mockRejectedValueOnce(
        new ApiClientError(
          503,
          'translation_paused',
          'The translation service is temporarily paused. Try again shortly.',
        ),
      )
      .mockResolvedValueOnce({
        segmentId: 's0',
        contentVersion: 3,
        revision: 'rev-1',
        language: 'en',
        cacheKey: 'k0',
        translation: 'Safe article.',
        cached: false,
      });
    const { component, target } = mountReader();

    try {
      await vi.waitFor(() =>
        expect(target.querySelector('button[aria-label="Translate"]')).not.toBeNull(),
      );
      target.querySelector<HTMLButtonElement>('button[aria-label="Translate"]')!.click();
      await vi.waitFor(() =>
        expect(target.querySelector('[role="alert"]')?.textContent).toContain('Translation paused'),
      );
      target.querySelector<HTMLButtonElement>('[role="alert"] button')!.click();
      await vi.waitFor(() => expect(translateSegment).toHaveBeenCalledTimes(2));
      await vi.waitFor(() =>
        expect(
          target.querySelector('[data-translation-for="s0"] .reader-translation-body')?.textContent,
        ).toBe('Safe article.'),
      );
      expect(target.querySelector('[role="alert"]')).toBeNull();
    } finally {
      await unmount(component);
    }
  });

  it('aborts an in-flight content request when the reader closes', async () => {
    const pending = deferred<never>();
    vi.mocked(getLibraryContent).mockReturnValue(pending.promise);
    const { component } = mountReader();

    await vi.waitFor(() => expect(getLibraryContent).toHaveBeenCalledOnce());
    const signal = vi.mocked(getLibraryContent).mock.calls[0]?.[1];
    expect(signal?.aborted).toBe(false);
    await unmount(component);
    expect(signal?.aborted).toBe(true);
  });

  it('shows pending and failed capture states without requesting unavailable content', async () => {
    const pending = mountReader({
      item: libraryItem({ contentAvailable: false, processingStatus: 'PENDING' }),
    });

    try {
      await vi.waitFor(() => expect(pending.target.textContent).toContain('Preparing article…'));
      expect(getLibraryContent).not.toHaveBeenCalled();
    } finally {
      await unmount(pending.component);
    }

    vi.clearAllMocks();
    const onRetry = vi.fn();
    const failed = mountReader({
      item: libraryItem({
        contentAvailable: false,
        lastError: 'The source timed out.',
        processingStatus: 'FAILED',
      }),
      onRetry,
    });

    try {
      await vi.waitFor(() => expect(failed.target.textContent).toContain('The source timed out.'));
      const retry = [...failed.target.querySelectorAll<HTMLButtonElement>('button')].find(
        (button) => button.textContent?.trim() === 'Retry',
      )!;
      retry.click();
      expect(onRetry).toHaveBeenCalledOnce();
      expect(getLibraryContent).not.toHaveBeenCalled();
    } finally {
      await unmount(failed.component);
    }
  });

  it('copies the original link from article actions and reports clipboard errors', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { component, target } = mountReader({
      item: libraryItem({
        canonicalUrl: 'https://example.com/canonical-post',
        normalizedUrl: 'https://example.com/normalized-post',
        originalUrl: 'https://example.com/original-post',
      }),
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
      const copyItem = await vi.waitFor(() => {
        const entry = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
          (node) => node.textContent?.trim() === 'Copy original link',
        );
        expect(entry).toBeDefined();
        return entry!;
      });
      copyItem.click();
      await vi.waitFor(() =>
        expect(writeText).toHaveBeenCalledWith('https://example.com/canonical-post'),
      );
      await vi.waitFor(() =>
        expect(
          target.querySelector('[data-copy-feedback="success"] [role="status"]')?.textContent,
        ).toBe('Copied'),
      );

      writeText.mockRejectedValueOnce(new Error('Permission denied'));
      moreButton.click();
      const retryCopyItem = await vi.waitFor(() => {
        const entry = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
          (node) => node.textContent?.trim() === 'Copy original link',
        );
        expect(entry).toBeDefined();
        return entry!;
      });
      retryCopyItem.click();
      await vi.waitFor(() =>
        expect(
          target.querySelector('[data-copy-feedback="error"] [role="status"]')?.textContent,
        ).toBe('Copy failed'),
      );
    } finally {
      await unmount(component);
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('exposes archive and delete actions inside the article actions menu', async () => {
    const onToggleArchive = vi.fn();
    const onDelete = vi.fn();
    const article = libraryItem({ title: 'Readable design notes' });
    const { component, target } = mountReader({
      item: article,
      onToggleArchive,
      onDelete,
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
      const archiveItem = await vi.waitFor(() => {
        const entry = document.querySelector<HTMLElement>(
          '[aria-label="Archive Readable design notes"]',
        );
        expect(entry).not.toBeNull();
        return entry!;
      });
      archiveItem.click();
      expect(onToggleArchive).toHaveBeenCalledWith(article);

      moreButton.click();
      const deleteItem = await vi.waitFor(() => {
        const entry = document.querySelector<HTMLElement>(
          '[aria-label="Delete Readable design notes"]',
        );
        expect(entry).not.toBeNull();
        return entry!;
      });
      deleteItem.click();
      expect(onDelete).toHaveBeenCalledWith(article);
    } finally {
      await unmount(component);
    }
  });
});

function mountReader(
  overrides: {
    mode?: 'preview' | 'full';
    item?: LibraryItem;
    onBack?: () => void;
    onAcceptRefresh?: (item: LibraryItem) => void;
    onDelete?: (item: LibraryItem) => void;
    onDiscardRefresh?: (item: LibraryItem) => void;
    onRetry?: (item: LibraryItem) => void;
    onToggleArchive?: (item: LibraryItem) => void;
  } = {},
): {
  component: ReturnType<typeof mount>;
  target: HTMLDivElement;
} {
  const target = document.createElement('div');
  target.className = overrides.mode === 'preview' ? 'library-detail' : 'workspace-column';
  document.body.append(target);
  const component = mount(LibraryReader, {
    props: {
      mode: overrides.mode,
      item: overrides.item ?? libraryItem(),
      onBack: overrides.onBack ?? vi.fn(),
      onAcceptRefresh: overrides.onAcceptRefresh,
      onDelete: overrides.onDelete,
      onDiscardRefresh: overrides.onDiscardRefresh,
      onRetry: overrides.onRetry,
      onToggleArchive: overrides.onToggleArchive,
      onToggleRead: vi.fn(),
      timeZone: 'Asia/Singapore',
    },
    target,
  });
  return { component, target };
}

function libraryItem(overrides: Partial<LibraryItem> = {}): LibraryItem {
  return {
    author: 'Ada Reader',
    canonicalUrl: 'https://example.com/article',
    captures: [],
    contentAvailable: true,
    contentVersion: 3,
    createdAt: '2026-08-24T01:00:00.000Z',
    excerpt: 'A short, calm summary.',
    fetchedAt: '2026-08-24T03:00:00.000Z',
    itemKind: 'ARTICLE',
    lastError: null,
    normalizedUrl: 'https://example.com/article',
    originalUrl: 'https://example.com/article',
    processingStatus: 'READY',
    refreshError: null,
    refreshStatus: 'IDLE',
    publishedAt: '2026-08-20T01:00:00.000Z',
    readAt: null,
    siteName: 'Example',
    starred: false,
    status: 'ACTIVE',
    tags: [],
    title: 'A readable article',
    uid: 'library-1',
    updatedAt: '2026-08-24T03:00:00.000Z',
    ...overrides,
  };
}
