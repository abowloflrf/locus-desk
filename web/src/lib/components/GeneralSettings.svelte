<script lang="ts">
  import Monitor from '@lucide/svelte/icons/monitor';
  import Moon from '@lucide/svelte/icons/moon';
  import Sun from '@lucide/svelte/icons/sun';
  import { onMount } from 'svelte';
  import { createLanguagePreference, getLocale, type UiError } from '../locale';
  import { theme, type ThemePreference } from '../theme';
  import * as Field from './ui/field';
  import * as ToggleGroup from './ui/toggle-group';
  import { Button } from './ui/button';
  import { Spinner } from './ui/spinner';
  import PushNotificationSettings from './PushNotificationSettings.svelte';
  import StatusMessage from './StatusMessage.svelte';

  const locale = getLocale(createLanguagePreference);
  const { preference, saving, t } = locale;
  let loading = $state(false);
  let failure = $state<UiError | null>(null);
  let error = $derived(failure && $t.error(failure.cause, failure.fallback));
  let saved = $state(false);

  onMount(() => {
    if (!$preference) void load();
  });

  async function load() {
    loading = true;
    failure = null;
    try {
      await locale.load();
    } catch (cause) {
      failure = { cause, fallback: 'Unable to load language settings.' };
    } finally {
      loading = false;
    }
  }

  async function changeLanguage(value: string) {
    if ($saving || value === $preference || (value !== 'en' && value !== 'zh-CN')) return;
    failure = null;
    saved = false;
    try {
      await locale.save(value);
      saved = true;
    } catch (cause) {
      failure = { cause, fallback: 'Unable to save language.' };
    }
  }

  function changeTheme(value: string) {
    if (value !== 'system' && value !== 'light' && value !== 'dark') return;
    theme.setPreference(value as ThemePreference);
  }
</script>

<div class="flex flex-col gap-4">
  <Field.Group>
    <Field.Field class="sm:grid sm:grid-cols-[1fr_auto] sm:items-center sm:gap-x-6">
      <Field.Title id="appearance-label">{$t('Appearance')}</Field.Title>
      <ToggleGroup.Root
        type="single"
        size="sm"
        class="sm:col-start-2 sm:row-span-2 sm:row-start-1"
        bind:value={() => $theme.preference, changeTheme}
        variant="segmented"
        spacing={1}
        aria-labelledby="appearance-label"
        aria-describedby="appearance-description"
      >
        <ToggleGroup.Item value="system" class="gap-1.5">
          <Monitor aria-hidden="true" />
          {$t('System')}
        </ToggleGroup.Item>
        <ToggleGroup.Item value="light" class="gap-1.5">
          <Sun aria-hidden="true" />
          {$t('Light')}
        </ToggleGroup.Item>
        <ToggleGroup.Item value="dark" class="gap-1.5">
          <Moon aria-hidden="true" />
          {$t('Dark')}
        </ToggleGroup.Item>
      </ToggleGroup.Root>
      <Field.Description id="appearance-description">
        {$theme.preference === 'system'
          ? $t('Matches your system preference (currently {mode}).', {
              mode: $t($theme.system === 'dark' ? 'Dark' : 'Light'),
            })
          : $t('Stored locally on this device.')}
      </Field.Description>
    </Field.Field>

    {#if loading || (!$preference && !error)}
      <p role="status" class="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner />
        {$t('Loading language…')}
      </p>
    {:else if $preference}
      <Field.Field
        class="sm:grid sm:grid-cols-[1fr_auto] sm:items-center sm:gap-x-6"
        data-invalid={Boolean(error)}
      >
        <Field.Title id="language-label">{$t('Language')}</Field.Title>
        <ToggleGroup.Root
          type="single"
          size="sm"
          class="sm:col-start-2 sm:row-span-2 sm:row-start-1"
          bind:value={() => $preference ?? '', (value) => void changeLanguage(value)}
          aria-disabled={$saving}
          variant="segmented"
          spacing={1}
          aria-labelledby="language-label"
          aria-describedby={error ? 'language-description language-error' : 'language-description'}
          aria-invalid={Boolean(error)}
        >
          <ToggleGroup.Item value="zh-CN" lang="zh-CN">简体中文</ToggleGroup.Item>
          <ToggleGroup.Item value="en" lang="en">English</ToggleGroup.Item>
        </ToggleGroup.Root>
        <Field.Description id="language-description">
          {$t(
            'Used for the interface and new AI summaries. Regenerate existing summaries to change their language.',
          )}
        </Field.Description>
        {#if error}<Field.Error id="language-error" role="alert">{error}</Field.Error>{/if}
      </Field.Field>
    {:else if error}
      <StatusMessage tone="error">{error}</StatusMessage>
      <Button variant="outline" onclick={() => void load()}>{$t('Retry language settings')}</Button>
    {/if}

    <PushNotificationSettings />
  </Field.Group>

  {#if $saving}<p role="status" class="text-sm text-muted-foreground">{$t('Saving language…')}</p
    >{/if}
  {#if saved}<StatusMessage tone="success">{$t('Language saved.')}</StatusMessage>{/if}
</div>
