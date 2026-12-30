<script lang="ts">
  import Maximize from '@lucide/svelte/icons/maximize';
  import { onDestroy, untrack } from 'svelte';
  import type { Note } from '../api/types';
  import { getLocale, type UiError } from '../locale';
  import { getMemoDrafts, newMemoDraftKey } from '../memo-drafts';
  import { isPlainLinkClick, pathForMemoEditor } from '../routes';
  import { cn } from '../utils';
  import MarkdownEditor from './MarkdownEditor.svelte';
  import ConfirmDialog from './ConfirmDialog.svelte';
  import { Button } from './ui/button';
  import * as Field from './ui/field';
  import { Spinner } from './ui/spinner';

  const { t } = getLocale();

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
  const editor = untrack(() => drafts?.editor(draftKey));
  const editorId = untrack(() => (note ? `edit-note-${draftKey}` : 'new-memo-editor'));
  let draft = $state(untrack(() => drafts?.read(draftKey) ?? note?.content ?? ''));
  let submitting = $state(false);
  let error = $state<UiError | null>(null);
  let confirmDiscard = $state(false);
  let keepSnapshot = true;
  let disposed = false;
  const saving = $derived(busy || submitting || drafts?.isSaving(draftKey) === true);
  const dirty = $derived(draft !== (note?.content ?? ''));

  onDestroy(() => (disposed = true));

  function updateDraft(value: string): void {
    draft = value;
    drafts?.write(draftKey, value === (note?.content ?? '') ? null : value);
  }

  function exit(): void {
    if (!saving) onExit();
  }

  function discard(): void {
    confirmDiscard = false;
    keepSnapshot = false;
    editor?.clear();
    drafts?.write(draftKey, null);
    exit();
  }

  async function save(): Promise<void> {
    if (saving) return;
    const submitted = draft;
    if (!submitted.trim()) {
      error = { cause: null, fallback: 'A memo cannot be empty.' };
      return;
    }

    submitting = true;
    error = null;
    try {
      if (drafts) await drafts.save(draftKey, submitted, () => onSave(submitted));
      else await onSave(submitted);
      if (!disposed) {
        keepSnapshot = false;
        editor?.clear();
        onSaved();
      }
    } catch (cause) {
      error = { cause, fallback: 'Unable to save the memo.' };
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
    label={$t(note ? 'Edit memo' : 'Memo content')}
    invalid={Boolean(error)}
    describedBy={error ? `${editorId}-error` : undefined}
    onCancel={exit}
    onSave={() => void save()}
    getSnapshot={editor?.read}
    onSnapshot={editor &&
      ((snapshot) => {
        if (keepSnapshot) editor.write(snapshot);
      })}
    bind:value={() => draft, updateDraft}
  />
  {#if error}<Field.Error class="mt-2" id={`${editorId}-error`}>
      {$t.error(error.cause, error.fallback)}
    </Field.Error>{/if}
  <div class="inline-form-actions mt-2">
    {#if onFocusEdit}
      <Button
        class="focus-edit mr-auto"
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
        <span class="max-md:sr-only">{$t('Focus edit')}</span>
      </Button>
    {/if}
    {#if !expanded}
      <Button
        disabled={saving}
        onclick={() => {
          if (dirty) confirmDiscard = true;
          else exit();
        }}
        variant="secondary">{$t(dirty ? 'Discard draft' : 'Cancel')}</Button
      >
    {/if}
    <Button disabled={saving || !draft.trim()} onclick={() => void save()}>
      {#if saving}<Spinner data-icon="inline-start" />{/if}
      {$t(saving ? 'Saving…' : 'Save')}
    </Button>
  </div>
</div>

{#if !expanded}
  <ConfirmDialog
    open={confirmDiscard}
    title={$t('Discard this draft?')}
    message={$t('Your unsaved changes will be lost.')}
    confirmLabel={$t('Discard draft')}
    onCancel={() => (confirmDiscard = false)}
    onConfirm={discard}
  />
{/if}

<style>
  .note-edit-form {
    min-width: 0;
  }

  .inline-form-actions {
    flex-wrap: wrap;
    align-items: center;
    padding-block: 4px;
  }

  @media (max-width: 767px) {
    .inline-form-actions :global(.focus-edit) {
      width: 38px;
      padding: 0;
    }

    .inline-form-actions :global(button) {
      min-height: 38px;
    }
  }
</style>
