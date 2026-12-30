<script lang="ts">
  import { getLocale } from '$lib/locale';

  import ClipboardPaste from '@lucide/svelte/icons/clipboard-paste';
  import Link from '@lucide/svelte/icons/link';
  import Plus from '@lucide/svelte/icons/plus';
  import Tag from '@lucide/svelte/icons/tag';
  import X from '@lucide/svelte/icons/x';
  import { createCaptureForm } from '../library-capture-form.svelte';

  import type { CreateLibraryItemRequest, LibraryItem } from '../api/types';
  import { getCaptureUrlPreview } from '../library-capture';
  import LibraryTagEditor from './LibraryTagEditor.svelte';
  import { Button, buttonVariants } from './ui/button';
  import * as Dialog from './ui/dialog';
  import * as Field from './ui/field';
  import { Spinner } from './ui/spinner';

  const { t } = getLocale();

  let {
    onCreate,
    availableTags = [],
    subtle = false,
  }: {
    onCreate: (payload: CreateLibraryItemRequest) => Promise<LibraryItem>;
    availableTags?: string[];
    subtle?: boolean;
  } = $props();

  let open = $state(false);
  const {
    capture,
    toggleTags,
    handleUrlInput,
    handleUrlBlur,
    handleUrlKeydown,
    pasteFromClipboard,
    submit,
    clearUrl,
  } = createCaptureForm(
    (payload) => onCreate(payload),
    () => {
      open = false;
    },
  );
  let triggerButton = $state<HTMLButtonElement | null>(null);

  let urlPreview = $derived(getCaptureUrlPreview(capture.url));

  function hideBrokenFavicon(event: Event): void {
    if (event.currentTarget instanceof HTMLImageElement) event.currentTarget.hidden = true;
  }

  function handleOpenChange(nextOpen: boolean): void {
    if (capture.submitting) return;
    open = nextOpen;
    if (open) {
      capture.urlError = null;
      capture.tagError = null;
    }
  }
</script>

