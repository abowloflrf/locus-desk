import { writable } from 'svelte/store';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'color-scheme';
const LIGHT_THEME_COLOR = '#f4f4f4';
const DARK_THEME_COLOR = '#141414';

function isExplicitTheme(value: string | null): value is ResolvedTheme {
  return value === 'light' || value === 'dark';
}

export function readStoredThemePreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isExplicitTheme(stored) ? stored : 'system';
  } catch {
    return 'system';
  }
}

function readSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function ensureColorSchemeMeta(): HTMLMetaElement | null {
  if (typeof document === 'undefined') return null;
  let meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (!meta && document.head) {
    meta = document.createElement('meta');
    meta.name = 'color-scheme';
    document.head.append(meta);
  }
  return meta;
}

function applyThemeToDocument(preference: ThemePreference, resolved: ResolvedTheme): void {
  const colorSchemeMeta = ensureColorSchemeMeta();
  if (colorSchemeMeta) {
    colorSchemeMeta.content = preference === 'system' ? 'light dark' : preference;
  }
  const themeColorMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (themeColorMeta) {
    themeColorMeta.content = resolved === 'dark' ? DARK_THEME_COLOR : LIGHT_THEME_COLOR;
  }
}

export interface ThemeState {
  preference: ThemePreference;
  system: ResolvedTheme;
  resolved: ResolvedTheme;
}

function computeState(preference: ThemePreference, system: ResolvedTheme): ThemeState {
  return {
    preference,
    system,
    resolved: preference === 'system' ? system : preference,
  };
}

function createThemeStore() {
  let preference: ThemePreference =
    typeof window === 'undefined' ? 'system' : readStoredThemePreference();
  let system: ResolvedTheme = readSystemTheme();
  const store = writable<ThemeState>(computeState(preference, system));
  let initialized = false;
  let teardown: (() => void) | null = null;

  function sync(): void {
    const next = computeState(preference, system);
    store.set(next);
    if (typeof document !== 'undefined') {
      applyThemeToDocument(next.preference, next.resolved);
    }
  }

  function init(): () => void {
    if (typeof window === 'undefined') return () => {};
    if (initialized && teardown) return teardown;
    initialized = true;
    preference = readStoredThemePreference();
    system = readSystemTheme();
    sync();

    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handleMediaChange = (event: MediaQueryListEvent) => {
      system = event.matches ? 'dark' : 'light';
      sync();
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== THEME_STORAGE_KEY) return;
      preference = isExplicitTheme(event.newValue) ? event.newValue : 'system';
      sync();
    };

    media.addEventListener('change', handleMediaChange);
    window.addEventListener('storage', handleStorage);

    teardown = () => {
      media.removeEventListener('change', handleMediaChange);
      window.removeEventListener('storage', handleStorage);
      initialized = false;
      teardown = null;
    };
    return teardown;
  }

  function setPreference(next: ThemePreference): void {
    preference = next;
    try {
      if (next === 'system') window.localStorage.removeItem(THEME_STORAGE_KEY);
      else window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Apply the theme in-memory even if storage is unavailable.
    }
    sync();
  }

  function toggle(): void {
    const currentResolved = preference === 'system' ? system : preference;
    const target: ResolvedTheme = currentResolved === 'dark' ? 'light' : 'dark';
    setPreference(target === system ? 'system' : target);
  }

  return {
    subscribe: store.subscribe,
    init,
    setPreference,
    toggle,
  };
}

export const theme = createThemeStore();
