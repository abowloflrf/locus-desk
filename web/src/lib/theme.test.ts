import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { THEME_STORAGE_KEY, theme } from './theme';

function setupMatchMedia(initialDark = false) {
  let dark = initialDark;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      media: query,
      get matches() {
        return query === '(prefers-color-scheme: dark)' ? dark : false;
      },
      addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
        listeners.add(listener);
      },
      removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
        listeners.delete(listener);
      },
      dispatchEvent: vi.fn(),
      onchange: null,
    })),
  );

  return {
    setSystemDark(next: boolean) {
      dark = next;
      const event = { matches: next } as MediaQueryListEvent;
      for (const listener of listeners) listener(event);
    },
  };
}

let teardown: (() => void) | undefined;

beforeEach(() => {
  localStorage.removeItem(THEME_STORAGE_KEY);
  document.head.innerHTML =
    '<meta name="color-scheme" content="light dark"><meta name="theme-color" content="#f4f4f4">';
});

afterEach(() => {
  teardown?.();
  teardown = undefined;
  localStorage.removeItem(THEME_STORAGE_KEY);
  vi.unstubAllGlobals();
});

describe('theme store', () => {
  it('defaults to system preference and tracks system changes', () => {
    const media = setupMatchMedia(false);
    teardown = theme.init();

    expect(get(theme)).toEqual({ preference: 'system', system: 'light', resolved: 'light' });
    expect(document.querySelector('meta[name="color-scheme"]')?.getAttribute('content')).toBe(
      'light dark',
    );

    media.setSystemDark(true);
    expect(get(theme)).toEqual({ preference: 'system', system: 'dark', resolved: 'dark' });
    expect(document.querySelector('meta[name="color-scheme"]')?.getAttribute('content')).toBe(
      'light dark',
    );
  });

  it('persists explicit overrides and keeps them pinned when OS scheme matches', () => {
    const media = setupMatchMedia(false);
    teardown = theme.init();

    theme.setPreference('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(document.querySelector('meta[name="color-scheme"]')?.getAttribute('content')).toBe(
      'dark',
    );
    expect(get(theme)).toEqual({ preference: 'dark', system: 'light', resolved: 'dark' });

    // OS switching to dark must NOT erase the user's explicit dark pin.
    media.setSystemDark(true);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(get(theme).preference).toBe('dark');

    // Reverting to system clears localStorage and restores 'light dark'.
    theme.setPreference('system');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(document.querySelector('meta[name="color-scheme"]')?.getAttribute('content')).toBe(
      'light dark',
    );
  });

  it('toggles between override and system default without pinning the system scheme', () => {
    setupMatchMedia(false);
    teardown = theme.init();

    theme.toggle();
    expect(get(theme)).toEqual({ preference: 'dark', system: 'light', resolved: 'dark' });
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');

    theme.toggle();
    expect(get(theme)).toEqual({ preference: 'system', system: 'light', resolved: 'light' });
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it('syncs overrides across tabs via storage events', () => {
    setupMatchMedia(false);
    teardown = theme.init();

    window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'dark' }));
    expect(get(theme)).toEqual({ preference: 'dark', system: 'light', resolved: 'dark' });

    window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: null }));
    expect(get(theme)).toEqual({ preference: 'system', system: 'light', resolved: 'light' });
  });
});
