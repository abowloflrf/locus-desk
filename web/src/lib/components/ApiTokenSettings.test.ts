import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import {
  MAX_API_TOKENS,
  createApiToken,
  deleteApiToken,
  listApiTokens,
  type ApiToken,
} from '../api/tokens';
import ApiTokenSettings from './ApiTokenSettings.svelte';

vi.mock('../api/tokens', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/tokens')>();
  return {
    ...actual,
    listApiTokens: vi.fn(),
    createApiToken: vi.fn(),
    deleteApiToken: vi.fn(),
  };
});

afterEach(() => {
  vi.resetAllMocks();
  document.body.replaceChildren();
});

const existingToken: ApiToken = {
  uid: 'tok_01',
  name: 'iPhone Shortcuts',
  token: 'ldk_ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890abcd',
  createdAt: '2026-08-23T16:30:00Z',
};

it('masks tokens by default, toggles visibility, copies plaintext, and revokes after confirmation', async () => {
  vi.mocked(listApiTokens).mockResolvedValue([existingToken]);
  vi.mocked(deleteApiToken).mockResolvedValue(undefined);
  const writeText = vi.fn().mockResolvedValue(undefined);
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

  const component = mount(ApiTokenSettings, { target: document.body });
  try {
    await vi.waitFor(() => expect(document.body.textContent).toContain('iPhone Shortcuts'));
    const code = document.querySelector('code')!;
    expect(code.textContent?.trim()).not.toBe(existingToken.token);
    expect(code.textContent).toContain('ldk_ABCD');

    // Copy copies full plaintext even while masked.
    document
      .querySelector<HTMLButtonElement>('button[aria-label="Copy token for iPhone Shortcuts"]')!
      .click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(existingToken.token));

    // Toggle reveal shows plaintext.
    document.querySelector<HTMLButtonElement>('button[aria-label="Show token"]')!.click();
    await tick();
    expect(document.querySelector('code')?.textContent?.trim()).toBe(existingToken.token);

    // Revoke requires confirmation.
    document
      .querySelector<HTMLButtonElement>('button[aria-label="Revoke iPhone Shortcuts"]')!
      .click();
    await vi.waitFor(() => expect(document.body.textContent).toContain('Revoke iPhone Shortcuts?'));
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('button')];
    const confirm = buttons.find((button) => button.textContent?.trim() === 'Revoke')!;
    confirm.click();

    await vi.waitFor(() =>
      expect(deleteApiToken).toHaveBeenCalledWith('tok_01', expect.any(AbortSignal)),
    );
    await vi.waitFor(() => expect(document.body.textContent).toContain('No API tokens yet'));
  } finally {
    await unmount(component);
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});

it('validates names, reveals newly created tokens, and disables creation at the limit', async () => {
  const fullList: ApiToken[] = Array.from({ length: MAX_API_TOKENS - 1 }, (_, index) => ({
    uid: `tok_${index}`,
    name: `Client ${index + 1}`,
    token: `ldk_token_value_${String(index).padStart(20, '0')}`,
    createdAt: '2026-08-23T16:30:00Z',
  }));
  const created: ApiToken = {
    uid: 'tok_new',
    name: 'iPad',
    token: 'ldk_NEW_TOKEN_SECRET_VALUE_1234567890abcdef',
    createdAt: '2026-08-24T00:00:00Z',
  };
  vi.mocked(listApiTokens).mockResolvedValue(fullList);
  vi.mocked(createApiToken).mockResolvedValue(created);

  const component = mount(ApiTokenSettings, { target: document.body });
  try {
    await vi.waitFor(() => expect(document.querySelector('#api-token-name')).not.toBeNull());
    const form = document.querySelector('form')!;
    const input = document.querySelector<HTMLInputElement>('#api-token-name')!;

    // Empty name triggers validation error.
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await tick();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(createApiToken).not.toHaveBeenCalled();

    // Creating the 20th token reveals it immediately and hits the limit.
    input.value = 'iPad';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    await vi.waitFor(() => expect(document.body.textContent).toContain(created.token));
    expect(input.disabled).toBe(true);
    expect(document.body.textContent).toContain('20 / 20 tokens');
  } finally {
    await unmount(component);
  }
});
