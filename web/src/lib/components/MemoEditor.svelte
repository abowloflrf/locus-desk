<script lang="ts">
  import Maximize from '@lucide/svelte/icons/maximize';
  import { onDestroy, untrack } from 'svelte';
  import { errorMessage } from '../api/client';
  import type { Note } from '../api/types';
  import { getMemoDrafts, newMemoDraftKey } from '../memo-drafts';
  import { isPlainLinkClick, pathForMemoEditor } from '../routes';
  import { cn } from '../utils';
  import MarkdownEditor from './MarkdownEditor.svelte';
  import { Button } from './ui/button';
  import * as Field from './ui/field';
  import { Spinner } from './ui/spinner';

  let {
    note,
    expanded = false,
    busy = false,
    onExit,
    onSave,
    onSaved,
    onFocusEdit,
  }: {
    note?: Note;
    expanded?: boolean;
    busy?: boolean;
    onExit: () => void;
    onSave: (content: string) => Promise<unknown>;
    onSaved: () => void;
    onFocusEdit?: () => void;
  } = $props();

  const drafts = getMemoDrafts();
  const draftKey = untrack(() => note?.uid ?? newMemoDraftKey);
  const editorId = untrack(() => (note ? `edit-note-${draftKey}` : 'new-memo-editor'));
  let draft = $state(untrack(() => drafts?.read(draftKey) ?? note?.content ?? ''));
  let submitting = $state(false);
  let error = $state<string | null>(null);
  let disposed = false;
  const saving = $derived(busy || submitting || drafts?.isSaving(draftKey) === true);

  onDestroy(() => (disposed = true));

  function updateDraft(value: string): void {
    draft = value;
    drafts?.write(draftKey, value === (note?.content ?? '') ? null : value);
  }

  function exit(): void {
    if (saving) return;
    if (!expanded) drafts?.write(draftKey, null);
    onExit();
  }

  async function save(): Promise<void> {
    if (saving) return;
    const submitted = draft;
    if (!submitted.trim()) {
      error = 'A memo cannot be empty.';
      return;
    }

    submitting = true;
    error = null;
    try {
      if (drafts) await drafts.save(draftKey, submitted, () => onSave(submitted));
      else await onSave(submitted);
      if (!disposed) onSaved();
    } catch (cause) {
      error = errorMessage(cause, 'Unable to save the memo.');
    } finally {
      submitting = false;
    }
  }
</script>

<div class={cn('note-edit-form', expanded && 'flex min-h-0 flex-1 flex-col')}>
  <MarkdownEditor
    disabled={saving}
    {expanded}
    id={editorId}
    label={note ? 'Edit memo' : 'Memo content'}
    invalid={Boolean(error)}
    describedBy={error ? `${editorId}-error` : undefined}
    onCancel={exit}
    onSave={() => void save()}
    bind:value={() => draft, updateDraft}
  />
  {#if error}<Field.Error class="mt-2" id={`${editorId}-error`}>{error}</Field.Error>{/if}
  <div class="inline-form-actions mt-2">
    {#if onFocusEdit}
      <Button
        class="mr-auto min-h-11 md:min-h-0 pointer-coarse:min-h-11"
        disabled={saving}
        href={pathForMemoEditor(note?.uid)}
        onclick={(event) => {
          if (saving || !isPlainLinkClick(event)) return;
          event.preventDefault();
          onFocusEdit?.();
        }}
        variant="ghost"
      >
        <Maximize data-icon="inline-start" aria-hidden="true" />
        Focus edit
      </Button>
    {/if}
    {#if !expanded}<Button disabled={saving} onclick={exit} variant="secondary">Cancel</Button>{/if}
    <Button
      class={expanded ? 'min-h-11 md:min-h-0 pointer-coarse:min-h-11' : undefined}
      disabled={saving || !draft.trim()}
      onclick={() => void save()}
    >
      {#if saving}<Spinner data-icon="inline-start" />{/if}
      {saving ? 'Saving…' : 'Save'}
    </Button>
  </div>
</div>
