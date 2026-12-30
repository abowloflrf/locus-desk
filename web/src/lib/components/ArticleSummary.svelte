<script lang="ts">
  import { getLocale } from '$lib/locale';

  import { onMount } from 'svelte';
  import { createSummaryReveal } from '../summary-markdown';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronUp from '@lucide/svelte/icons/chevron-up';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import { getArticleSummary, generateArticleSummary, type ArticleSummary } from '../api/summaries';
  import { Button } from './ui/button';
  import { Spinner } from './ui/spinner';
  import StatusMessage from './StatusMessage.svelte';

  const { t } = getLocale();

  let { uid, contentVersion }: { uid: string; contentVersion: number } = $props();
  const id = $props.id();
  const controller = new AbortController();
  let summary = $state<ArticleSummary | null>(null);
  let loading = $state(true);
  let loaded = $state(false);
  let generating = $state(false);
  let expanded = $state(false);
  let error = $state('');
  let status = $state('');
  let revealProgress = $state<number | null>(null);
  const rendered = $derived(createSummaryReveal(summary?.content ?? ''));
  const visibleHtml = $derived(
    revealProgress === null ? rendered.html : rendered.frame(revealProgress),
  );
  let revealing = $state(false);
  let animationFrame = 0;

  function reveal() {
    cancelAnimationFrame(animationFrame);
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      revealProgress = null;
      status = $t('AI summary generated.');
      return;
    }
    const duration = Math.min(2200, Math.max(220, rendered.textLength * 4));
    const started = performance.now();
    revealing = true;
    revealProgress = 0;
    function frame(now: number) {
      const progress = Math.max(0, Math.min(1, (now - started) / duration));
      revealProgress = progress;
      if (progress < 1) {
        animationFrame = requestAnimationFrame(frame);
      } else {
        revealing = false;
        revealProgress = null;
        status = $t('AI summary generated.');
      }
    }
    animationFrame = requestAnimationFrame(frame);
  }

  onMount(() => {
    void load();
    return () => {
      controller.abort();
      cancelAnimationFrame(animationFrame);
    };
  });

  async function load() {
    loading = true;
    error = '';
    try {
      summary = await getArticleSummary(uid, controller.signal);
      loaded = true;
    } catch (cause) {
      if (!controller.signal.aborted) {
        error = $t.error(cause, 'Unable to load the AI summary.');
        expanded = true;
      }
    } finally {
      loading = false;
    }
  }

  async function generate() {
    if (generating || revealing || !loaded) return;
    generating = true;
    expanded = true;
    error = '';
    status = '';
    try {
      const result = await generateArticleSummary(uid, controller.signal);
      if (controller.signal.aborted) return;
      summary = result;
      reveal();
    } catch (cause) {
      if (!controller.signal.aborted) error = $t.error(cause, 'Unable to generate a summary.');
    } finally {
      generating = false;
    }
  }
</script>

