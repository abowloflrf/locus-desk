<script lang="ts">
  import { getLocale } from '$lib/locale';

  import BookOpen from '@lucide/svelte/icons/book-open';
  import ClipboardPaste from '@lucide/svelte/icons/clipboard-paste';
  import Link from '@lucide/svelte/icons/link';
  import Tag from '@lucide/svelte/icons/tag';
  import LibraryTagEditor from './LibraryTagEditor.svelte';
  import { createCaptureForm } from '../library-capture-form.svelte';

  import type { CreateLibraryItemRequest, LibraryItem } from '../api/types';
  import { isStrictHttpUrl } from '../library-capture';
  import { Button } from './ui/button';
  import * as Empty from './ui/empty';
  import * as Field from './ui/field';
  import { Spinner } from './ui/spinner';

  const { t } = getLocale();

  let {
    onCreate,
    availableTags = [],
    unreadCount = 0,
    starredCount = 0,
    hasItems = false,
  }: {
    onCreate: (payload: CreateLibraryItemRequest) => Promise<LibraryItem>;
    availableTags?: string[];
    unreadCount?: number;
    starredCount?: number;
    hasItems?: boolean;
  } = $props();

  const {
    capture,
    toggleTags,
    handleUrlInput,
    handleUrlBlur,
    handleUrlKeydown,
    pasteFromClipboard,
    submit,
  } = createCaptureForm((payload) => onCreate(payload));
  let rootElement = $state<HTMLElement | null>(null);
  function handleWindowPaste(event: ClipboardEvent): void {
    if (capture.submitting || event.defaultPrevented) return;
    if (!rootElement || rootElement.closest('[inert], [hidden]')) return;
    if (
      document.querySelector(
        'dialog[open], [role="dialog"], [data-slot="popover-content"], [data-slot="dropdown-menu-content"]',
      )
    ) {
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    if (
      target?.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]')
    ) {
      return;
    }
    const pasted = event.clipboardData?.getData('text/plain')?.trim() ?? '';
    if (!isStrictHttpUrl(pasted)) return;
    event.preventDefault();
    capture.url = pasted;
    capture.urlError = null;
    capture.urlInput?.focus();
  }
</script>

<svelte:window onpaste={handleWindowPaste} />

