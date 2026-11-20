import { getContext, setContext } from 'svelte';
import { derived, get, readonly, writable } from 'svelte/store';
import { errorMessage } from './api/client';
import { getGeneralSettings, saveGeneralSettings, type Language } from './api/settings';
import { chineseMessages, type MessageKey, type StaticMessageKey } from './messages';

const storageKey = 'locus.language';
const contextKey = Symbol('locale');
const defaultLanguage: Language = 'en';

type MessageValues = Record<string, string | number>;

type Placeholders<Key> = Key extends `${string}{${infer Name}}${infer Rest}`
  ? Name | Placeholders<Rest>
  : never;

type TranslationArgs<Key> =
  Placeholders<Key> extends never ? [] : [Record<Placeholders<Key>, string | number>];

export function translate<Key extends MessageKey>(
  language: Language,
  key: Key,
  ...[values]: TranslationArgs<Key>
): string {
  const message = language === 'zh-CN' ? chineseMessages[key] : key;
  return values
    ? message.replace(/\{(\w+)\}/g, (_, name: string) => String((values as MessageValues)[name]))
    : message;
}

export interface UiError {
  cause: unknown;
  fallback: StaticMessageKey;
}

function createTranslator(language: Language) {
  const t = <Key extends MessageKey>(key: Key, ...values: TranslationArgs<Key>) =>
    translate(language, key, ...values);

  function detail(message: string, fallback: string): string {
    if (language === 'en') return message || fallback;
    const [body, suffix] = message.split(/(?= \(HTTP \d{3}\)$)/);
    if (body && Object.hasOwn(chineseMessages, body)) {
      return chineseMessages[body as MessageKey] + (suffix ?? '');
    }
    return fallback;
  }

  return Object.assign(t, {
    detail,
    error: (cause: unknown, fallback: StaticMessageKey) =>
      detail(errorMessage(cause, ''), language === 'zh-CN' ? chineseMessages[fallback] : fallback),
  });
}

export function createLanguagePreference(initialLanguage = defaultLanguage) {
  const language = writable<Language>(initialLanguage);
  const preference = writable<Language | null>(null);
  const saving = writable(false);
  let loading: Promise<void> | undefined;
  let controller = new AbortController();

  function apply(next: Language, signal: AbortSignal) {
    if (signal.aborted) return;
    preference.set(next);
    language.set(next);
  }

  return {
    language: readonly(language),
    preference: readonly(preference),
    t: derived(language, createTranslator),
    saving: readonly(saving),
    load() {
      const { signal } = controller;
      loading ??= getGeneralSettings(signal)
        .then(({ language }) => apply(language, signal))
        .finally(() => {
          if (!signal.aborted) loading = undefined;
        });
      return loading;
    },
    async save(next: Language) {
      const { signal } = controller;
      if (get(saving)) return;
      saving.set(true);
      try {
        apply((await saveGeneralSettings({ language: next }, signal)).language, signal);
      } finally {
        if (!signal.aborted) saving.set(false);
      }
    },
    reset() {
      controller.abort();
      controller = new AbortController();
      loading = undefined;
      saving.set(false);
      preference.set(null);
    },
  };
}

const defaultLocale = createLanguagePreference();

export function getLocale(fallback = () => defaultLocale) {
  return (
    getContext<ReturnType<typeof createLanguagePreference> | undefined>(contextKey) ?? fallback()
  );
}

export function provideLocale() {
  let initialLanguage: Language = defaultLanguage;
  try {
    if (localStorage.getItem(storageKey) === 'zh-CN') initialLanguage = 'zh-CN';
  } catch {
    // The account preference also works when storage is unavailable.
  }
  return setContext(contextKey, createLanguagePreference(initialLanguage));
}

export function setDocumentLanguage(language: Language) {
  document.documentElement.lang = language;
  try {
    localStorage.setItem(storageKey, language);
  } catch {
    // Keep the current document language when storage is unavailable.
  }
}
