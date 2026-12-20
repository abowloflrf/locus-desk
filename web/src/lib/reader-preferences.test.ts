import { describe, expect, it } from 'vitest';

import { DEFAULT_READER_PREFERENCES, loadReaderPreferences } from './reader-preferences';

describe('reader preferences', () => {
  it('migrates the old app font to System and repairs invalid values', () => {
    const storage = {
      getItem: () =>
        JSON.stringify({ fontPreset: 'sans', fontSize: 'huge', lineHeight: 'spacious' }),
    };

    expect(loadReaderPreferences(storage)).toEqual({
      fontPreset: 'system',
      fontSize: DEFAULT_READER_PREFERENCES.fontSize,
      lineHeight: 'spacious',
      width: DEFAULT_READER_PREFERENCES.width,
      translationLanguage: DEFAULT_READER_PREFERENCES.translationLanguage,
    });
  });

  it('falls back when stored data is missing or malformed', () => {
    expect(loadReaderPreferences({ getItem: () => null })).toEqual(DEFAULT_READER_PREFERENCES);
    expect(loadReaderPreferences({ getItem: () => '{' })).toEqual(DEFAULT_READER_PREFERENCES);
  });

  it('defaults the target language to the interface language and keeps explicit choices', () => {
    expect(loadReaderPreferences({ getItem: () => null }, 'zh-CN').translationLanguage).toBe(
      'zh-CN',
    );
    expect(
      loadReaderPreferences(
        { getItem: () => JSON.stringify({ translationLanguage: 'en' }) },
        'zh-CN',
      ).translationLanguage,
    ).toBe('en');
    expect(
      loadReaderPreferences(
        { getItem: () => JSON.stringify({ translationLanguage: 'fr' }) },
        'zh-CN',
      ).translationLanguage,
    ).toBe('zh-CN');
  });
});
