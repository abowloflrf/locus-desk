<script lang="ts">
  import Maximize from '@lucide/svelte/icons/maximize';
  import { getLocale } from '$lib/locale';

  import { onMount, tick, untrack } from 'svelte';
  import * as Field from '$lib/components/ui/field';
  import * as InputGroup from '$lib/components/ui/input-group';
  import { Button } from '$lib/components/ui/button';
  import { Spinner } from '$lib/components/ui/spinner';
  import { cn } from '$lib/utils';

  import type { Note } from '../api/types';
  import { getMemoDrafts, newMemoDraftKey } from '../memo-drafts';
  import { isPlainLinkClick, newMemoPath } from '../routes';

  const { t } = getLocale();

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
  const editor = untrack(() => drafts?.editor(newMemoDraftKey));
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
      const snapshot = editor?.read();
      if (textarea && snapshot?.doc === textarea.value) {
        const { anchor, head } = snapshot.selection.ranges[snapshot.selection.main];
        textarea.setSelectionRange(
          Math.min(anchor, head),
          Math.max(anchor, head),
          head < anchor ? 'backward' : 'forward',
        );
      }
    });
  });

  function rememberSelection(): void {
    if (!textarea || !editor) return;
    const { value, selectionStart, selectionEnd, selectionDirection } = textarea;
    const backward = selectionDirection === 'backward';
    const anchor = backward ? selectionEnd : selectionStart;
    const head = backward ? selectionStart : selectionEnd;
    const snapshot = editor.read();
    const sameDoc = snapshot?.doc === value;
    const range = sameDoc ? snapshot.selection.ranges[snapshot.selection.main] : undefined;
    if (range?.anchor === anchor && range.head === head) return;
    editor.write({
      doc: value,
      selection: { ranges: [{ anchor, head }], main: 0 },
      history: sameDoc ? snapshot.history : undefined,
    });
  }

  function updateContent(value: string): void {
    if (drafts) drafts.write(newMemoDraftKey, value || null);
    else standaloneContent = value;
  }

  async function submit(): Promise<void> {
    if (busy) return;
    const submittedContent = content;
    const trimmed = content.trim();
    if (!trimmed) {
      error = $t('Write something before saving.');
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
      error = $t.error(cause, 'Unable to save the memo.');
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
  <h2 class="sr-only" id="composer-title">{$t('Create a memo')}</h2>
  <Field.Field data-invalid={Boolean(error)}>
    <Field.Label class="sr-only" for="note-composer-input">{$t('Memo content')}</Field.Label>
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
        placeholder={$t('Write a quick memo…')}
        rows={2}
      />
      <InputGroup.Addon align="block-end" class={cn(!showActions && !onFocusEdit && 'hidden')}>
        {#if onFocusEdit}
          <Button
            aria-label={$t('Focus edit new memo')}
            class="min-h-11 md:min-h-0 pointer-coarse:min-h-11"
            disabled={busy}
            href={newMemoPath}
            onclick={(event) => {
              if (busy || !isPlainLinkClick(event)) return;
              event.preventDefault();
              rememberSelection();
              onFocusEdit?.();
            }}
            size="sm"
            variant="ghost"
          >
            <Maximize data-icon="inline-start" aria-hidden="true" />
            {$t('Focus edit')}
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
          {busy ? $t('Saving…') : $t('Save')}
        </InputGroup.Button>
      </InputGroup.Addon>
    </InputGroup.Root>
    {#if error}<Field.Error id="composer-error">{error}</Field.Error>{/if}
  </Field.Field>
</section>