{#if summary === null && loaded && !loading && !generating && !error}
  <aside class="ai-summary ai-summary-compact" aria-labelledby={`${id}-title`}>
    <div class="summary-label">
      <Sparkles size={15} aria-hidden="true" />
      <h2 id={`${id}-title`}>{$t('AI summary')}</h2>
    </div>
    <Button variant="outline" size="sm" onclick={() => void generate()}>
      {$t('Generate summary')}
    </Button>
    <span role="status" class="sr-only">{status}</span>
  </aside>
{:else}
  <aside class="ai-summary" aria-labelledby={`${id}-title`}>
    <details class="summary-disclosure" bind:open={expanded}>
      <summary
        class="summary-header"
        title={expanded ? $t('Collapse AI summary') : $t('Expand AI summary')}
      >
        <div class="summary-label">
          <Sparkles size={16} aria-hidden="true" />
          <h2 id={`${id}-title`}>{$t('AI summary')}</h2>
          {#if summary}<span class="summary-language" lang={summary.language}
              >{summary.language === 'zh-CN' ? '简体中文' : 'English'}</span
            >{/if}
        </div>
        <span class="summary-chevron" aria-hidden="true">
          {#if expanded}<ChevronUp size={16} />{:else}<ChevronDown size={16} />{/if}
        </span>
      </summary>
      <div id={`${id}-body`} class="summary-body">
        <p class="summary-description"
          >{$t('AI-generated overview · separate from the original article')}</p
        >
        {#if summary}
          {#if summary.contentVersion !== contentVersion}
            <StatusMessage tone="warning"
              >{$t(
                'The article has changed. Regenerate to summarize the current version.',
              )}</StatusMessage
            >
          {/if}
          <div class="summary-text" lang={summary.language}>
            <div class="summary-markdown" aria-hidden={revealing ? 'true' : undefined}>
              {@html visibleHtml}
            </div>
            {#if revealing}<div class="sr-only select-none">{@html rendered.html}</div>{/if}
          </div>
        {:else if !loading && loaded}
          <p class="summary-description">
            {$t('Generate a summary in your Settings language. Runs only when you click.')}
          </p>
        {/if}
        {#if loading}<p role="status" class="summary-progress"
            ><Spinner /> {$t('Loading summary…')}</p
          >{/if}
        {#if error}<StatusMessage tone="error">{error}</StatusMessage>{/if}
        {#if !loading && !loaded}<Button
            variant="outline"
            size="sm"
            class="mt-2.5"
            onclick={() => void load()}>{$t('Retry summary')}</Button
          >{/if}
        {#if loaded}
          <Button
            variant="outline"
            size="sm"
            class="mt-2.5"
            disabled={generating || revealing}
            onclick={() => void generate()}
          >
            {#if generating}<Spinner data-icon="inline-start" />{:else if summary}<RefreshCw
                data-icon="inline-start"
              />{:else}<Sparkles data-icon="inline-start" />{/if}
            {generating ? $t('Generating…') : summary ? $t('Regenerate') : $t('Generate summary')}
          </Button>
        {/if}
      </div>
    </details>
    <span role="status" class="sr-only">{generating ? $t('Generating AI summary…') : status}</span>
  </aside>
{/if}

<style>
  .ai-summary {
    margin-bottom: 20px;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--muted);
    color: var(--foreground);
    font-family: var(--font-sans);
  }
  .ai-summary-compact {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 4px 0 10px;
    background: transparent;
    border: 0;
    border-bottom: 1px solid var(--border);
    border-radius: 0;
  }
  .summary-header,
  .summary-label {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .summary-header {
    justify-content: space-between;
    padding: 10px 14px;
    border-radius: var(--radius-lg);
    list-style: none;
    cursor: pointer;
    user-select: none;
  }
  .summary-header::-webkit-details-marker {
    display: none;
  }
  .summary-chevron {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    flex: none;
    border-radius: var(--radius-md);
    color: var(--muted-foreground);
    transition:
      background-color 150ms ease,
      color 150ms ease;
  }
  .summary-header:hover .summary-chevron {
    background: var(--accent);
    color: var(--foreground);
  }
  .summary-body {
    padding: 0 14px 12px;
  }
  .summary-label {
    flex-wrap: wrap;
  }
  h2 {
    margin: 0;
    font-size: 13px;
    font-weight: 600;
  }
  .summary-language {
    font-size: 12px;
    color: var(--muted-foreground);
  }
  .summary-description {
    margin: 4px 0 0;
    color: var(--muted-foreground);
    font-size: 12px;
    line-height: 1.7;
  }
  .summary-text {
    margin: 14px 0 0;
    font-size: 14px;
    line-height: 1.78;
    overflow-wrap: anywhere;
  }
  .summary-markdown :global(p) {
    margin: 0;
    white-space: pre-wrap;
  }
  .summary-markdown :global(ul),
  .summary-markdown :global(ol) {
    margin: 0;
    padding-inline-start: 24px;
  }
  .summary-markdown :global(ul) {
    list-style-type: disc;
  }
  .summary-markdown :global(ol) {
    list-style-type: decimal;
  }
  .summary-markdown :global(li + li) {
    margin-top: 4px;
  }
  .summary-markdown :global(p + p),
  .summary-markdown :global(p + ul),
  .summary-markdown :global(p + ol),
  .summary-markdown :global(ul + p),
  .summary-markdown :global(ol + p) {
    margin-top: 12px;
  }
  .summary-markdown :global(strong) {
    font-weight: 650;
  }
  .summary-markdown :global(code) {
    padding: 2px 4px;
    border-radius: 4px;
    background: var(--accent);
    font-family: var(--font-mono);
    font-size: 0.9em;
    white-space: pre-wrap;
  }
  .summary-progress {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    margin-top: 12px;
  }
  @media (max-width: 767px) {
    .summary-header {
      padding: 8px 12px;
    }
    .summary-body {
      padding: 0 12px 10px;
    }
    .ai-summary-compact {
      padding: 4px 0 10px;
    }
  }
</style>
