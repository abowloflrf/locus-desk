<script lang="ts">
  import { getLocale, type UiError } from '$lib/locale';

  import { onMount, tick } from 'svelte';
  import { Tabs } from 'bits-ui';
  import ApiTokenSettings from '../components/ApiTokenSettings.svelte';
  import ModelActions from '../components/ModelActions.svelte';
  import ProviderFields from '../components/ProviderFields.svelte';
  import GeneralSettings from '../components/GeneralSettings.svelte';
  import { Button } from '$lib/components/ui/button';
  import { Checkbox } from '$lib/components/ui/checkbox';
  import * as Field from '$lib/components/ui/field';
  import { Input } from '$lib/components/ui/input';
  import { Spinner } from '$lib/components/ui/spinner';
  import StatusMessage from '../components/StatusMessage.svelte';
  import TranslationSettings from '../components/TranslationSettings.svelte';
  import type { StaticMessageKey } from '$lib/messages';
  import { getAiSettings, saveAiSettings, testAiSettings, type AiSettings } from '../api/settings';

  const { t } = getLocale();

  const tabs = [
    ['general', 'General'],
    ['summary', 'Summary model'],
    ['translation', 'Translation model'],
    ['tokens', 'API tokens'],
  ] as const;
  let active = $state('general');
  let saved = $state<AiSettings | null>(null);
  let baseUrl = $state('');
  let model = $state('');
  let apiKey = $state('');
  let autoSummarize = $state(false);
  let loading = $state(true);
  let busy = $state(false);
  let testing = $state(false);
  let testSeconds = $state<string | null>(null);
  let failure = $state<UiError | null>(null);
  const error = $derived(failure && $t.error(failure.cause, failure.fallback));
  let success = $state(false);
  let errors = $state<Record<string, StaticMessageKey>>({});
  let form = $state<HTMLFormElement>();
  const controller = new AbortController();
  let dirty = $derived(
    saved !== null &&
      (baseUrl !== saved.baseUrl ||
        model !== saved.model ||
        apiKey !== '' ||
        autoSummarize !== Boolean(saved.autoSummarize)),
  );

  onMount(() => {
    void load();
    return () => controller.abort();
  });

  async function load() {
    loading = true;
    failure = null;
    try {
      saved = await getAiSettings(controller.signal);
      baseUrl = saved.baseUrl;
      model = saved.model;
      autoSummarize = Boolean(saved.autoSummarize);
    } catch (cause) {
      if (!controller.signal.aborted) failure = { cause, fallback: 'Unable to load settings.' };
    } finally {
      loading = false;
    }
  }

  async function validate(): Promise<boolean> {
    errors = {};
    failure = null;
    success = false;
    try {
      const url = new URL(baseUrl.trim());
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        !url.hostname ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        baseUrl.trim().length > 2048
      )
        throw new Error();
    } catch {
      errors.baseUrl =
        'Enter an HTTP or HTTPS URL without credentials, query parameters, or fragments.';
    }
    if (
      !model.trim() ||
      new TextEncoder().encode(model.trim()).length > 200 ||
      /[\x00-\x1f\x7f-\x9f]/.test(model)
    )
      errors.model = 'Enter a model name of up to 200 bytes without control characters.';
    if (
      new TextEncoder().encode(apiKey.trim()).length > 8192 ||
      /[\x00-\x1f\x7f-\x9f]/.test(apiKey.trim())
    )
      errors.apiKey = 'Enter a valid API key without control characters.';
    if (Object.keys(errors).length) {
      await tick();
      form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return false;
    }
    return true;
  }

  function payload() {
    return {
      baseUrl: baseUrl.trim(),
      model: model.trim(),
      ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      autoSummarize,
    };
  }

  async function testConnection() {
    if (busy || testing || !saved || !(await validate())) return;
    testSeconds = null;
    testing = true;
    try {
      const result = await testAiSettings(payload(), controller.signal);
      testSeconds = (result.elapsedMs / 1000).toFixed(2);
    } catch (cause) {
      if (!controller.signal.aborted) failure = { cause, fallback: 'Unable to test the model.' };
    } finally {
      testing = false;
    }
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (busy || testing || !saved || !(await validate())) return;
    busy = true;
    try {
      saved = await saveAiSettings(payload(), controller.signal);
      baseUrl = saved.baseUrl;
      model = saved.model;
      autoSummarize = Boolean(saved.autoSummarize);
      apiKey = '';
      success = true;
    } catch (cause) {
      if (!controller.signal.aborted) failure = { cause, fallback: 'Unable to save settings.' };
    } finally {
      busy = false;
    }
  }

  function handleKeydown(event: KeyboardEvent) {
    const targetForm = event.target instanceof Element ? event.target.closest('form') : null;
    if (
      active === 'summary' &&
      !event.defaultPrevented &&
      !(targetForm && targetForm !== form) &&
      (event.ctrlKey || event.metaKey) &&
      event.key === 'Enter' &&
      dirty &&
      !busy &&
      !testing
    ) {
      event.preventDefault();
      form?.requestSubmit();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="page settings-page">
  <header class="page-header">
    <h1 class="max-md:sr-only">{$t('Settings')}</h1>
  </header>
  <Tabs.Root bind:value={active} class="max-w-[640px]">
    <Tabs.List aria-label={$t('Settings')} class="mb-4 flex gap-4 overflow-x-auto border-b">
      {#each tabs as [value, label] (value)}
        <Tabs.Trigger
          {value}
          class="-mb-px shrink-0 whitespace-nowrap border-b-2 border-transparent py-2 text-[13px] font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=active]:border-foreground data-[state=active]:text-foreground"
        >
          {$t(label)}
        </Tabs.Trigger>
      {/each}
    </Tabs.List>
    <Tabs.Content value="general"><GeneralSettings /></Tabs.Content>
    <Tabs.Content value="summary">
      <p class="mb-4 text-[13px] leading-5 text-muted-foreground">
        {$t('Configure an OpenAI-compatible provider for article summaries in Library.')}
      </p>
      {#if loading}
        <p role="status" class="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner />
          {$t('Loading settings…')}
        </p>
      {:else if saved}
        <form
          bind:this={form}
          onsubmit={save}
          oninput={() => {
            success = false;
            testSeconds = null;
            failure = null;
          }}
          novalidate
          aria-busy={busy || testing}
        >
          <Field.Group>
            <ProviderFields
              prefix="ai"
              bind:baseUrl
              bind:apiKey
              {saved}
              {errors}
              disabled={busy || testing}
            />
            <Field.Field data-invalid={Boolean(errors.model)}>
              <Field.Label for="ai-model">{$t('Model')}</Field.Label>
              <Input
                id="ai-model"
                bind:value={model}
                disabled={busy || testing}
                placeholder={$t('Enter a model ID')}
                autocomplete="off"
                spellcheck={false}
                aria-invalid={Boolean(errors.model)}
                aria-describedby={errors.model ? 'ai-model-error' : undefined}
              />
              {#if errors.model}<Field.Error id="ai-model-error">{$t(errors.model)}</Field.Error
                >{/if}
            </Field.Field>
            <Field.Field orientation="horizontal" class="items-start gap-2.5">
              <Checkbox
                id="ai-auto-summarize"
                class="mt-0.5"
                bind:checked={autoSummarize}
                disabled={busy || testing}
                onCheckedChange={() => {
                  success = false;
                  failure = null;
                }}
              />
              <div class="flex flex-col gap-1">
                <Field.Label for="ai-auto-summarize"
                  >{$t('Auto-summarize new articles')}</Field.Label
                >
                <Field.Description>
                  {$t(
                    'Automatically summarize newly saved articles after extraction and push a notification when enabled.',
                  )}
                </Field.Description>
              </div>
            </Field.Field>
          </Field.Group>
          <ModelActions {busy} {testing} {dirty} {testConnection} />
        </form>
      {/if}
      {#if error}<StatusMessage tone="error">{error}</StatusMessage>{/if}
      {#if !loading && !saved}<Button variant="outline" onclick={() => void load()}
          >{$t('Try again')}</Button
        >{/if}
      {#if testing}<p class="mt-3 text-sm text-muted-foreground" role="status">
          {$t('Waiting for the model…')}
        </p>{/if}
      {#if testSeconds !== null}<StatusMessage tone="success"
          >{$t('Connection successful. Model responded in {seconds} s.', {
            seconds: testSeconds,
          })}</StatusMessage
        >{/if}
      {#if success}<StatusMessage tone="success">{$t('Settings saved.')}</StatusMessage>{/if}
    </Tabs.Content>
    <Tabs.Content value="translation"><TranslationSettings /></Tabs.Content>
    <Tabs.Content value="tokens"><ApiTokenSettings /></Tabs.Content>
  </Tabs.Root>
</div>
