<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import { onMount, untrack } from 'svelte';

  import { ApiClientError } from '../api/client';
  import { createNote, getNote, updateNote } from '../api/notes';
  import type { Note, SessionInfo } from '../api/types';
  import { getLocale, type UiError } from '../locale';
  import { newMemoDraftKey, provideMemoDrafts } from '../memo-drafts';
  import MarkdownContent from '../components/MarkdownContent.svelte';
  import MemoEditor from '../components/MemoEditor.svelte';
  import StatusMessage from '../components/StatusMessage.svelte';
  import { Button } from '../components/ui/button';
  import { Spinner } from '../components/ui/spinner';
  import { isPlainLinkClick, pathForRoute, type MemoListRoute } from '../routes';
  import { formatNoteTimestamp } from '../utils/date';
  import { cn } from '../utils';

  const { t, language } = getLocale();

  let {
    uid,
    editing = false,
    source,
    session,
    onBack,
  }: {
    uid?: string;
    editing?: boolean;
    source?: MemoListRoute;
    session: SessionInfo;
    onBack: (route: MemoListRoute, saved?: boolean) => void;
  } = $props();

  let note = $state<Note | null>(null);
  let loading = $state(untrack(() => Boolean(uid)));
  let error = $state<(UiError & { retry: boolean }) | null>(null);
  const controller = new AbortController();
  const drafts = provideMemoDrafts(() => session);
  const saving = $derived(editing && drafts.isSaving(uid ?? newMemoDraftKey));

  const backRoute = $derived(source ?? (note?.status === 'ARCHIVED' ? 'archive' : 'notes'));
  const backLabel = $derived(backRoute === 'archive' ? 'Back to Archive' : 'Back to Memos');

  onMount(() => {
    if (uid) void load(uid);
    return () => controller.abort();
  });

  async function load(uid: string): Promise<void> {
    loading = true;
    error = null;
    try {
      const result = await getNote(uid, controller.signal);
      if (!controller.signal.aborted) note = result;
    } catch (cause) {
      if (controller.signal.aborted) return;
      const missing = cause instanceof ApiClientError && cause.status === 404;
      error = {
        cause: missing ? null : cause,
        fallback: missing ? 'Memo not found.' : 'Unable to load this memo.',
        retry: !missing,
      };
    } finally {
      if (!controller.signal.aborted) loading = false;
    }
  }

  async function save(content: string): Promise<void> {
    if (uid) await updateNote(uid, { content });
    else await createNote({ content });
    if (controller.signal.aborted) window.dispatchEvent(new Event('locus:memos-changed'));
  }
</script>

<svelte:window
  onkeydown={(event) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.repeat ||
      event.key !== 'Escape' ||
      saving
    )
      return;
    event.preventDefault();
    onBack(backRoute);
  }}
/>

<div
  class={cn(
    'page memo-focus pb-[calc(2rem+env(safe-area-inset-bottom))]',
    editing ? 'flex h-full min-h-[260px] flex-col' : 'max-w-[48rem] pt-0',
  )}
>
  <header
    class={editing
      ? 'mb-4 flex shrink-0 flex-wrap items-center justify-between gap-2'
      : 'sticky top-0 z-10 mb-4 bg-background pt-[calc(0.5rem+env(safe-area-inset-top))] pb-2'}
  >
    <Button
      class="-ml-2"
      href={pathForRoute(backRoute)}
      disabled={saving}
      onclick={(event) => {
        if (saving || !isPlainLinkClick(event)) return;
        event.preventDefault();
        onBack(backRoute);
      }}
      variant="ghost"
    >
      <ArrowLeft data-icon="inline-start" aria-hidden="true" />
      {$t(backLabel)}
    </Button>
    {#if editing}<h1 class="text-base font-semibold">{$t(uid ? 'Edit memo' : 'New memo')}</h1>{/if}
  </header>

  {#if loading}
    <div class="loading-state flex items-center justify-center gap-2" role="status">
      <Spinner />
      {$t('Loading memo…')}
    </div>
  {:else if error}
    <StatusMessage tone="error">{$t.error(error.cause, error.fallback)}</StatusMessage>
    {#if error.retry && uid}
      <Button onclick={() => uid && void load(uid)} variant="secondary">{$t('Try again')}</Button>
    {/if}
  {:else if editing}
    <MemoEditor
      note={note ?? undefined}
      expanded
      onExit={() => onBack(backRoute)}
      onSave={save}
      onSaved={() => onBack(backRoute, true)}
    />
  {:else if note}
    <article aria-label={$t('Memo')} class="grid min-w-0 gap-4">
      <time class="font-mono text-xs text-muted-foreground" datetime={note.createdAt}>
        {formatNoteTimestamp(note.createdAt, session.workspace.timezone, $language)}
      </time>
      <MarkdownContent content={note.content} resolveRelativeUrls />
    </article>
  {/if}
</div>

<style>
  .memo-focus {
    max-width: 760px;
  }

  .memo-focus > header {
    min-height: 44px;
    border-bottom: 1px solid var(--border);
    padding-bottom: 8px;
  }

  .memo-focus article {
    padding-block: 12px 32px;
    overflow-wrap: anywhere;
  }

  .memo-focus :global(.prose-content) {
    font-size: clamp(16px, 1.5vw, 18px);
    line-height: 1.8;
  }
</style>
