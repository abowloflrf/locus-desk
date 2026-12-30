<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import Eye from '@lucide/svelte/icons/eye';
  import EyeOff from '@lucide/svelte/icons/eye-off';
  import KeyRound from '@lucide/svelte/icons/key-round';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { onMount, tick } from 'svelte';
  import {
    MAX_API_TOKENS,
    createApiToken,
    deleteApiToken,
    listApiTokens,
    type ApiToken,
  } from '../api/tokens';
  import { getLocale, type UiError } from '../locale';
  import type { StaticMessageKey } from '../messages';
  import { copyTextToClipboard } from '../utils/clipboard';
  import ConfirmDialog from './ConfirmDialog.svelte';
  import StatusMessage from './StatusMessage.svelte';
  import { Button } from './ui/button';
  import * as Empty from './ui/empty';
  import * as Field from './ui/field';
  import { Input } from './ui/input';
  import { Spinner } from './ui/spinner';

  const { language, t } = getLocale();

  let tokens = $state<ApiToken[] | null>(null);
  let loading = $state(true);
  let creating = $state(false);
  let name = $state('');
  let nameError = $state<StaticMessageKey | null>(null);
  let failure = $state<UiError | null>(null);
  let notice = $state<StaticMessageKey | null>(null);
  let revealed = $state<Record<string, boolean>>({});
  let copiedUid = $state<string | null>(null);
  let pendingRevoke = $state<ApiToken | null>(null);
  let revoking = $state(false);
  let revokeFailure = $state<UiError | null>(null);
  let nameInput = $state<HTMLInputElement | null>(null);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;

  const controller = new AbortController();
  const error = $derived(failure && $t.error(failure.cause, failure.fallback));
  const revokeError = $derived(
    revokeFailure ? $t.error(revokeFailure.cause, revokeFailure.fallback) : null,
  );
  const atLimit = $derived((tokens?.length ?? 0) >= MAX_API_TOKENS);

  onMount(() => {
    void load();
    return () => {
      controller.abort();
      if (copyTimer) clearTimeout(copyTimer);
    };
  });

  async function load() {
    loading = true;
    failure = null;
    try {
      tokens = await listApiTokens(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) {
        failure = { cause, fallback: 'Unable to load API tokens.' };
      }
    } finally {
      loading = false;
    }
  }

  function maskToken(value: string): string {
    if (value.length <= 12) return '••••••••••••';
    return `${value.slice(0, 8)}••••••••••••${value.slice(-4)}`;
  }

  function formatCreatedAt(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat($language, { dateStyle: 'medium' }).format(date);
  }

  async function handleCreate(event: SubmitEvent) {
    event.preventDefault();
    if (creating || atLimit) return;
    nameError = null;
    failure = null;
    notice = null;

    const trimmed = name.trim();
    if (!trimmed || [...trimmed].length > 64 || /[\x00-\x1f\x7f-\x9f]/.test(trimmed)) {
      nameError = 'Enter a token name of 1 to 64 characters without control characters.';
      await tick();
      nameInput?.focus();
      return;
    }

    creating = true;
    try {
      const created = await createApiToken(trimmed, controller.signal);
      tokens = [created, ...(tokens ?? [])];
      revealed = { ...revealed, [created.uid]: true };
      name = '';
      notice = 'API token created.';
    } catch (cause) {
      if (!controller.signal.aborted) {
        failure = { cause, fallback: 'Unable to create API token.' };
      }
    } finally {
      creating = false;
    }
  }

  function toggleReveal(uid: string) {
    revealed = { ...revealed, [uid]: !revealed[uid] };
  }

  async function handleCopy(item: ApiToken) {
    failure = null;
    const ok = await copyTextToClipboard(item.token);
    if (controller.signal.aborted) return;
    if (!ok) {
      failure = { cause: null, fallback: 'Copy failed' };
      return;
    }
    copiedUid = item.uid;
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copiedUid = null;
    }, 2000);
  }

  async function confirmRevoke() {
    if (!pendingRevoke || revoking) return;
    const target = pendingRevoke;
    revoking = true;
    revokeFailure = null;
    notice = null;
    try {
      await deleteApiToken(target.uid, controller.signal);
      tokens = (tokens ?? []).filter((item) => item.uid !== target.uid);
      const nextRevealed = { ...revealed };
      delete nextRevealed[target.uid];
      revealed = nextRevealed;
      pendingRevoke = null;
      notice = 'API token revoked.';
    } catch (cause) {
      if (!controller.signal.aborted) {
        revokeFailure = { cause, fallback: 'Unable to revoke API token.' };
      }
    } finally {
      revoking = false;
    }
  }
</script>

