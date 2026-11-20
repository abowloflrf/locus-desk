<script lang="ts">
  import Maximize from '@lucide/svelte/icons/maximize';
  import { onMount, tick } from 'svelte';
  import * as Field from '$lib/components/ui/field';
  import * as InputGroup from '$lib/components/ui/input-group';
  import { Button } from '$lib/components/ui/button';
  import { Spinner } from '$lib/components/ui/spinner';
  import { cn } from '$lib/utils';

  import { errorMessage } from '../api/client';
  import type { Note } from '../api/types';
  import { getMemoDrafts, newMemoDraftKey } from '../memo-drafts';
  import { isPlainLinkClick, newMemoPath } from '../routes';

  let {
    focusOnOpen = false,
    onCreate,
    onFocusEdit,
  }: {
    focusOnOpen?: boolean;
    onCreate: (content: string) => Promise<Note>;
    onFocusEdit?: () => void;
  } = $props();

  const drafts = getMemoDrafts();
  let standaloneContent = $state('');
  const content = $derived(drafts ? (drafts.read(newMemoDraftKey) ?? '') : standaloneContent);
  let submitting = $state(false);
  const busy = $derived(submitting || drafts?.isSaving(newMemoDraftKey) === true);
  let error = $state<string | null>(null);
  let showActions = $derived(Boolean(content) || busy || Boolean(error));
  let textarea = $state<HTMLTextAreaElement | null>(null);

  onMount(() => {
    void tick().then(() => {
      resizeTextarea();
      if (focusOnOpen && document.activeElement === document.body) {
        textarea?.focus({ preventScroll: true });
      }
    });
  });

  function updateContent(value: string): void {
    if (drafts) drafts.write(newMemoDraftKey, value || null);
    else standaloneContent = value;
  }

  async function submit(): Promise<void> {
    if (busy) return;
    const submittedContent = content;
    const trimmed = content.trim();
    if (!trimmed) {
      error = 'Write something before saving.';
      textarea?.focus();
      return;
    }

    submitting = true;
    error = null;
    try {
      if (drafts) {
        await drafts.save(newMemoDraftKey, submittedContent, () => onCreate(submittedContent));
      } else {
        await onCreate(submittedContent);
        if (content === submittedContent) updateContent('');
      }
    } catch (cause) {
      error = errorMessage(cause, 'Unable to save the memo.');
    } finally {
      submitting = false;
      await tick();
      textarea?.focus();
      resizeTextarea();
    }
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.isComposing || event.keyCode === 229) return;
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      void submit();
    }
  }

  function resizeTextarea(): void {
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(Math.max(textarea.scrollHeight, 64), 280)}px`;
  }
</script>

<section class="note-composer mb-3" aria-labelledby="composer-title">
  <h2 class="sr-only" id="composer-title">Create a memo</h2>
  <Field.Field data-invalid={Boolean(error)}>
    <Field.Label class="sr-only" for="note-composer-input">Memo content</Field.Label>
    <InputGroup.Root variant="quiet">
      <InputGroup.Textarea
        aria-describedby={error ? 'composer-error' : undefined}
        aria-invalid={error ? 'true' : undefined}
        bind:ref={textarea}
        class="min-h-16 max-h-[280px] transition-[height] duration-150"
        bind:value={() => content, updateContent}
        disabled={busy}
        id="note-composer-input"
        oninput={resizeTextarea}
        onkeydown={handleKeydown}
        placeholder="Write a quick memo…"
        rows={2}
      />
      <InputGroup.Addon align="block-end" class={cn(!showActions && !onFocusEdit && 'hidden')}>
        {#if onFocusEdit}
          <Button
            aria-label="Focus edit new memo"
            class="min-h-11 md:min-h-0 pointer-coarse:min-h-11"
            disabled={busy}
            href={newMemoPath}
            onclick={(event) => {
              if (busy || !isPlainLinkClick(event)) return;
              event.preventDefault();
              onFocusEdit?.();
            }}
            size="sm"
            variant="ghost"
          >
            <Maximize data-icon="inline-start" aria-hidden="true" />
            Focus edit
          </Button>
        {/if}
        <InputGroup.Button
          class={cn('composer-submit ml-auto', !showActions && 'hidden')}
          disabled={busy || !content.trim()}
          onclick={() => void submit()}
          size="sm"
          variant="default"
        >
          {#if busy}<Spinner data-icon="inline-start" />{/if}
          {busy ? 'Saving…' : 'Save'}
        </InputGroup.Button>
      </InputGroup.Addon>
    </InputGroup.Root>
    {#if error}<Field.Error id="composer-error">{error}</Field.Error>{/if}
  </Field.Field>
</section>
