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

<div class="mt-6 flex flex-wrap items-center gap-3">
  <Button class="max-md:min-h-11" type="submit" disabled={busy || testing || !dirty}
    >{#if busy}<Spinner data-icon="inline-start" />{/if}{busy
      ? $t('Saving…')
      : $t('Save settings')}</Button
  >
  <Button
    class="max-md:min-h-11"
    type="button"
    variant="outline"
    disabled={busy || testing}
    onclick={() => void testConnection()}
  >
    {#if testing}<Spinner data-icon="inline-start" />{/if}{testing
      ? $t('Testing…')
      : $t('Test connection')}
  </Button>
  <span class="text-xs text-muted-foreground" aria-live="polite"
    >{dirty ? $t('Unsaved changes') : ''}</span
  >
</div>
<p class="mt-3 text-xs leading-5 text-muted-foreground">
  {$t('Testing may use API credit and does not save changes.')}</p
>