<div class="flex flex-col gap-5">
  <p class="text-[13px] leading-5 text-muted-foreground">
    {$t(
      'Use personal API tokens for iOS Shortcuts, browser extensions, or scripts. Tokens cannot access Settings or manage other tokens.',
    )}
  </p>

  {#if loading}
    <p role="status" class="flex items-center gap-2 text-sm text-muted-foreground">
      <Spinner />
      {$t('Loading API tokens…')}
    </p>
  {:else if tokens === null}
    {#if error}<StatusMessage tone="error">{error}</StatusMessage>{/if}
    <div>
      <Button variant="outline" onclick={() => void load()}>{$t('Try again')}</Button>
    </div>
  {:else}
    <form onsubmit={handleCreate} novalidate aria-busy={creating}>
      <Field.Group>
        <Field.Field data-invalid={Boolean(nameError)}>
          <div class="flex items-baseline justify-between gap-2">
            <Field.Label for="api-token-name">{$t('Token name')}</Field.Label>
            <span class="text-xs text-muted-foreground">
              {$t('{count} / {max} tokens', { count: tokens.length, max: MAX_API_TOKENS })}
            </span>
          </div>
          <div class="flex gap-2">
            <Input
              id="api-token-name"
              bind:ref={nameInput}
              bind:value={name}
              disabled={creating || atLimit}
              placeholder={$t('e.g. iPhone Shortcuts')}
              maxlength={64}
              autocomplete="off"
              aria-invalid={Boolean(nameError)}
              aria-describedby={nameError ? 'api-token-name-error' : undefined}
              oninput={() => {
                nameError = null;
                failure = null;
                notice = null;
              }}
            />
            <Button type="submit" disabled={creating || atLimit}>
              {#if creating}<Spinner data-icon="inline-start" />{/if}
              {$t('Create')}
            </Button>
          </div>
          {#if nameError}
            <Field.Error id="api-token-name-error">{$t(nameError)}</Field.Error>
          {:else if atLimit}
            <Field.Description>{$t('You can create at most 20 API tokens.')}</Field.Description>
          {/if}
        </Field.Field>
      </Field.Group>
    </form>

    {#if error}<StatusMessage tone="error">{error}</StatusMessage>{/if}
    {#if notice}<StatusMessage tone="success">{$t(notice)}</StatusMessage>{/if}

    {#if tokens.length === 0}
      <Empty.Root class="border">
        <Empty.Header>
          <Empty.Media variant="icon">
            <KeyRound aria-hidden="true" />
          </Empty.Media>
          <Empty.Title>{$t('No API tokens yet')}</Empty.Title>
          <Empty.Description>
            {$t('Create a token to connect iOS Shortcuts or external clients.')}
          </Empty.Description>
        </Empty.Header>
      </Empty.Root>
    {:else}
      <ul class="token-list" aria-label={$t('API tokens')}>
        {#each tokens as item (item.uid)}
          <li class="token-row">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="truncate text-sm font-medium text-foreground">{item.name}</span>
              <span class="shrink-0 text-xs text-muted-foreground">
                {$t('Created {date}', { date: formatCreatedAt(item.createdAt) })}
              </span>
            </div>
            <div class="flex items-center gap-2">
              <code
                class="min-w-0 flex-1 break-all rounded-md bg-muted px-2.5 py-1.5 font-mono text-xs text-foreground select-all"
              >
                {revealed[item.uid] ? item.token : maskToken(item.token)}
              </code>
              <div class="flex shrink-0 items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onclick={() => toggleReveal(item.uid)}
                  aria-label={revealed[item.uid] ? $t('Hide token') : $t('Show token')}
                  aria-pressed={Boolean(revealed[item.uid])}
                >
                  {#if revealed[item.uid]}
                    <EyeOff aria-hidden="true" />
                  {:else}
                    <Eye aria-hidden="true" />
                  {/if}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onclick={() => void handleCopy(item)}
                  aria-label={$t('Copy token for {name}', { name: item.name })}
                >
                  {#if copiedUid === item.uid}
                    <Check data-icon="inline-start" aria-hidden="true" />
                    {$t('Copied')}
                  {:else}
                    <Copy data-icon="inline-start" aria-hidden="true" />
                    {$t('Copy')}
                  {/if}
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onclick={() => {
                    revokeFailure = null;
                    pendingRevoke = item;
                  }}
                  aria-label={$t('Revoke {name}', { name: item.name })}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </div>
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</div>

<ConfirmDialog
  open={pendingRevoke !== null}
  title={pendingRevoke ? $t('Revoke {name}?', { name: pendingRevoke.name }) : ''}
  message={$t('Any shortcut or client using this token will stop working immediately.')}
  confirmLabel={$t('Revoke')}
  busy={revoking}
  error={revokeError}
  onConfirm={confirmRevoke}
  onCancel={() => {
    pendingRevoke = null;
    revokeFailure = null;
  }}
/>

<style>
  .token-row {
    display: grid;
    gap: 10px;
    padding-block: 16px;
    border-top: 1px solid var(--border);
  }
  .token-row > div {
    min-width: 0;
  }
</style>
