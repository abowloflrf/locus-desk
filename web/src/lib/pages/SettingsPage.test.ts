import { mount, unmount, tick } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getAiSettings, saveAiSettings, testAiSettings, getGeneralSettings } from '../api/settings';
import { listApiTokens } from '../api/tokens';
import {
  getTranslationSettings,
  saveTranslationSettings,
  testTranslationSettings,
} from '../api/translation-settings';
import SettingsPage from './SettingsPage.svelte';

vi.mock('../api/settings', () => ({
  getGeneralSettings: vi.fn(),
  getAiSettings: vi.fn(),
  saveAiSettings: vi.fn(),
  testAiSettings: vi.fn(),
}));
vi.mock('../api/tokens', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/tokens')>();
  return {
    ...actual,
    listApiTokens: vi.fn(),
    createApiToken: vi.fn(),
    deleteApiToken: vi.fn(),
  };
});
vi.mock('../api/translation-settings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/translation-settings')>();
  return {
    ...actual,
    getTranslationSettings: vi.fn(),
    saveTranslationSettings: vi.fn(),
    testTranslationSettings: vi.fn(),
  };
});
beforeEach(() => {
  vi.mocked(getGeneralSettings).mockResolvedValue({ language: 'en' });
  vi.mocked(getTranslationSettings).mockResolvedValue(null);
  vi.mocked(listApiTokens).mockResolvedValue([]);
});
afterEach(() => {
  vi.resetAllMocks();
  document.body.replaceChildren();
});

it('keeps model drafts across tabs and ignores shortcuts for hidden forms', async () => {
  vi.mocked(getAiSettings).mockResolvedValue({
    baseUrl: 'https://models.example/v1',
    model: 'model-a',
    hasApiKey: false,
    autoSummarize: false,
  });
  const component = mount(SettingsPage, { target: document.body });
  try {
    await vi.waitFor(() => expect(document.querySelector('#translation-model')).not.toBeNull());
    const tabs = document.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    tabs[1].click();
    await tick();
    const model = document.querySelector<HTMLInputElement>('#ai-model')!;
    model.value = 'draft';
    model.dispatchEvent(new Event('input', { bubbles: true }));
    tabs[2].click();
    await tick();
    expect(model.closest('[role="tabpanel"]')?.hasAttribute('hidden')).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true }));
    await tick();
    expect(saveAiSettings).not.toHaveBeenCalled();
    tabs[1].click();
    await tick();
    expect(document.querySelector<HTMLInputElement>('#ai-model')?.value).toBe('draft');
    expect(saveTranslationSettings).not.toHaveBeenCalled();
    expect(testTranslationSettings).not.toHaveBeenCalled();
  } finally {
    await unmount(component);
  }
});

it('preserves the saved key, retains failed edits, and clears the new key after saving', async () => {
  vi.mocked(getAiSettings).mockResolvedValue({
    baseUrl: 'https://models.example/v1',
    model: 'old-model',
    hasApiKey: true,
    autoSummarize: false,
  });
  vi.mocked(saveAiSettings)
    .mockRejectedValueOnce(new Error('Unable to save settings.'))
    .mockResolvedValue({
      baseUrl: 'https://models.example/v1',
      model: 'new-model',
      hasApiKey: true,
      autoSummarize: false,
    });
  const component = mount(SettingsPage, { target: document.body });
  try {
    document.querySelectorAll<HTMLButtonElement>('[role=tab]')[1].click();
    await vi.waitFor(() => expect(document.querySelector('#ai-model')).not.toBeNull());
    const model = document.querySelector<HTMLInputElement>('#ai-model')!;
    const key = document.querySelector<HTMLInputElement>('#ai-api-key')!;
    expect(key.type).toBe('password');
    expect(key.value).toBe('');
    model.value = 'new-model';
    model.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    document
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() =>
      expect(document.querySelector('[role="alert"]')?.textContent).toContain('Unable to save'),
    );
    expect(vi.mocked(saveAiSettings).mock.calls[0][0]).toEqual({
      baseUrl: 'https://models.example/v1',
      model: 'new-model',
      autoSummarize: false,
    });
    expect(model.value).toBe('new-model');
    key.value = 'replacement-key';
    key.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true }));
    await vi.waitFor(() => expect(document.body.textContent).toContain('Settings saved.'));
    expect(vi.mocked(saveAiSettings).mock.calls[1][0].apiKey).toBe('replacement-key');
    expect(key.value).toBe('');
  } finally {
    await unmount(component);
  }
});

