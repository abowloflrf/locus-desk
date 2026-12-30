<script lang="ts">
  import { getLocale } from '$lib/locale';
  import type { StaticMessageKey } from '$lib/messages';
  import * as Field from './ui/field';
  import { Input } from './ui/input';

  let {
    prefix,
    baseUrl = $bindable(),
    apiKey = $bindable(),
    saved,
    errors,
    disabled,
    onProviderInput,
  }: {
    prefix: 'ai' | 'translation';
    baseUrl: string;
    apiKey: string;
    saved: { baseUrl: string; hasApiKey: boolean } | null;
    errors: Partial<Record<'baseUrl' | 'apiKey', StaticMessageKey>>;
    disabled: boolean;
    onProviderInput?: () => void;
  } = $props();

  const { t } = getLocale();
  const urlId = $derived(prefix + '-base-url');
  const keyId = $derived(prefix + '-api-key');
  const changed = $derived(
    saved?.hasApiKey && baseUrl.trim().replace(/\/+$/, '') !== saved.baseUrl,
  );
</script>

<Field.Field data-invalid={Boolean(errors.baseUrl)}>
  <Field.Label for={urlId}>{$t('Base URL')}</Field.Label>
  <Input
    id={urlId}
    type="url"
    class="font-mono text-[13px]"
    bind:value={baseUrl}
    oninput={onProviderInput}
    {disabled}
    placeholder="https://api.example.com/v1"
    autocomplete="off"
    spellcheck={false}
    aria-invalid={Boolean(errors.baseUrl)}
    aria-describedby={errors.baseUrl ? `${urlId}-error` : undefined}
  />
  {#if errors.baseUrl}<Field.Error id={`${urlId}-error`}>{$t(errors.baseUrl)}</Field.Error>{/if}
</Field.Field>
<Field.Field data-invalid={Boolean(errors.apiKey)}>
  <Field.Label for={keyId}>{$t('API key')}</Field.Label>
  <Input
    id={keyId}
    type="password"
    bind:value={apiKey}
    oninput={onProviderInput}
    {disabled}
    autocomplete="new-password"
    spellcheck={false}
    placeholder={saved?.hasApiKey && !changed
      ? $t('Key saved · enter a new key to replace it')
      : $t('Enter your API key')}
    aria-invalid={Boolean(errors.apiKey)}
    aria-describedby={errors.apiKey ? `${keyId}-error` : `${keyId}-hint`}
  />
  <Field.Description
    class={changed ? 'font-medium text-destructive' : undefined}
    id={`${keyId}-hint`}
  >
    {changed
      ? $t('New address. Saving without a key removes the previous key.')
      : saved?.hasApiKey
        ? $t('Leave blank to keep your saved key.')
        : $t('Optional. Stored on the server for your account.')}
  </Field.Description>
  {#if errors.apiKey}<Field.Error id={`${keyId}-error`}>{$t(errors.apiKey)}</Field.Error>{/if}
</Field.Field>
