import { beforeEach, describe, expect, it, vi } from 'vitest';

import { request } from './client';
import {
  DEFAULT_TRANSLATION_SETTINGS,
  draftFromSettings,
  getTranslationSettings,
  saveTranslationSettings,
  testTranslationSettings,
  validateTranslationDraft,
} from './translation-settings';

vi.mock('./client', () => ({
  request: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(request).mockReset();
});

describe('translation settings API', () => {
  it('uses the document defaults', () => {
    expect(DEFAULT_TRANSLATION_SETTINGS).toEqual({
      baseUrl: 'http://127.0.0.1:8080/v1',
      model: 'local',
      maxConcurrency: 2,
      maxInputCharacters: 600,
      maxOutputTokens: 512,
      timeoutSeconds: 60,
    });
  });

  it('reads null when translation is not configured', async () => {
    vi.mocked(request).mockResolvedValue(null);
    const signal = new AbortController().signal;

    await expect(getTranslationSettings(signal)).resolves.toBeNull();
    expect(request).toHaveBeenCalledWith('/settings/translation', { signal });
  });

  it('saves and tests the full camelCase configuration', async () => {
    const settings = { ...DEFAULT_TRANSLATION_SETTINGS, apiKey: 'secret' };
    const saved = { ...DEFAULT_TRANSLATION_SETTINGS, hasApiKey: true };
    vi.mocked(request).mockResolvedValueOnce(saved).mockResolvedValueOnce({ latencyMs: 250 });
    const signal = new AbortController().signal;

    await expect(saveTranslationSettings(settings, signal)).resolves.toEqual(saved);
    expect(request).toHaveBeenNthCalledWith(1, '/settings/translation', {
      method: 'PUT',
      body: settings,
      signal,
    });

    await expect(testTranslationSettings(settings, signal)).resolves.toEqual({ latencyMs: 250 });
    expect(request).toHaveBeenNthCalledWith(2, '/settings/translation/test', {
      method: 'POST',
      body: settings,
      signal,
    });
  });

  it('matches the backend numeric limits', () => {
    const draft = draftFromSettings(DEFAULT_TRANSLATION_SETTINGS);
    const boundary = {
      ...draft,
      maxConcurrency: '32',
      maxInputCharacters: '32',
      maxOutputTokens: '16384',
      timeoutSeconds: '300',
    };
    expect(validateTranslationDraft(boundary).input).toMatchObject({
      maxConcurrency: 32,
      maxInputCharacters: 32,
      maxOutputTokens: 16384,
      timeoutSeconds: 300,
    });
    for (const [field, value] of [
      ['maxConcurrency', '33'],
      ['maxInputCharacters', '31'],
      ['maxOutputTokens', '16385'],
      ['timeoutSeconds', '301'],
    ] as const) {
      expect(validateTranslationDraft({ ...boundary, [field]: value }).errors[field]).toBeDefined();
    }
  });
});
