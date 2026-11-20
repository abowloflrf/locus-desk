<script lang="ts">
  import Maximize from '@lucide/svelte/icons/maximize';
  import Plus from '@lucide/svelte/icons/plus';
  import { getLocale } from '$lib/locale';

  import { flushSync, onMount, tick, untrack } from 'svelte';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
  import * as Field from '$lib/components/ui/field';
  import * as InputGroup from '$lib/components/ui/input-group';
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
  let menuOpen = $state(false);
  let focusingOnOpen = false;
  let menuDismissedOutside = false;
  const showActions = $derived(engaged || menuOpen || Boolean(content) || busy || Boolean(error));
  let inputGroup = $state<HTMLDivElement | null>(null);
  let textarea = $state<HTMLTextAreaElement | null>(null);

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
    if (!menuOpen && !(next instanceof Node && inputGroup?.contains(next))) engaged = false;
  }

  async function handleMenuClose(event: Event): Promise<void> {
    if (menuDismissedOutside) {
      menuDismissedOutside = false;
      event.preventDefault();
    }
    await tick();
    if (!menuOpen && inputGroup && !inputGroup.contains(document.activeElement)) engaged = false;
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
    <InputGroup.Root
      bind:ref={inputGroup}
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
        class="min-h-16 max-h-[280px] flex-none transition-[height] duration-150"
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
        rows={2}
      />
      <InputGroup.Addon
        align="block-end"
        class="composer-actions"
        inert={showActions ? undefined : true}
      >
        <div class="min-h-0">
          <div class="flex items-center gap-2 px-2.5 pt-1.5 pb-2">
            {#if onFocusEdit}
              <DropdownMenu.Root bind:open={menuOpen}>
                <DropdownMenu.Trigger disabled={busy}>
                  {#snippet child({ props })}
                    <Button
                      {...props}
                      aria-label={$t('Memo composer actions')}
                      class="min-h-11 min-w-11 md:min-h-0 md:min-w-0 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                      size="icon-sm"
                      variant="ghost"
                    >
                      <Plus aria-hidden="true" />
                    </Button>
                  {/snippet}
                </DropdownMenu.Trigger>
                <DropdownMenu.Content
                  class="w-40"
                  preventScroll={false}
                  onInteractOutside={() => (menuDismissedOutside = true)}
                  onCloseAutoFocus={(event) => void handleMenuClose(event)}
                >
                  <DropdownMenu.Group>
                    <DropdownMenu.Item
                      class="min-h-11 md:min-h-0 pointer-coarse:min-h-11"
                      onclick={(event) => {
                        if (busy || !isPlainLinkClick(event)) return;
                        event.preventDefault();
                        rememberSelection();
                        onFocusEdit?.();
                      }}
                    >
                      {#snippet child({ props })}
                        <a {...props} href={newMemoPath}>
                          <Maximize aria-hidden="true" />
                          {$t('Edit full screen')}
                        </a>
                      {/snippet}
                    </DropdownMenu.Item>
                  </DropdownMenu.Group>
                </DropdownMenu.Content>
              </DropdownMenu.Root>
            {/if}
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
          </div>
        </div>
      </InputGroup.Addon>
    </InputGroup.Root>
    {#if error}<Field.Error id="composer-error">{error}</Field.Error>{/if}
  </Field.Field>
</section>

<style>
  .note-composer :global(.composer-actions) {
    display: grid;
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
