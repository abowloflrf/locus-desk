import { mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_TRANSLATION_SETTINGS,
  getTranslationModels,
  getTranslationSettings,
  saveTranslationSettings,
  testTranslationSettings,
  type TranslationSettings,
} from '../api/translation-settings';
import TranslationSettingsComponent from './TranslationSettings.svelte';

vi.mock('../api/translation-settings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/translation-settings')>();
  return {
    ...actual,
    getTranslationSettings: vi.fn(),
    getTranslationModels: vi.fn(),
    saveTranslationSettings: vi.fn(),
    testTranslationSettings: vi.fn(),
  };
});

const savedSettings: TranslationSettings = {
  ...DEFAULT_TRANSLATION_SETTINGS,
  hasApiKey: true,
};

let component: ReturnType<typeof mount> | undefined;

beforeEach(() => {
  vi.mocked(getTranslationSettings).mockReset();
  vi.mocked(getTranslationModels).mockReset();
  vi.mocked(saveTranslationSettings).mockReset();
  vi.mocked(testTranslationSettings).mockReset();
});

afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  document.body.replaceChildren();
});

function field(id: string): HTMLInputElement | HTMLTextAreaElement {
  return document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)!;
}

function change(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  element.value = value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

function button(text: string): HTMLButtonElement {
  return [...document.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === text,
  )!;
}

function submit(): void {
  document
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

describe('TranslationSettings', () => {
  it('loads document defaults and saves the full camelCase configuration', async () => {
    vi.mocked(getTranslationSettings).mockResolvedValue(null);
    vi.mocked(saveTranslationSettings).mockImplementation(async (input) => {
      const { apiKey, ...values } = input;
      return { ...values, hasApiKey: Boolean(apiKey) };
    });

    component = mount(TranslationSettingsComponent, { target: document.body });
    await vi.waitFor(() => expect(document.querySelector('#translation-model')).not.toBeNull());

    expect(field('translation-base-url').value).toBe('http://127.0.0.1:8080/v1');
    expect(field('translation-model').value).toBe('local');
    expect(field('translation-max-concurrency').value).toBe('2');
    expect(field('translation-timeout-seconds').value).toBe('120');
    expect(document.querySelector('#translation-max-input-characters')).toBeNull();
    expect(document.querySelector('#translation-max-output-tokens')).toBeNull();
    expect(document.querySelector('#translation-prompt')).toBeNull();
    expect(document.querySelector('#translation-temperature')).toBeNull();

    change(field('translation-model'), 'custom-model');
    change(field('translation-api-key'), 'secret-key');
    await tick();
    submit();

    await vi.waitFor(() => expect(document.body.textContent).toContain('Settings saved.'));
    expect(vi.mocked(saveTranslationSettings)).toHaveBeenCalledOnce();
    expect(vi.mocked(saveTranslationSettings).mock.calls[0][0]).toEqual({
      baseUrl: 'http://127.0.0.1:8080/v1',
      model: 'custom-model',
      apiKey: 'secret-key',
      maxConcurrency: 2,
      timeoutSeconds: 120,
    });
    expect(field('translation-api-key').value).toBe('');
    expect(field('translation-api-key').placeholder).toContain('Key saved');
  });

  it('loads model suggestions from the draft without restricting custom input', async () => {
    vi.mocked(getTranslationSettings).mockResolvedValue(savedSettings);
    vi.mocked(getTranslationModels).mockResolvedValue({
      models: ['custom-a', 'custom-b'],
    });

    component = mount(TranslationSettingsComponent, { target: document.body });
    await vi.waitFor(() => expect(document.querySelector('#translation-model')).not.toBeNull());

    change(field('translation-api-key'), 'draft-key');
    await tick();
    button('Load models').click();
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain('Loaded 2 models.'),
    );
    expect(vi.mocked(getTranslationModels).mock.calls[0][0]).toEqual({
      baseUrl: 'http://127.0.0.1:8080/v1',
      apiKey: 'draft-key',
    });
    const options = [...document.querySelectorAll('#translation-model-options option')].map(
      (option) => option.getAttribute('value'),
    );
    expect(options).toEqual(['custom-a', 'custom-b']);

    change(field('translation-model'), 'my-own-model');
    await tick();
    expect(field('translation-model').value).toBe('my-own-model');
  });

  it('keeps failed drafts, omits a blank key, and submits with Ctrl+Enter', async () => {
    vi.mocked(getTranslationSettings).mockResolvedValue(savedSettings);
    vi.mocked(saveTranslationSettings)
      .mockRejectedValueOnce(new Error('Unable to save settings.'))
      .mockResolvedValue(savedSettings);

    component = mount(TranslationSettingsComponent, { target: document.body });
    await vi.waitFor(() => expect(document.querySelector('#translation-model')).not.toBeNull());
    expect(field('translation-api-key').value).toBe('');
    expect(field('translation-api-key').placeholder).toContain('Key saved');

    change(field('translation-model'), 'draft-model');
    await tick();
    submit();
    await vi.waitFor(() =>
      expect(document.querySelector('[role="alert"]')?.textContent).toContain(
        'Unable to save settings.',
      ),
    );
    expect(vi.mocked(saveTranslationSettings).mock.calls[0][0]).not.toHaveProperty('apiKey');
    expect(field('translation-model').value).toBe('draft-model');

    change(field('translation-api-key'), 'replacement-key');
    await tick();
    field('translation-api-key').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }),
    );
    await vi.waitFor(() => expect(document.body.textContent).toContain('Settings saved.'));
    expect(vi.mocked(saveTranslationSettings).mock.calls[1][0].apiKey).toBe('replacement-key');
    expect(field('translation-api-key').value).toBe('');
  });

  it('tests unsaved values and clears the result after editing', async () => {
    vi.mocked(getTranslationSettings).mockResolvedValue(savedSettings);
    vi.mocked(testTranslationSettings)
      .mockRejectedValueOnce(new Error('The provider rejected authentication.'))
      .mockResolvedValueOnce({ latencyMs: 250 });

    component = mount(TranslationSettingsComponent, { target: document.body });
    await vi.waitFor(() => expect(document.querySelector('#translation-model')).not.toBeNull());
    change(field('translation-model'), 'draft-model');
    await tick();
    button('Test connection').click();
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain('The provider rejected authentication.'),
    );
    expect(vi.mocked(testTranslationSettings).mock.calls[0][0]).toMatchObject({
      model: 'draft-model',
    });
    expect(vi.mocked(testTranslationSettings).mock.calls[0][0]).not.toHaveProperty('apiKey');

    button('Test connection').click();
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        'Connection successful. Model responded in 0.25 s.',
      ),
    );
    expect(saveTranslationSettings).not.toHaveBeenCalled();

    change(field('translation-model'), 'another-model');
    await tick();
    expect(document.body.textContent).not.toContain('Connection successful');
  });

  it('validates numeric ranges and keeps focus on the invalid field', async () => {
    vi.mocked(getTranslationSettings).mockResolvedValue(savedSettings);
    component = mount(TranslationSettingsComponent, { target: document.body });
    await vi.waitFor(() => expect(document.querySelector('#translation-model')).not.toBeNull());

    change(field('translation-max-concurrency'), '0');
    await tick();
    submit();
    await vi.waitFor(() =>
      expect(field('translation-max-concurrency').getAttribute('aria-invalid')).toBe('true'),
    );
    expect(document.activeElement).toBe(field('translation-max-concurrency'));
    expect(saveTranslationSettings).not.toHaveBeenCalled();

    change(field('translation-max-concurrency'), '2');
    change(field('translation-timeout-seconds'), '301');
    await tick();
    submit();
    await vi.waitFor(() =>
      expect(field('translation-timeout-seconds').getAttribute('aria-invalid')).toBe('true'),
    );
    expect(document.activeElement).toBe(field('translation-timeout-seconds'));
    expect(saveTranslationSettings).not.toHaveBeenCalled();
  });
});
