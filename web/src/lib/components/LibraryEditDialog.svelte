<script lang="ts">
  import { untrack } from 'svelte';
  import { getLocale } from '$lib/locale';
  import type { LibraryItem, UpdateLibraryItemRequest } from '../api/types';
  import LibraryTagEditor from './LibraryTagEditor.svelte';
  import { Button } from './ui/button';
  import * as Dialog from './ui/dialog';
  import * as Field from './ui/field';
  import { Input } from './ui/input';
  import { Textarea } from './ui/textarea';

  const { t } = getLocale();
  let {
    item,
    availableTags,
    onSave,
    onClose,
  }: {
    item: LibraryItem;
    availableTags: string[];
    onSave: (item: LibraryItem, changes: UpdateLibraryItemRequest) => Promise<void>;
    onClose: () => void;
  } = $props();

  let title = $state(untrack(() => item.title));
  let selectedTags = $state(untrack(() => [...item.tags]));
  let tagEditor: LibraryTagEditor;
  let tagError = $state<string | null>(null);
  let error = $state<string | null>(null);
  let submitting = $state(false);
  const tooLong = $derived(Array.from(title.trim()).length > 1000);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (submitting || tooLong) return;
    error = null;
    if (!tagEditor.commitTagDraft()) {
      tagEditor.focus();
      return;
    }

    const changes: UpdateLibraryItemRequest = {};
    if (title.trim() !== item.title.trim()) changes.title = title.trim();
    if (
      selectedTags.length !== item.tags.length ||
      selectedTags.some((tag) => !item.tags.includes(tag))
    ) {
      changes.tags = [...selectedTags];
    }
    if (!Object.keys(changes).length) return onClose();
    submitting = true;
    try {
      await onSave(item, changes);
      onClose();
    } catch (cause) {
      error = $t.error(cause, 'Unable to update this Library item.');
    } finally {
      submitting = false;
    }
  }
</script>

<Dialog.Root
  bind:open={
    () => true,
    (open) => {
      if (!open && !submitting) onClose();
    }
  }
>
  <Dialog.Content
    aria-describedby={undefined}
    showCloseButton={!submitting}
    class="max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain"
  >
    <Dialog.Header><Dialog.Title>{$t('Edit article')}</Dialog.Title></Dialog.Header>
    <form class="min-w-0" aria-busy={submitting} onsubmit={submit}>
      <Field.Group class="gap-4">
        <Field.Field data-invalid={tooLong}>
          <Field.Label for="library-edit-title">{$t('Article title')}</Field.Label>
          <Textarea
            id="library-edit-title"
            bind:value={title}
            rows={2}
            class="max-h-36 resize-none"
            disabled={submitting}
            aria-invalid={tooLong}
            placeholder={$t('Untitled article')}
          />
          {#if tooLong}<Field.Error>{$t('Use at most 1,000 characters for the title.')}</Field.Error
            >{/if}
        </Field.Field>
        <Field.Field data-invalid={Boolean(tagError)}>
          <Field.Label for="library-edit-tag-input">{$t('Tags')}</Field.Label>
          <div
            class="overflow-hidden rounded-md border border-input focus-within:ring-2 focus-within:ring-ring/50"
          >
            <LibraryTagEditor
              bind:this={tagEditor}
              prefix="library-edit"
              bind:selectedTags
              bind:tagError
              availableTags={availableTags.filter((tag) => !selectedTags.includes(tag))}
              {submitting}
            />
          </div>
          {#if tagError}<Field.Error id="library-edit-tag-error">{tagError}</Field.Error>{/if}
        </Field.Field>
        <Field.Field>
          <Field.Label for="library-edit-url">{$t('Original link')}</Field.Label>
          <Input id="library-edit-url" readonly value={item.originalUrl} />
        </Field.Field>
        {#if error}<Field.Error role="alert">{error}</Field.Error>{/if}
        <div class="flex justify-end gap-2">
          <Button variant="ghost" disabled={submitting} onclick={onClose}>{$t('Cancel')}</Button>
          <Button type="submit" disabled={submitting || tooLong}
            >{submitting ? $t('Saving…') : $t('Save')}</Button
          >
        </div>
      </Field.Group>
    </form>
  </Dialog.Content>
</Dialog.Root>
