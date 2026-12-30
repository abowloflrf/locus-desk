<script lang="ts">
  import { getLocale } from '$lib/locale';
  import { Button } from './ui/button';
  import { Spinner } from './ui/spinner';
  let {
    busy,
    testing,
    dirty,
    testConnection,
  }: { busy: boolean; testing: boolean; dirty: boolean; testConnection: () => Promise<void> } =
    $props();
  const { t } = getLocale();
</script>

<div class="model-actions">
  <Button type="submit" disabled={busy || testing || !dirty}
    >{#if busy}<Spinner data-icon="inline-start" />{/if}{busy
      ? $t('Saving…')
      : $t('Save settings')}</Button
  >
  <Button
    type="button"
    variant="outline"
    disabled={busy || testing}
    onclick={() => void testConnection()}
  >
    {#if testing}<Spinner data-icon="inline-start" />{/if}{testing
      ? $t('Testing…')
      : $t('Test connection')}
  </Button>
  <span class="changes" aria-live="polite">{dirty ? $t('Unsaved changes') : ''}</span>
</div>
<p class="mt-2 text-xs leading-5 text-muted-foreground">
  {$t('Testing may use API credit and does not save changes.')}</p
>

<style>
  .model-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    padding-top: 16px;
    margin-top: 20px;
    border-top: 1px solid var(--border);
  }
  .changes {
    color: var(--muted-foreground);
    font-size: 12px;
  }
  .changes:empty {
    display: none;
  }
  @media (max-width: 480px) {
    .model-actions :global(button) {
      flex: 1 1 auto;
      min-height: 40px;
    }
    .changes {
      width: 100%;
    }
  }
</style>
