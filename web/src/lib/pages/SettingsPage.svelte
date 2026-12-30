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
  import type { SessionInfo } from '../api/types';

  let {
    onLogout,
    session,
  }: {
    onLogout?: () => void | Promise<void>;
    session?: SessionInfo;
  } = $props();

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
  let tabList = $state<HTMLElement | null>(null);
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

  $effect(() => {
    const list = tabList;
    if (!list || typeof IntersectionObserver === 'undefined') return;
    if (typeof CSS !== 'undefined' && CSS.supports?.('animation-timeline', 'scroll()')) return;
    const first = list.firstElementChild;
    const last = list.lastElementChild;
    if (!first || !last) return;

    // Fallback edge-fade hints when scroll-driven animations are unavailable.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, intersectionRatio } of entries) {
          list.classList.toggle(
            target === first ? 'more-start' : 'more-end',
            intersectionRatio < 1,
          );
        }
      },
      { root: list, threshold: 1, rootMargin: '1px' },
    );
    observer.observe(first);
    observer.observe(last);
    return () => {
      observer.disconnect();
      list.classList.remove('more-start', 'more-end');
    };
  });

  $effect(() => {
    const current = active;
    if (!tabList || !current) return;
    const selected = tabList.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    selected?.scrollIntoView?.({
      block: 'nearest',
      inline: 'nearest',
      container: 'nearest',
    } as ScrollIntoViewOptions);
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
  <Tabs.Root bind:value={active} class="settings-tabs">
    <Tabs.List bind:ref={tabList} aria-label={$t('Settings')} class="settings-list">
      {#each tabs as [value, label] (value)}
        <Tabs.Trigger {value} class="settings-tab">
          {$t(label)}
        </Tabs.Trigger>
      {/each}
    </Tabs.List>
    <Tabs.Content value="general"><GeneralSettings {onLogout} {session} /></Tabs.Content>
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
            <Field.Field orientation="horizontal" class="items-start gap-2.5 border-t pt-5">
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

<style>
  .settings-page :global(.settings-tabs) {
    max-width: 680px;
    margin-inline: auto;
    container-type: inline-size;
  }
  .settings-page :global(.settings-list) {
    display: flex;
    flex-wrap: nowrap;
    gap: 4px;
    margin-bottom: 22px;
    overflow-x: auto;
    scrollbar-width: none;
    scroll-snap-type: inline proximity;
    border-bottom: 1px solid var(--border);
    --fade-size: 2.5rem;
    --fade-dir: right;
    --fade-start-pos: 0;
    --fade-end-pos: 100%;
    scroll-padding-inline: var(--fade-size);
    mask:
      linear-gradient(black, black) no-clip subtract,
      linear-gradient(to var(--fade-dir), black, transparent) var(--fade-start-pos) 0 /
        var(--tab-fade-start) 100% no-repeat no-clip,
      linear-gradient(to var(--fade-dir), transparent, black) var(--fade-end-pos) 0 /
        var(--tab-fade-end) 100% no-repeat no-clip;
    animation:
      tab-reveal-fade-start linear both,
      tab-hide-fade-end linear both;
    animation-timeline: scroll(self inline);
    animation-range:
      0 var(--fade-size),
      calc(100% - var(--fade-size)) 100%;
  }
  .settings-page :global(.settings-list::-webkit-scrollbar) {
    display: none;
  }
  .settings-page :global(.settings-list:dir(rtl)) {
    --fade-dir: left;
    --fade-start-pos: 100%;
    --fade-end-pos: 0;
  }
  @supports not (animation-timeline: scroll()) {
    .settings-page :global(.settings-list) {
      animation: none;
      transition:
        --tab-fade-start 0.2s,
        --tab-fade-end 0.2s;
    }
    .settings-page :global(.settings-list.more-start) {
      --tab-fade-start: var(--fade-size);
    }
    .settings-page :global(.settings-list.more-end) {
      --tab-fade-end: var(--fade-size);
    }
  }
  .settings-page :global(.settings-tab) {
    position: relative;
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    padding: 9px 12px;
    font-size: 13px;
    font-weight: 500;
    white-space: nowrap;
    color: var(--muted-foreground);
    scroll-snap-align: start;
  }
  .settings-page :global(.settings-tab:hover),
  .settings-page :global(.settings-tab[aria-selected='true']) {
    color: var(--foreground);
  }
  .settings-page :global(.settings-tab[aria-selected='true']::after) {
    content: '';
    position: absolute;
    inset: auto 0 0;
    border-block-end: 2px solid var(--primary);
  }
  .settings-page :global(.settings-tab:focus-visible) {
    outline: 2px solid var(--ring);
    outline-offset: -2px;
  }
  @container (width < 490px) {
    .settings-page :global(.settings-tab) {
      padding-inline: 10px;
      min-height: 42px;
    }
  }
</style>
