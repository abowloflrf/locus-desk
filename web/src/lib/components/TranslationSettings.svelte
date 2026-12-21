<script lang="ts">
  import { onMount, tick } from 'svelte';

  import { getLocale, type UiError } from '$lib/locale';
  import type { StaticMessageKey } from '$lib/messages';
  import {
    BASIC_NUMERIC_FIELDS,
    DEFAULT_TRANSLATION_SETTINGS,
    draftFromSettings,
    draftIsDirty,
    emptyTranslationDraft,
    getTranslationModels,
    getTranslationSettings,
    modelsRequestFromDraft,
    saveTranslationSettings,
    testTranslationSettings,
    validateTranslationDraft,
    type NumericFieldConfig,
    type TranslationDraft,
    type TranslationFieldName,
    type TranslationSettings,
    type TranslationSettingsInput,
  } from '../api/translation-settings';
  import StatusMessage from './StatusMessage.svelte';
  import { Button } from './ui/button';
  import * as Field from './ui/field';
  import { Input } from './ui/input';
  import { Spinner } from './ui/spinner';

  const { t } = getLocale();

  let values = $state<TranslationDraft>(emptyTranslationDraft());
  let saved = $state<TranslationSettings | null>(null);
  let loaded = $state(false);
  let loading = $state(true);
  let busy = $state(false);
  let testing = $state(false);
  let loadingModels = $state(false);
  let models = $state<string[]>([]);
  let modelsStatus = $state<string | null>(null);
  let failure = $state<UiError | null>(null);
  let success = $state(false);
  let testSeconds = $state<string | null>(null);
  let errors = $state<Partial<Record<TranslationFieldName, StaticMessageKey>>>({});
  let form = $state<HTMLFormElement>();
  const controller = new AbortController();
  const error = $derived(failure && $t.error(failure.cause, failure.fallback));
  const dirty = $derived(!saved || draftIsDirty(values, saved));

  onMount(() => {
    void load();
    return () => controller.abort();
  });

  async function load() {
    loading = true;
    failure = null;
    try {
      const current = await getTranslationSettings(controller.signal);
      saved = current;
      values = draftFromSettings(current ?? DEFAULT_TRANSLATION_SETTINGS);
      loaded = true;
    } catch (cause) {
      if (!controller.signal.aborted) {
        loaded = false;
        failure = { cause, fallback: 'Unable to load translation settings.' };
      }
    } finally {
      loading = false;
    }
  }

  function inputValue(event: Event): string {
    return (event.currentTarget as HTMLInputElement | HTMLTextAreaElement).value;
  }

  function validate(): TranslationSettingsInput | null {
    const result = validateTranslationDraft(values);
    errors = result.errors;
    if (!result.input) {
      void tick().then(() => {
        form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      });
    }
    return result.input;
  }

  function clearFeedback() {
    success = false;
    testSeconds = null;
    failure = null;
  }

  async function loadModels() {
    if (busy || testing || loadingModels) return;
    clearFeedback();
    const result = modelsRequestFromDraft(values);
    const nextErrors = { ...errors };
    delete nextErrors.baseUrl;
    delete nextErrors.apiKey;
    errors = { ...nextErrors, ...result.errors };
    if (!result.input) {
      await tick();
      form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    loadingModels = true;
    models = [];
    modelsStatus = null;
    try {
      const response = await getTranslationModels(result.input, controller.signal);
      if (controller.signal.aborted) return;
      models = response.models;
      modelsStatus = models.length
        ? $t('Loaded {count} models.', { count: models.length })
        : $t('No models returned.');
    } catch (cause) {
      if (!controller.signal.aborted) {
        failure = { cause, fallback: 'Unable to load translation models.' };
      }
    } finally {
      loadingModels = false;
    }
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (busy || testing) return;
    clearFeedback();
    const input = validate();
    if (!input) return;
    busy = true;
    try {
      const result = await saveTranslationSettings(input, controller.signal);
      if (controller.signal.aborted) return;
      saved = result;
      values = draftFromSettings(result);
      success = true;
    } catch (cause) {
      if (!controller.signal.aborted) {
        failure = { cause, fallback: 'Unable to save settings.' };
      }
    } finally {
      busy = false;
    }
  }

  async function testConnection() {
    if (busy || testing) return;
    clearFeedback();
    const input = validate();
    if (!input) return;
    testing = true;
    try {
      const result = await testTranslationSettings(input, controller.signal);
      if (!controller.signal.aborted) testSeconds = (result.latencyMs / 1000).toFixed(2);
    } catch (cause) {
      if (!controller.signal.aborted) {
        failure = { cause, fallback: 'Unable to test the model.' };
      }
    } finally {
      testing = false;
    }
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.defaultPrevented) return;
    const targetForm = event.target instanceof Element ? event.target.closest('form') : null;
    if (targetForm !== form) return;
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && dirty && !busy && !testing) {
      event.preventDefault();
      form?.requestSubmit();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#snippet textField(
  key: 'baseUrl' | 'model' | 'apiKey',
  id: string,
  label: StaticMessageKey,
  type: 'url' | 'text' | 'password',
  placeholder: string,
  hint: string | undefined,
  autocomplete: 'off' | 'new-password',
)}
  {@const fieldError = errors[key]}
  <Field.Field data-invalid={Boolean(fieldError)}>
    <Field.Label for={id}>{$t(label)}</Field.Label>
    <Input
      class="max-md:min-h-11"
      {id}
      {type}
      value={values[key]}
      oninput={(event) => {
        values[key] = inputValue(event);
        if (key === 'baseUrl') {
          models = [];
          modelsStatus = null;
        }
      }}
      disabled={busy || testing || loadingModels}
      {placeholder}
      {autocomplete}
      spellcheck={false}
      aria-invalid={Boolean(fieldError)}
      aria-describedby={fieldError ? `${id}-error` : hint ? `${id}-hint` : undefined}
    />
    {#if hint}
      <Field.Description id={`${id}-hint`}>{hint}</Field.Description>
    {/if}
    {#if fieldError}
      <Field.Error id={`${id}-error`}>{$t(fieldError)}</Field.Error>
    {/if}
  </Field.Field>
{/snippet}

{#snippet numericField(field: NumericFieldConfig)}
  {@const id = field.id}
  {@const fieldError = errors[field.key]}
  <Field.Field data-invalid={Boolean(fieldError)}>
    <Field.Label for={id}>{$t(field.label)}</Field.Label>
    <Input
      class="max-md:min-h-11"
      {id}
      type="number"
      inputmode={field.integer ? 'numeric' : 'decimal'}
      min={field.min}
      max={field.max}
      step={field.integer ? 1 : 0.01}
      value={values[field.key]}
      oninput={(event) => (values[field.key] = inputValue(event))}
      disabled={busy || testing}
      autocomplete="off"
      aria-invalid={Boolean(fieldError)}
      aria-describedby={fieldError ? `${id}-error` : undefined}
    />
    {#if fieldError}
      <Field.Error id={`${id}-error`}>{$t(fieldError)}</Field.Error>
    {/if}
  </Field.Field>
{/snippet}

<section class="mb-12 max-w-[560px]" aria-labelledby="translation-settings-title">
  <div class="mb-8">
    <h2 id="translation-settings-title" class="mb-2 text-base font-semibold">
      {$t('Translation model')}
    </h2>
    <p class="text-sm leading-6 text-muted-foreground">
      {$t(
        'Configure a separate OpenAI-compatible service for bilingual reading. When translation is on, passages and page context, including titles and URLs, are sent to it.',
      )}
    </p>
  </div>

  {#if loading}
    <p role="status" class="flex items-center gap-2 text-sm text-muted-foreground">
      <Spinner />
      {$t('Loading settings…')}
    </p>
  {:else if loaded}
    <form
      bind:this={form}
      onsubmit={save}
      oninput={clearFeedback}
      novalidate
      aria-busy={busy || testing}
    >
      <Field.Group class="gap-5">
        {@render textField(
          'baseUrl',
          'translation-base-url',
          'Base URL',
          'url',
          'http://127.0.0.1:8080/v1',
          $t('Appends /chat/completions.'),
          'off',
        )}
        <Field.Field data-invalid={Boolean(errors.model)}>
          <Field.Label for="translation-model">{$t('Model')}</Field.Label>
          <div class="flex gap-2">
            <Input
              class="max-md:min-h-11 min-w-0 flex-1"
              id="translation-model"
              type="text"
              list="translation-model-options"
              value={values.model}
              oninput={(event) => (values.model = inputValue(event))}
              disabled={busy || testing || loadingModels}
              placeholder={$t('Enter a model ID')}
              autocomplete="off"
              spellcheck={false}
              aria-invalid={Boolean(errors.model)}
              aria-describedby={errors.model ? 'translation-model-error' : 'translation-model-hint'}
            />
            <Button
              type="button"
              variant="outline"
              class="max-md:min-h-11 shrink-0"
              disabled={busy || testing || loadingModels}
              onclick={() => void loadModels()}
            >
              {#if loadingModels}<Spinner data-icon="inline-start" />{/if}{loadingModels
                ? $t('Loading models…')
                : $t('Load models')}
            </Button>
          </div>
          <datalist id="translation-model-options">
            {#each models as model (model)}
              <option value={model}></option>
            {/each}
          </datalist>
          <Field.Description id="translation-model-hint">
            {$t('Load models from the base URL or enter a custom model ID.')}
          </Field.Description>
          {#if modelsStatus}
            <p class="text-xs text-muted-foreground" role="status">{modelsStatus}</p>
          {/if}
          {#if errors.model}
            <Field.Error id="translation-model-error">{$t(errors.model)}</Field.Error>
          {/if}
        </Field.Field>
        {@render textField(
          'apiKey',
          'translation-api-key',
          'API key',
          'password',
          saved?.hasApiKey
            ? $t('Key saved · enter a new key to replace it')
            : $t('Enter your API key'),
          saved?.hasApiKey
            ? $t('Saved. Leave blank to keep it; changing the base URL requires a new key.')
            : $t('Optional. Stored on the server for this workspace.'),
          'new-password',
        )}

        <Field.Group class="grid gap-4 sm:grid-cols-2">
          {#each BASIC_NUMERIC_FIELDS as field (field.key)}
            {@render numericField(field)}
          {/each}
        </Field.Group>
      </Field.Group>

      <div class="mt-8 flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy || testing || !dirty}>
          {#if busy}<Spinner data-icon="inline-start" />{/if}{busy
            ? $t('Saving…')
            : $t('Save settings')}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy || testing}
          onclick={() => void testConnection()}
        >
          {#if testing}<Spinner data-icon="inline-start" />{/if}{testing
            ? $t('Testing…')
            : $t('Test connection')}
        </Button>
        <span class="text-xs text-muted-foreground" aria-live="polite"
          >{dirty ? $t('Unsaved changes') : ''}</span
        >
      </div>
      <p class="mt-3 text-xs leading-5 text-muted-foreground">
        {$t('Uses the current draft and a small amount of API credit. Does not save changes.')}
      </p>
    </form>
  {/if}

  {#if error}<StatusMessage tone="error">{error}</StatusMessage>{/if}
  {#if !loading && !loaded}
    <Button variant="outline" onclick={() => void load()}>{$t('Try again')}</Button>
  {/if}
  {#if testing}
    <p class="mt-3 text-sm text-muted-foreground" role="status">
      {$t('Waiting for the model…')}
    </p>
  {/if}
  {#if testSeconds !== null}
    <StatusMessage tone="success">
      {$t('Connection successful. Model responded in {seconds} s.', { seconds: testSeconds })}
    </StatusMessage>
  {/if}
  {#if success}<StatusMessage tone="success">{$t('Settings saved.')}</StatusMessage>{/if}
</section>