it('blocks invalid URLs and focuses the field', async () => {
  vi.mocked(getAiSettings).mockResolvedValue({
    baseUrl: '',
    model: '',
    hasApiKey: false,
    autoSummarize: false,
  });
  const component = mount(SettingsPage, { target: document.body });
  try {
    document.querySelectorAll<HTMLButtonElement>('[role=tab]')[1].click();
    await vi.waitFor(() => expect(document.querySelector('form')).not.toBeNull());
    const input = document.querySelector<HTMLInputElement>('#ai-base-url')!;
    input.value = 'file:///tmp/model';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    document
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(input.getAttribute('aria-invalid')).toBe('true'));
    expect(document.activeElement).toBe(input);
    expect(saveAiSettings).not.toHaveBeenCalled();
  } finally {
    await unmount(component);
  }
});

it('tests unsaved values, allows retry, and clears results when edited', async () => {
  vi.mocked(getAiSettings).mockResolvedValue({
    baseUrl: 'https://models.example/v1',
    model: 'saved',
    hasApiKey: true,
    autoSummarize: false,
  });
  vi.mocked(testAiSettings)
    .mockRejectedValueOnce(new Error('The provider rejected authentication.'))
    .mockResolvedValueOnce({ elapsedMs: 250 });
  const component = mount(SettingsPage, { target: document.body });
  try {
    document.querySelectorAll<HTMLButtonElement>('[role=tab]')[1].click();
    await vi.waitFor(() => expect(document.querySelector('#ai-model')).not.toBeNull());
    const model = document.querySelector<HTMLInputElement>('#ai-model')!;
    model.value = 'draft';
    model.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    const button = [...document.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Test connection'),
    )!;
    button.click();
    await vi.waitFor(() => expect(document.body.textContent).toContain('rejected authentication'));
    expect(testAiSettings).toHaveBeenCalledWith(
      { baseUrl: 'https://models.example/v1', model: 'draft', autoSummarize: false },
      expect.any(AbortSignal),
    );
    button.click();
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        'Connection successful. Model responded in 0.25 s.',
      ),
    );
    expect(saveAiSettings).not.toHaveBeenCalled();
    expect(model.value).toBe('draft');
    model.value = 'another';
    model.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    expect(document.body.textContent).not.toContain('Connection successful');
  } finally {
    await unmount(component);
  }
});

it('scrolls the active tab into view and exposes sign out in General settings', async () => {
  vi.mocked(getAiSettings).mockResolvedValue({
    baseUrl: 'https://models.example/v1',
    model: 'saved',
    hasApiKey: false,
    autoSummarize: false,
  });
  const onLogout = vi.fn();
  const scrollIntoView = vi.fn();
  const originalScrollIntoView = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = scrollIntoView;
  const component = mount(SettingsPage, {
    target: document.body,
    props: {
      onLogout,
      session: {
        user: { uid: 'user-1', username: 'owner' },
        workspace: {
          uid: 'workspace-1',
          name: 'Personal',
          role: 'OWNER',
          timezone: 'Asia/Singapore',
          today: '2026-08-23',
        },
      },
    },
  });
  try {
    await vi.waitFor(() => expect(document.body.textContent).toContain('Signed in as owner.'));
    const tabs = document.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    tabs[3].click();
    await tick();
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: 'nearest',
      inline: 'nearest',
      container: 'nearest',
    });

    tabs[0].click();
    await tick();
    const signOutButton = [...document.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Sign out'),
    )!;
    signOutButton.click();
    await tick();
    expect(onLogout).toHaveBeenCalledTimes(1);
  } finally {
    Element.prototype.scrollIntoView = originalScrollIntoView;
    await unmount(component);
  }
});