<Dialog.Root bind:open={() => open, handleOpenChange}>
  <Dialog.Trigger
    bind:ref={triggerButton}
    aria-label={$t('Add a link')}
    class={buttonVariants({
      size: subtle ? 'icon' : 'default',
      variant: subtle ? 'outline' : 'default',
    })}
    title={$t('Add link')}
  >
    {#if subtle}
      <Plus aria-hidden="true" />
    {:else}
      <Plus data-icon="inline-start" />
      <span>{$t('Add')}</span>
    {/if}
  </Dialog.Trigger>
  <Dialog.Content
    class="top-[calc(0.75rem+env(safe-area-inset-top))] flex max-h-[calc(var(--app-height,100dvh)-1.5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-[calc(100vw-1.5rem-env(safe-area-inset-left)-env(safe-area-inset-right))] max-w-none translate-y-0 flex-col gap-0 overflow-hidden rounded-xl p-0 sm:top-1/2 sm:max-h-[calc(100dvh-2rem)] sm:w-full sm:max-w-[29rem] sm:-translate-y-1/2"
    showCloseButton={!capture.submitting}
    onOpenAutoFocus={(event) => {
      event.preventDefault();
      capture.urlInput?.focus();
    }}
    onCloseAutoFocus={(event) => {
      event.preventDefault();
      triggerButton?.focus();
    }}
  >
    <Dialog.Header class="gap-1 px-4 pt-4 pb-3 pr-11 sm:px-5 sm:pt-5 sm:pb-3.5 sm:pr-12">
      <Dialog.Title>{$t('Save a link')}</Dialog.Title>
      <Dialog.Description class="text-[13px] leading-snug">
        {$t('Paste a web URL to extract and save a clean reading copy.')}
      </Dialog.Description>
    </Dialog.Header>

    <form
      aria-busy={capture.submitting}
      bind:this={capture.form}
      class="flex min-h-0 flex-1 flex-col"
      novalidate
      onsubmit={submit}
    >
      <div
        class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-5"
      >
        <Field.Group class="gap-2">
          <Field.Field class="gap-1.5" data-invalid={Boolean(capture.urlError || capture.tagError)}>
            <div
              class="capture-composer"
              data-invalid={Boolean(capture.urlError || capture.tagError)}
            >
              <div class="url-field-row">
                <Field.Label class="sr-only" for="library-url">{$t('URL')}</Field.Label>
                <Link aria-hidden="true" class="url-leading-icon" />
                <input
                  aria-describedby={capture.urlError ? 'library-url-error' : undefined}
                  aria-invalid={capture.urlError ? 'true' : 'false'}
                  autocomplete="url"
                  autocorrect="off"
                  autocapitalize="none"
                  bind:this={capture.urlInput}
                  bind:value={capture.url}
                  class="url-input"
                  disabled={capture.submitting}
                  enterkeyhint="done"
                  id="library-url"
                  inputmode="url"
                  name="url"
                  onblur={handleUrlBlur}
                  oninput={handleUrlInput}
                  onkeydown={handleUrlKeydown}
                  placeholder="https://example.com/article"
                  required
                  spellcheck={false}
                  type="url"
                />
                {#if capture.url.trim() && !capture.submitting}
                  <Button
                    aria-label={$t('Clear URL')}
                    class="shrink-0 text-muted-foreground"
                    onclick={clearUrl}
                    size="icon-sm"
                    title={$t('Clear URL')}
                    type="button"
                    variant="ghost"
                  >
                    <X aria-hidden="true" />
                  </Button>
                {:else if !capture.url.trim() && capture.canReadClipboard && !capture.submitting}
                  <Button
                    aria-label={$t('Paste link from clipboard')}
                    class="shrink-0 text-muted-foreground"
                    onclick={() => void pasteFromClipboard()}
                    size="icon-sm"
                    title={$t('Paste link')}
                    type="button"
                    variant="ghost"
                  >
                    <ClipboardPaste aria-hidden="true" />
                  </Button>
                {/if}
              </div>

              <LibraryTagEditor
                bind:this={capture.tagEditor}
                bind:selectedTags={capture.selectedTags}
                bind:tagError={capture.tagError}
                tagsOpen={capture.tagsOpen}
                {availableTags}
                submitting={capture.submitting}
                prefix="library-capture"
              />
            </div>

            {#if urlPreview && !capture.urlError}
              <div class="url-preview">
                <span aria-hidden="true" class="preview-favicon">
                  <span>{urlPreview.fallback}</span>
                  {#key urlPreview.faviconUrl}
                    <img
                      alt=""
                      decoding="async"
                      loading="lazy"
                      onerror={hideBrokenFavicon}
                      referrerpolicy="no-referrer"
                      src={urlPreview.faviconUrl}
                    />
                  {/key}
                </span>
                <span class="truncate">{urlPreview.host}</span>
                {#if urlPreview.inferredHttps}
                  <span class="preview-scheme">https://</span>
                {/if}
              </div>
            {/if}

            {#if capture.urlError}
              <Field.Error id="library-url-error">{capture.urlError}</Field.Error>
            {/if}
            {#if capture.tagError}
              <Field.Error id="library-capture-tag-error">{capture.tagError}</Field.Error>
            {/if}
          </Field.Field>
        </Field.Group>
      </div>

      <div class="capture-footer">
        <Button
          aria-controls="library-capture-tags-panel"
          aria-expanded={capture.tagsOpen}
          aria-label={capture.selectedTags.length > 0
            ? $t('Tags ({count})', { count: capture.selectedTags.length })
            : $t('Add tags')}
          class={capture.tagsOpen || capture.selectedTags.length > 0
            ? 'max-sm:h-10 max-sm:px-3'
            : 'text-muted-foreground max-sm:h-10 max-sm:px-3'}
          disabled={capture.submitting}
          onclick={() => void toggleTags()}
          size="sm"
          title={capture.selectedTags.length > 0
            ? $t('Tags ({count})', { count: capture.selectedTags.length })
            : $t('Add tags')}
          type="button"
          variant={capture.tagsOpen || capture.selectedTags.length > 0 ? 'secondary' : 'ghost'}
        >
          <Tag aria-hidden="true" data-icon="inline-start" />
          <span>
            {capture.selectedTags.length > 0
              ? $t('Tags ({count})', { count: capture.selectedTags.length })
              : $t('Tags')}
          </span>
        </Button>

        <div class="flex items-center gap-2">
          <Button
            class="hidden sm:inline-flex"
            disabled={capture.submitting}
            onclick={() => handleOpenChange(false)}
            size="sm"
            type="button"
            variant="ghost"
          >
            {$t('Cancel')}
          </Button>
          <Button
            class="max-sm:h-10 max-sm:px-5"
            disabled={capture.submitting || !capture.url.trim()}
            size="sm"
            type="submit"
          >
            {#if capture.submitting}<Spinner data-icon="inline-start" />{/if}
            {capture.submitting ? $t('Saving…') : $t('Save')}
          </Button>
        </div>
      </div>
    </form>
  </Dialog.Content>
</Dialog.Root>

<style>
  .capture-composer {
    display: flex;
    flex-direction: column;
    width: 100%;
    overflow: hidden;
    border: 1px solid var(--input);
    border-radius: var(--radius-xl);
    background: var(--background);
    transition:
      border-color 150ms ease,
      box-shadow 150ms ease;
  }

  .capture-composer:focus-within {
    border-color: var(--ring);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--ring) 14%, transparent);
  }

  .capture-composer[data-invalid='true'] {
    border-color: var(--destructive);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--destructive) 14%, transparent);
  }

  .url-field-row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    padding: 0 6px 0 12px;
  }

  .url-field-row :global(.url-leading-icon) {
    flex: none;
    width: 16px;
    height: 16px;
    color: var(--muted-foreground);
  }

  .url-input {
    flex: 1;
    min-width: 0;
    height: 42px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--foreground);
    /* 16px on narrow touch screens prevents iOS Safari auto-zoom on focus. */
    font-size: 16px;
    outline: none;
  }

  .url-input::placeholder {
    color: var(--muted-foreground);
  }

  .url-input:disabled {
    opacity: 0.5;
  }

  .url-preview {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    padding-inline: 2px;
    color: var(--muted-foreground);
    font-size: 12px;
    line-height: 1.3;
  }

  .preview-favicon {
    position: relative;
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    overflow: hidden;
    border-radius: 4px;
    background: var(--muted);
    color: var(--muted-foreground);
    font-size: 10px;
    font-weight: 600;
  }

  .preview-favicon img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    background: var(--background);
  }

  .preview-scheme {
    flex: none;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--muted);
    color: var(--muted-foreground);
    font-family: var(--font-mono);
    font-size: 10px;
  }

  .capture-footer {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 12px 16px;
    border-top: 1px solid color-mix(in oklab, var(--border) 70%, transparent);
    background: color-mix(in oklab, var(--muted) 25%, var(--popover));
  }

  @media (min-width: 640px) {
    .url-field-row {
      min-height: 40px;
    }

    .url-input {
      height: 38px;
      font-size: 14px;
    }

    .capture-footer {
      padding: 12px 20px;
    }
  }
</style>
