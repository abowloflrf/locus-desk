<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import { onMount, untrack } from 'svelte';

  import { ApiClientError, errorMessage } from '../api/client';
  import { createNote, getNote, updateNote } from '../api/notes';
  import type { Note, SessionInfo } from '../api/types';
  import { newMemoDraftKey, provideMemoDrafts } from '../memo-drafts';
  import MarkdownContent from '../components/MarkdownContent.svelte';
  import MemoEditor from '../components/MemoEditor.svelte';
  import StatusMessage from '../components/StatusMessage.svelte';
  import { Button } from '../components/ui/button';
  import { Spinner } from '../components/ui/spinner';
  import { isPlainLinkClick, pathForRoute, type MemoListRoute } from '../routes';
  import { formatNoteTimestamp } from '../utils/date';
  import { cn } from '../utils';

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
  let error = $state<{ message: string; retry: boolean } | null>(null);
  const controller = new AbortController();
  const drafts = provideMemoDrafts(() => session);
  const saving = $derived(editing && drafts.isSaving(uid ?? newMemoDraftKey));

  const backRoute = $derived(source ?? (note?.status === 'ARCHIVED' ? 'archive' : 'notes'));
  const backLabel = $derived(
    backRoute === 'home'
      ? 'Back to Workspace'
      : backRoute === 'archive'
        ? 'Back to Archive'
        : 'Back to Memos',
  );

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
        message: missing ? 'Memo not found.' : errorMessage(cause, 'Unable to load this memo.'),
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
    if (event.defaultPrevented || event.isComposing || event.key !== 'Escape' || saving) return;
    event.preventDefault();
    onBack(backRoute);
  }}
/>

<div
  class={cn(
    'page pb-[calc(2rem+env(safe-area-inset-bottom))]',
    editing && 'flex h-full min-h-[260px] flex-col',
  )}
>
  <header
    class={cn('mb-6', editing && 'flex shrink-0 flex-wrap items-center justify-between gap-2')}
  >
    <Button
      class="min-h-11 md:min-h-0 pointer-coarse:min-h-11 -ml-2"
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
      {backLabel}
    </Button>
    {#if editing}<h1 class="text-base font-semibold">{uid ? 'Edit memo' : 'New memo'}</h1>{/if}
  </header>

  {#if loading}
    <div class="loading-state flex items-center justify-center gap-2" role="status">
      <Spinner />
      Loading memo…
    </div>
  {:else if error}
    <StatusMessage tone="error">{error.message}</StatusMessage>
    {#if error.retry && uid}
      <Button onclick={() => uid && void load(uid)} variant="secondary">Try again</Button>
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
    <article aria-label="Memo" class="grid min-w-0 gap-4">
      <time class="font-mono text-xs text-muted-foreground" datetime={note.createdAt}>
        {formatNoteTimestamp(note.createdAt, session.workspace.timezone)}
      </time>
      <MarkdownContent content={note.content} resolveRelativeUrls />
    </article>
  {/if}
</div>
