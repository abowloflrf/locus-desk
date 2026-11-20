<script lang="ts">
  import { getLocale } from '$lib/locale';

  import { onMount, tick } from 'svelte';
  import * as Field from '$lib/components/ui/field';
  import * as InputGroup from '$lib/components/ui/input-group';
  import { Spinner } from '$lib/components/ui/spinner';
  import { cn } from '$lib/utils';

  import type { Note } from '../api/types';
  import { getMemoDrafts } from '../memo-drafts';

  const { t } = getLocale();

  let {
    focusOnOpen = false,
    onCreate,
  }: {
    focusOnOpen?: boolean;
    onCreate: (content: string) => Promise<Note>;
  } = $props();

  const drafts = getMemoDrafts();
  const draftKey = 'new';
  let standaloneContent = $state('');
  const content = $derived(drafts ? (drafts.read(draftKey) ?? '') : standaloneContent);
  let busy = $state(false);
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
    if (drafts) drafts.write(draftKey, value || null);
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

    busy = true;
    error = null;
    try {
      await onCreate(submittedContent);
      if (content === submittedContent) updateContent('');
    } catch (cause) {
      error = $t.error(cause, 'Unable to save the memo.');
    } finally {
      busy = false;
      await tick();
      textarea?.focus();
      resizeTextarea();
    }
  }

  function handleKeydown(event: KeyboardEvent): void {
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
      <InputGroup.Addon align="block-end" class={cn(!showActions && 'hidden')}>
        <InputGroup.Button
          class="composer-submit ml-auto"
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
