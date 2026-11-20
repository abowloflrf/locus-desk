<script lang="ts">
  import { getLocale } from '$lib/locale';

  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import { onDestroy } from 'svelte';
  import { Button } from './ui/button';

  const { t } = getLocale();

  let { code, language, index }: { code: HTMLElement; language: string; index: number } = $props();
  const targetId = $props.id();
  const supportsCommands =
    'CommandEvent' in window && 'commandForElement' in HTMLButtonElement.prototype;
  let result = $state<'success' | 'error' | null>(null);
  let status = $state('');
  let lastStatus = '';
  let resetTimer: ReturnType<typeof setTimeout> | undefined;
  let copyAttempt = 0;

  $effect(() => {
    code.id = targetId;
    if (!supportsCommands) return;
    code.addEventListener('command', copy);
    return () => code.removeEventListener('command', copy);
  });

  onDestroy(() => {
    copyAttempt++;
    clearTimeout(resetTimer);
  });

  async function copy() {
    const attempt = ++copyAttempt;
    const text = code.textContent ?? '';
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      } else {
        copied = copyOnInsecureOrigin(text);
      }
    } catch {
      // Clipboard access may be blocked by browser permissions.
    }

    if (attempt !== copyAttempt) return;
    clearTimeout(resetTimer);
    result = copied ? 'success' : 'error';
    const message = copied ? $t('Copied') : $t('Copy failed');
    // VoiceOver skips successive identical messages in the same live region.
    status = lastStatus = message === lastStatus ? `${message}\u00a0` : message;
    resetTimer = setTimeout(() => {
      result = null;
      status = '';
    }, 2000);
  }

  function copyOnInsecureOrigin(text: string): boolean {
    if (!document.execCommand) return false;

    const previousFocus = document.activeElement;
    const field = document.createElement('textarea');
    field.value = text;
    field.readOnly = true;
    field.tabIndex = -1;
    field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
    code.parentElement?.after(field);
    try {
      field.select();
      return document.execCommand('copy');
    } finally {
      field.remove();
      if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
    }
  }
</script>

<div class="code-toolbar" data-copy-feedback={result}>
  {#if language}<span class="code-language">{language}</span>{/if}
  <span class="copy-status" role="status">{status}</span>
  <Button
    variant="ghost"
    size="icon-sm"
    aria-label={$t('Copy code block {index}', { index: index + 1 })}
    title={$t('Copy code')}
    command="--copy"
    commandfor={targetId}
    onclick={supportsCommands ? undefined : copy}
  >
    {#if result === 'success'}
      <Check aria-hidden="true" />
    {:else}
      <Copy aria-hidden="true" />
    {/if}
  </Button>
</div>

<style>
  .code-toolbar {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    padding: 4px 4px 0 16px;
  }

  .code-language {
    min-width: 0;
    margin-inline-end: auto;
    color: var(--muted-foreground);
    font: 11px/16px var(--prose-font-mono, var(--font-mono));
    overflow-wrap: anywhere;
    user-select: none;
  }

  .copy-status {
    font-size: 12px;
    line-height: 16px;
  }

  [data-copy-feedback='success'] .copy-status {
    color: var(--success);
  }

  [data-copy-feedback='error'] .copy-status {
    color: var(--destructive);
  }

  @media (min-width: 768px) and (hover: hover) and (pointer: fine) {
    .code-toolbar :global(button) {
      opacity: 0;
    }

    :global(.markdown-code-block:is(:hover, :focus-within)) .code-toolbar :global(button),
    .code-toolbar[data-copy-feedback] :global(button) {
      opacity: 1;
    }
  }
</style>
