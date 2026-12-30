<script lang="ts">
  import Tag from '@lucide/svelte/icons/tag';
  import X from '@lucide/svelte/icons/x';
  import { getLocale } from '$lib/locale';
  import { MAX_CAPTURE_TAGS, normalizeCaptureTag } from '../library-capture';
  import { Button } from './ui/button';
  import * as Field from './ui/field';

  const { t } = getLocale();
  let {
    prefix,
    tagsOpen = true,
    selectedTags = $bindable(),
    tagError = $bindable(),
    availableTags,
    submitting,
  }: {
    prefix: string;
    tagsOpen?: boolean;
    selectedTags: string[];
    tagError: string | null;
    availableTags: string[];
    submitting: boolean;
  } = $props();
  let tagDraft = $state('');
  let tagInput = $state<HTMLInputElement | null>(null);

  export function focus() {
    tagInput?.focus();
  }

  function addTag(raw: string): boolean {
    const normalized = normalizeCaptureTag(raw);
    if (normalized === '') {
      tagError = null;
      return true;
    }
    if (normalized === null) {
      tagError = $t('Tags can only contain letters, numbers, hyphens, underscores, or slashes.');
      return false;
    }
    if (selectedTags.includes(normalized)) {
      tagError = null;
      return true;
    }
    if (selectedTags.length >= MAX_CAPTURE_TAGS) {
      tagError = $t('You can add at most 64 tags.');
      return false;
    }
    selectedTags = [...selectedTags, normalized];
    tagError = null;
    return true;
  }

  function removeTag(target: string): void {
    selectedTags = selectedTags.filter((entry) => entry !== target);
    tagError = null;
  }

  function toggleSuggestedTag(target: string): void {
    if (selectedTags.includes(target)) {
      removeTag(target);
      return;
    }
    addTag(target);
  }

  export function commitTagDraft(): boolean {
    if (!tagDraft.trim()) {
      tagDraft = '';
      tagError = null;
      return true;
    }
    const ok = addTag(tagDraft);
    if (ok) tagDraft = '';
    return ok;
  }

  function handleTagInput(): void {
    if (tagError) tagError = null;
  }

  function handleTagKeydown(event: KeyboardEvent): void {
    if (event.isComposing) return;
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      tagInput?.form?.requestSubmit();
      return;
    }
    if (event.key === 'Enter' || event.key === ',' || event.key === ' ') {
      if (tagDraft.trim()) {
        event.preventDefault();
        commitTagDraft();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        tagInput?.form?.requestSubmit();
      }
      return;
    }
    if (event.key === 'Backspace' && !tagDraft && selectedTags.length > 0) {
      selectedTags = selectedTags.slice(0, -1);
      tagError = null;
    }
  }
</script>