<div bind:this={rootElement} class="library-inline-capture">
  <div class="capture-header">
    <Empty.Media variant="icon">
      <BookOpen aria-hidden="true" />
    </Empty.Media>
    <h2 id="library-inline-capture-title" class="capture-title">
      {hasItems ? $t('Save a link to read later') : $t('Build your reading library')}
    </h2>
    <p class="capture-description">
      {hasItems
        ? $t('Paste a web URL to save a clean copy, or pick an article from the list.')
        : $t('Paste a web URL to extract and save a clean reading copy.')}
    </p>
  </div>

  <form
    aria-busy={capture.submitting}
    aria-labelledby="library-inline-capture-title"
    bind:this={capture.form}
    class="w-full"
    novalidate
    onsubmit={submit}
  >
    <Field.Group class="gap-2">
      <Field.Field class="gap-1.5" data-invalid={Boolean(capture.urlError || capture.tagError)}>
        <div class="capture-composer" data-invalid={Boolean(capture.urlError || capture.tagError)}>
          <div class="capture-url-row">
            <Field.Label class="sr-only" for="library-inline-url">{$t('URL')}</Field.Label>
            <Link aria-hidden="true" class="capture-leading-icon" />
            <input
              id="library-inline-url"
              name="url"
              type="url"
              inputmode="url"
              autocomplete="url"
              autocorrect="off"
              autocapitalize="none"
              spellcheck={false}
              enterkeyhint="done"
              placeholder="https://example.com/article"
              class="capture-url-input"
              bind:this={capture.urlInput}
              bind:value={capture.url}
              disabled={capture.submitting}
              aria-invalid={capture.urlError ? 'true' : 'false'}
              aria-describedby={capture.urlError ? 'library-inline-url-error' : undefined}
              oninput={handleUrlInput}
              onblur={handleUrlBlur}
              onkeydown={handleUrlKeydown}
            />
            <div class="capture-actions">
              {#if !capture.url.trim() && capture.canReadClipboard && !capture.submitting}
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  class="text-muted-foreground"
                  aria-label={$t('Paste link from clipboard')}
                  title={$t('Paste link')}
                  onclick={() => void pasteFromClipboard()}
                >
                  <ClipboardPaste aria-hidden="true" />
                </Button>
              {/if}
              <Button
                type="button"
                size="icon-sm"
                variant={capture.tagsOpen || capture.selectedTags.length > 0
                  ? 'secondary'
                  : 'ghost'}
                class={capture.tagsOpen || capture.selectedTags.length > 0
                  ? ''
                  : 'text-muted-foreground'}
                aria-expanded={capture.tagsOpen}
                aria-controls="library-inline-tags-panel"
                aria-label={capture.selectedTags.length > 0
                  ? $t('Tags ({count})', { count: capture.selectedTags.length })
                  : $t('Add tags')}
                title={capture.selectedTags.length > 0
                  ? $t('Tags ({count})', { count: capture.selectedTags.length })
                  : $t('Add tags')}
                disabled={capture.submitting}
                onclick={() => void toggleTags()}
              >
                <Tag aria-hidden="true" />
              </Button>
              <Button
                type="submit"
                size="sm"
                variant="default"
                class="ml-1"
                disabled={capture.submitting}
              >
                {#if capture.submitting}<Spinner data-icon="inline-start" />{/if}
                {capture.submitting ? $t('Saving…') : $t('Save link')}
              </Button>
            </div>
          </div>

          <LibraryTagEditor
            bind:this={capture.tagEditor}
            bind:selectedTags={capture.selectedTags}
            bind:tagError={capture.tagError}
            tagsOpen={capture.tagsOpen}
            {availableTags}
            submitting={capture.submitting}
            prefix="library-inline"
          />
        </div>

        {#if capture.urlError}
          <Field.Error id="library-inline-url-error" class="px-1">{capture.urlError}</Field.Error>
        {/if}
        {#if capture.tagError}
          <Field.Error id="library-inline-tag-error" class="px-1">{capture.tagError}</Field.Error>
        {/if}
      </Field.Field>
    </Field.Group>
  </form>

  {#if hasItems}
    <p class="capture-counts">
      <span>{$t('{count} unread', { count: unreadCount })}</span>
      <span aria-hidden="true">·</span>
      <span>{$t('{count} starred', { count: starredCount })}</span>
    </p>
  {/if}
</div>

<style>
  .library-inline-capture {
    display: flex;
    width: min(100%, 520px);
    flex-direction: column;
    align-items: center;
    gap: 20px;
  }

  .capture-header {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    text-align: center;
    text-wrap: balance;
  }

  .capture-title {
    margin: 0;
    color: var(--foreground);
    font-size: 16px;
    font-weight: 600;
    line-height: 1.35;
    letter-spacing: -0.02em;
  }

  .capture-description {
    margin: 0;
    max-width: 420px;
    color: var(--muted-foreground);
    font-size: 13px;
    line-height: 1.5;
  }

  .capture-composer {
    display: flex;
    flex-direction: column;
    width: 100%;
    overflow: hidden;
    border: 1px solid var(--input);
    border-radius: var(--radius-xl);
    background: var(--background);
    box-shadow: var(--card-shadow);
    transition:
      border-color 150ms ease,
      box-shadow 150ms ease;
  }

  .capture-composer:focus-within {
    border-color: var(--ring);
    box-shadow:
      0 0 0 3px color-mix(in srgb, var(--ring) 14%, transparent),
      var(--card-shadow);
  }

  .capture-composer[data-invalid='true'] {
    border-color: var(--destructive);
    box-shadow:
      0 0 0 3px color-mix(in srgb, var(--destructive) 14%, transparent),
      var(--card-shadow);
  }

  .capture-url-row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    padding: 0 6px 0 12px;
  }

  .capture-url-row :global(.capture-leading-icon) {
    flex: none;
    width: 16px;
    height: 16px;
    color: var(--muted-foreground);
  }

  .capture-url-input {
    flex: 1;
    min-width: 0;
    height: 42px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--foreground);
    font-size: 14px;
    outline: none;
  }

  .capture-url-input::placeholder {
    color: var(--muted-foreground);
  }

  .capture-url-input:disabled {
    opacity: 0.5;
  }

  .capture-actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: 2px;
  }

  .capture-counts {
    display: flex;
    gap: 8px;
    align-items: center;
    margin: 4px 0 0;
    color: var(--muted-foreground);
    font-family: var(--font-mono);
    font-size: 12px;
  }
</style>
