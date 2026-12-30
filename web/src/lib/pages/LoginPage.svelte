<script lang="ts">
  import { getLocale } from '$lib/locale';

  import { onMount } from 'svelte';

  import { Button } from '$lib/components/ui/button';
  import * as Field from '$lib/components/ui/field';
  import { Input } from '$lib/components/ui/input';
  import { Spinner } from '$lib/components/ui/spinner';

  import type { SessionInfo } from '../api/types';

  const { t } = getLocale();

  let {
    onLogin,
  }: {
    onLogin: (username: string, password: string) => Promise<SessionInfo>;
  } = $props();

  let username = $state('');
  let password = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let usernameInput = $state<HTMLInputElement | null>(null);

  onMount(() => {
    if (window.matchMedia('(min-width: 768px) and (pointer: fine)').matches) usernameInput?.focus();
  });

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!username.trim() || !password) {
      error = $t('Enter your username and password.');
      return;
    }

    busy = true;
    error = null;
    try {
      await onLogin(username.trim(), password);
    } catch (cause) {
      error = $t.error(cause, 'Unable to sign in.');
    } finally {
      busy = false;
    }
  }
</script>

<main class="login-page">
  <div class="login-panel">
    <a
      class="flex items-center gap-2 text-sm font-semibold"
      href="/"
      aria-label={$t('Locus Desk home')}
    >
      <img src="/icons/logo.svg" width="28" height="28" alt="" />
      <span>Locus Desk</span>
    </a>
    <section aria-labelledby="login-title">
      <form class="login-form" onsubmit={submit}>
        <div>
          <h1 class="mb-1 text-lg font-semibold tracking-tight" id="login-title">{$t('Sign in')}</h1
          >
          <p class="mb-0 text-[13px] text-muted-foreground"
            >{$t('Access your personal workspace.')}</p
          >
        </div>

        <Field.Group>
          <Field.Field data-invalid={Boolean(error && !username.trim())}>
            <Field.Label for="login-username">{$t('Username')}</Field.Label>
            <Input
              aria-invalid={error && !username.trim() ? 'true' : undefined}
              autocomplete="username"
              bind:ref={usernameInput}
              disabled={busy}
              id="login-username"
              name="username"
              spellcheck={false}
              autocapitalize="none"
              bind:value={username}
            />
          </Field.Field>
          <Field.Field data-invalid={Boolean(error && !password)}>
            <Field.Label for="login-password">{$t('Password')}</Field.Label>
            <Input
              aria-invalid={error && !password ? 'true' : undefined}
              autocomplete="current-password"
              disabled={busy}
              id="login-password"
              name="password"
              type="password"
              bind:value={password}
            />
          </Field.Field>
        </Field.Group>

        {#if error}<Field.Error class="login-error">{error}</Field.Error>{/if}
        <Button class="login-button h-10 w-full" disabled={busy} type="submit">
          {#if busy}<Spinner data-icon="inline-start" />{/if}
          {busy ? $t('Signing in…') : $t('Sign in')}
        </Button>
      </form>
    </section>
  </div>
</main>

<style>
  .login-page {
    display: grid;
    height: 100%;
    overflow-y: auto;
    padding: 24px 16px;
    background: var(--background);
  }
  .login-panel {
    width: min(100%, 380px);
    margin: auto;
    padding: clamp(20px, 6vw, 32px);
    border: 1px solid var(--border);
    border-radius: 14px;
    background: var(--card);
    box-shadow: 0 12px 40px color-mix(in oklab, var(--foreground) 6%, transparent);
  }
  .login-panel > a {
    padding-bottom: 20px;
    margin-bottom: 22px;
    border-bottom: 1px solid var(--border);
  }
  .login-form {
    display: grid;
    gap: 20px;
  }
  .login-form :global(input) {
    height: 40px;
  }
  @media (max-width: 767px) {
    .login-form :global(input) {
      font-size: 16px;
    }
  }
</style>