{#if tagsOpen || selectedTags.length > 0}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    id={tagsOpen ? `${prefix}-tags-panel` : undefined}
    class="capture-tags-tray"
    onclick={(event) => {
      if (tagsOpen && !(event.target as Element).closest('button, input')) {
        tagInput?.focus();
      }
    }}
  >
    <div class="capture-tags-row">
      <Tag aria-hidden="true" class="capture-tags-icon" />
      <div class="capture-tags-tokens">
        {#each selectedTags as selectedTag (selectedTag)}
          <span class="tag-token">
            <span>#{selectedTag}</span>
            <button
              type="button"
              class="tag-token-remove"
              disabled={submitting}
              aria-label={$t('Remove tag {tag}', { tag: selectedTag })}
              onclick={() => removeTag(selectedTag)}
            >
              <X aria-hidden="true" />
            </button>
          </span>
        {/each}

        {#if tagsOpen}
          <Field.Label class="sr-only" for={`${prefix}-tag-input`}>
            {$t('Tag')}
          </Field.Label>
          <input
            id={`${prefix}-tag-input`}
            name="tag"
            type="text"
            autocomplete="off"
            autocorrect="off"
            autocapitalize="none"
            spellcheck={false}
            enterkeyhint="done"
            placeholder={$t('Type a tag and press Enter')}
            class="capture-tag-input"
            bind:this={tagInput}
            bind:value={tagDraft}
            disabled={submitting}
            aria-invalid={tagError ? 'true' : 'false'}
            aria-describedby={tagError ? `${prefix}-tag-error` : undefined}
            oninput={handleTagInput}
            onkeydown={handleTagKeydown}
          />
          {#if tagDraft.trim()}
            <Button
              type="button"
              size="xs"
              variant="ghost"
              class="h-6 text-muted-foreground"
              disabled={submitting}
              onclick={commitTagDraft}
            >
              {$t('Add')}
            </Button>
          {/if}
        {/if}
      </div>
    </div>

    {#if tagsOpen && availableTags.length > 0}
      <div class="capture-suggested-tags">
        {#each availableTags as suggestedTag (suggestedTag)}
          {const active = $derived(selectedTags.includes(suggestedTag))}
          <button
            type="button"
            class={['suggested-tag', { active }]}
            aria-pressed={active}
            disabled={submitting}
            onclick={() => toggleSuggestedTag(suggestedTag)}
          >
            #{suggestedTag}
          </button>
        {/each}
      </div>
    {/if}
  </div>
{/if}

<style>
  .capture-tags-tray {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px 12px 10px;
    border-top: 1px solid color-mix(in oklab, var(--border) 70%, transparent);
    background: color-mix(in oklab, var(--muted) 32%, var(--background));
    cursor: text;
  }

  .capture-tags-row {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    min-width: 0;
  }

  .capture-tags-row :global(.capture-tags-icon) {
    flex: none;
    width: 14px;
    height: 14px;
    margin-top: 5px;
    color: color-mix(in oklab, var(--muted-foreground) 72%, transparent);
  }

  .capture-tags-tokens {
    display: flex;
    flex: 1;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .tag-token > span,
  .suggested-tag {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .tag-token,
  .suggested-tag {
    max-width: 100%;
  }

  .tag-token {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    height: 24px;
    padding: 0 4px 0 8px;
    border-radius: 6px;
    background: var(--secondary);
    color: var(--secondary-foreground);
    font-family: var(--font-mono);
    font-size: 11px;
    line-height: 1;
  }

  .tag-token-remove {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--muted-foreground);
    cursor: pointer;
    transition:
      background-color 120ms ease,
      color 120ms ease;
  }

  .tag-token-remove:hover {
    background: color-mix(in oklab, var(--foreground) 8%, transparent);
    color: var(--foreground);
  }

  .tag-token-remove:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }

  .tag-token-remove :global(svg) {
    width: 11px;
    height: 11px;
  }

  .capture-tag-input {
    flex: 1;
    min-width: 120px;
    height: 24px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--foreground);
    font-size: 13px;
    outline: none;
  }

  .capture-tag-input::placeholder {
    color: color-mix(in oklab, var(--muted-foreground) 80%, transparent);
  }

  .capture-tag-input:disabled {
    opacity: 0.5;
  }

  .capture-suggested-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    padding-inline-start: 22px;
  }

  .suggested-tag {
    display: inline-flex;
    align-items: center;
    height: 22px;
    padding: 0 7px;
    border: 0;
    border-radius: 6px;
    background: color-mix(in oklab, var(--muted) 75%, transparent);
    color: var(--muted-foreground);
    font-family: var(--font-mono);
    font-size: 11px;
    line-height: 1;
    cursor: pointer;
    transition:
      background-color 120ms ease,
      color 120ms ease;
  }

  .suggested-tag:hover {
    background: var(--muted);
    color: var(--foreground);
  }

  .suggested-tag.active {
    background: var(--accent);
    color: var(--accent-foreground);
  }

  .suggested-tag:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }

  @media (max-width: 639px) {
    .capture-tags-row :global(.capture-tags-icon) {
      margin-top: 6px;
    }

    .tag-token {
      height: 26px;
    }

    .tag-token-remove {
      width: 18px;
      height: 18px;
    }

    .capture-tag-input {
      height: 28px;
      /* 16px on narrow touch screens prevents iOS Safari auto-zoom on focus. */
      font-size: 16px;
    }

    /* Single-row horizontal scroll keeps suggested tags from pushing actions below mobile keyboards. */
    .capture-suggested-tags {
      flex-wrap: nowrap;
      gap: 6px;
      overflow-x: auto;
      scrollbar-width: none;
    }

    .capture-suggested-tags::-webkit-scrollbar {
      display: none;
    }

    .suggested-tag {
      flex: none;
      height: 26px;
      padding: 0 8px;
    }
  }
</style>
