import type { Language } from './api/settings';

export const READER_PREFERENCES_STORAGE_KEY = 'locus.reader.preferences.v1';

export const READER_FONT_PRESETS = [
  { label: 'System', value: 'system', description: 'App default', family: 'var(--font-sans)' },
  {
    label: 'IBM Plex Sans',
    value: 'plex',
    description: 'Sans-serif',
    family: 'var(--font-reader-plex)',
  },
  {
    label: 'Noto Sans SC',
    value: 'noto-sans',
    description: 'Sans-serif · Chinese',
    family: 'var(--font-reader-noto-sans)',
  },
  {
    label: 'Source Serif 4',
    value: 'source-serif',
    description: 'Serif',
    family: 'var(--font-reader-source-serif)',
  },
  {
    label: 'Noto Serif SC',
    value: 'noto-serif',
    description: 'Serif · Chinese',
    family: 'var(--font-reader-noto-serif)',
  },
] as const;

export const READER_FONT_SIZES = [
  { label: '16', value: 'small' },
  { label: '18', value: 'medium' },
  { label: '20', value: 'large' },
] as const;

export const READER_LINE_HEIGHTS = [
  { label: 'Tight', value: 'compact' },
  { label: 'Comfort', value: 'comfortable' },
  { label: 'Airy', value: 'spacious' },
] as const;

export const READER_WIDTHS = [
  { label: 'Narrow', value: 'narrow' },
  { label: 'Balanced', value: 'balanced' },
  { label: 'Wide', value: 'wide' },
] as const;

export const READER_TRANSLATION_LANGUAGES = [
  { label: 'English', value: 'en' },
  { label: 'Simplified Chinese', value: 'zh-CN' },
] as const satisfies readonly { label: string; value: Language }[];

export type ReaderFontPreset = (typeof READER_FONT_PRESETS)[number]['value'];
export type ReaderFontSize = (typeof READER_FONT_SIZES)[number]['value'];
export type ReaderLineHeight = (typeof READER_LINE_HEIGHTS)[number]['value'];
export type ReaderWidth = (typeof READER_WIDTHS)[number]['value'];
export type ReaderTranslationLanguage = (typeof READER_TRANSLATION_LANGUAGES)[number]['value'];

export function readerFontFamily(preset: ReaderFontPreset): string {
  return (
    READER_FONT_PRESETS.find((option) => option.value === preset)?.family ?? 'var(--font-sans)'
  );
}

export interface ReaderPreferences {
  fontPreset: ReaderFontPreset;
  fontSize: ReaderFontSize;
  lineHeight: ReaderLineHeight;
  width: ReaderWidth;
  translationLanguage: ReaderTranslationLanguage;
}

export const DEFAULT_READER_PREFERENCES: ReaderPreferences = {
  fontPreset: 'system',
  fontSize: 'medium',
  lineHeight: 'comfortable',
  width: 'balanced',
  translationLanguage: 'en',
};

export function defaultReaderPreferences(
  interfaceLanguage: ReaderTranslationLanguage = 'en',
): ReaderPreferences {
  return { ...DEFAULT_READER_PREFERENCES, translationLanguage: interfaceLanguage };
}

export function loadReaderPreferences(
  storage: Pick<Storage, 'getItem'>,
  interfaceLanguage: ReaderTranslationLanguage = 'en',
): ReaderPreferences {
  const defaults = defaultReaderPreferences(interfaceLanguage);
  try {
    const stored = storage.getItem(READER_PREFERENCES_STORAGE_KEY);
    if (!stored) return defaults;
    const value = JSON.parse(stored) as Record<string, unknown>;
    return {
      fontPreset:
        value.fontPreset === 'sans'
          ? 'system'
          : isOption(READER_FONT_PRESETS, value.fontPreset)
            ? value.fontPreset
            : defaults.fontPreset,
      fontSize: isOption(READER_FONT_SIZES, value.fontSize) ? value.fontSize : defaults.fontSize,
      lineHeight: isOption(READER_LINE_HEIGHTS, value.lineHeight)
        ? value.lineHeight
        : defaults.lineHeight,
      width: isOption(READER_WIDTHS, value.width) ? value.width : defaults.width,
      translationLanguage: isOption(READER_TRANSLATION_LANGUAGES, value.translationLanguage)
        ? value.translationLanguage
        : defaults.translationLanguage,
    };
  } catch {
    return defaults;
  }
}

export function saveReaderPreferences(
  storage: Pick<Storage, 'setItem'>,
  preferences: ReaderPreferences,
): boolean {
  try {
    storage.setItem(READER_PREFERENCES_STORAGE_KEY, JSON.stringify(preferences));
    return true;
  } catch {
    return false;
  }
}

function isOption<T extends string>(options: readonly { value: T }[], value: unknown): value is T {
  return typeof value === 'string' && options.some((option) => option.value === value);
}
