<script lang="ts">
  import Maximize from '@lucide/svelte/icons/maximize';
  import { getLocale } from '$lib/locale';

  import { flushSync, onMount, tick, untrack } from 'svelte';
  import * as Field from '$lib/components/ui/field';
  import * as InputGroup from '$lib/components/ui/input-group';
  import * as Kbd from '$lib/components/ui/kbd';
  import { Button } from '$lib/components/ui/button';
  import { Spinner } from '$lib/components/ui/spinner';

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
  let engaged = $state(false);
  let focusingOnOpen = false;
  const showActions = $derived(engaged || Boolean(content) || busy || Boolean(error));
  let inputGroup = $state<HTMLDivElement | null>(null);
  let textarea = $state<HTMLTextAreaElement | null>(null);

  $effect(() => {
    resizeTextarea();
  });

  onMount(() => {
    void tick().then(() => {
      resizeTextarea();
      if (focusOnOpen && document.activeElement === document.body) {
        focusingOnOpen = true;
        textarea?.focus({ preventScroll: true });
        focusingOnOpen = false;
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
    if (event.key === 'Tab' && !event.shiftKey && onFocusEdit && !showActions) {
      flushSync(() => (engaged = true));
    }
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      void submit();
    }
  }

  function handleFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget;
    if (!(next instanceof Node && inputGroup?.contains(next))) engaged = false;
  }

  function resizeTextarea(): void {
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(Math.max(textarea.scrollHeight, showActions ? 88 : 44), 280)}px`;
  }
</script>

<section class="note-composer mb-3" aria-labelledby="composer-title">
  <h2 class="sr-only" id="composer-title">{$t('Create a memo')}</h2>
  <Field.Field data-invalid={Boolean(error)}>
    <Field.Label class="sr-only" for="note-composer-input">{$t('Memo content')}</Field.Label>
    <InputGroup.Root
      bind:ref={inputGroup}
      class="bg-card"
      onfocusin={() => {
        if (!focusingOnOpen) engaged = true;
      }}
      onfocusout={handleFocusOut}
      variant="quiet"
    >
      <InputGroup.Textarea
        aria-describedby={error ? 'composer-error' : undefined}
        aria-invalid={error ? 'true' : undefined}
        bind:ref={textarea}
        class="min-h-11 max-h-[280px] flex-none"
        bind:value={() => content, updateContent}
        disabled={busy}
        id="note-composer-input"
        onclick={() => (engaged = true)}
        oninput={() => {
          engaged = true;
          resizeTextarea();
        }}
        onkeydown={handleKeydown}
        placeholder={$t('Write a quick memo…')}
        rows={1}
      />
      <InputGroup.Addon
        align="block-end"
        class="composer-actions"
        inert={showActions ? undefined : true}
        onmousedown={(event) => {
          if (event.button === 0) event.preventDefault();
        }}
      >
        <div class="min-h-0 w-full min-w-0">
          <div class="composer-tools">
            {#if onFocusEdit}
              <Button
                aria-label={$t('Edit full screen')}
                disabled={busy}
                href={busy ? undefined : newMemoPath}
                onclick={(event) => {
                  if (busy) {
                    event.preventDefault();
                    return;
                  }
                  if (!isPlainLinkClick(event)) return;
                  event.preventDefault();
                  rememberSelection();
                  onFocusEdit?.();
                }}
                size="icon-sm"
                title={$t('Edit full screen')}
                variant="ghost"
              >
                <Maximize aria-hidden="true" />
              </Button>
            {/if}
            <div class="ml-auto flex items-center gap-1.5">
              <Kbd.Root
                aria-hidden="true"
                class="hidden h-7 rounded-md px-1.5 text-xs md:inline-flex">⌘↵</Kbd.Root
              >
              <InputGroup.Button
                class="composer-submit"
                disabled={busy || !content.trim()}
                onclick={() => void submit()}
                size="sm"
                variant="default"
              >
                {#if busy}<Spinner data-icon="inline-start" />{/if}
                {busy ? $t('Saving…') : $t('Save')}
              </InputGroup.Button>
            </div>
          </div>
        </div>
      </InputGroup.Addon>
    </InputGroup.Root>
    {#if error}<Field.Error id="composer-error">{error}</Field.Error>{/if}
  </Field.Field>
</section>

<style>
  .note-composer :global([data-slot='input-group']) {
    border-radius: var(--radius-xl);
    background: var(--card);
    box-shadow: var(--card-shadow);
    transition:
      border-color 150ms ease,
      box-shadow 150ms ease;
  }

  .note-composer :global([data-slot='input-group']:focus-within) {
    border-color: var(--ring);
    box-shadow:
      0 0 0 3px color-mix(in srgb, var(--ring) 14%, transparent),
      var(--card-shadow);
  }

  .note-composer :global(textarea) {
    padding: 12px 14px;
    font-size: 15px;
    line-height: 20px;
  }

  .composer-tools {
    display: flex;
    align-items: center;
    min-width: 0;
    gap: 4px;
    padding: 4px 10px 10px;
    white-space: nowrap;
  }

  @media (max-width: 767px) {
    .note-composer :global(textarea) {
      font-size: 16px;
    }

    .composer-tools :global(button),
    .composer-tools :global(a) {
      min-height: 36px;
    }
  }

  .note-composer :global(.composer-actions) {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: 1fr;
    min-block-size: 0;
    overflow: clip;
    padding: 0;
    opacity: 1;
    transition:
      grid-template-rows 180ms ease,
      opacity 180ms ease;
  }

  .note-composer :global(.composer-actions[inert]) {
    grid-template-rows: 0fr;
    opacity: 0;
  }

  @supports (interpolate-size: allow-keywords) {
    .note-composer :global(.composer-actions) {
      block-size: auto;
      interpolate-size: allow-keywords;
      transition-property: block-size, opacity;
    }

    .note-composer :global(.composer-actions[inert]) {
      block-size: 0;
      grid-template-rows: 1fr;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .note-composer :global(.composer-actions) {
      transition: none;
    }
  }
</style>
