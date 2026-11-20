<script lang="ts">
  import { onMount } from 'svelte';
  import { createLanguagePreference, getLocale, type UiError } from '../locale';
  import * as Field from './ui/field';
  import * as ToggleGroup from './ui/toggle-group';
  import { Button } from './ui/button';
  import { Spinner } from './ui/spinner';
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
</script>

<section class="mb-12 max-w-[560px]" aria-labelledby="general-settings-title">
  <h2 id="general-settings-title" class="mb-6 text-base font-semibold">{$t('General')}</h2>
  {#if loading || (!$preference && !error)}
    <p role="status" class="flex items-center gap-2 text-sm text-muted-foreground">
      <Spinner />
      {$t('Loading language…')}
    </p>
  {:else if $preference}
    <Field.Group>
      <Field.Field data-invalid={Boolean(error)}>
        <Field.Title id="language-label">{$t('Language')}</Field.Title>
        <ToggleGroup.Root
          type="single"
          bind:value={() => $preference ?? '', (value) => void changeLanguage(value)}
          aria-disabled={$saving}
          variant="segmented"
          spacing={2}
          aria-labelledby="language-label"
          aria-describedby={error ? 'language-description language-error' : 'language-description'}
          aria-invalid={Boolean(error)}
        >
          <ToggleGroup.Item value="zh-CN" class="min-h-11" lang="zh-CN">简体中文</ToggleGroup.Item>
          <ToggleGroup.Item value="en" class="min-h-11" lang="en">English</ToggleGroup.Item>
        </ToggleGroup.Root>
        <Field.Description id="language-description">
          {$t(
            'Used for the interface and new AI summaries. Regenerate existing summaries to change their language.',
          )}
        </Field.Description>
        {#if error}<Field.Error id="language-error" role="alert">{error}</Field.Error>{/if}
      </Field.Field>
    </Field.Group>
  {:else if error}
    <StatusMessage tone="error">{error}</StatusMessage>
    <Button variant="outline" onclick={() => void load()}>{$t('Retry language settings')}</Button>
  {/if}
  {#if $saving}<p role="status" class="mt-3 text-sm text-muted-foreground"
      >{$t('Saving language…')}</p
    >{/if}
  {#if saved}<StatusMessage tone="success">{$t('Language saved.')}</StatusMessage>{/if}
</section>
