<script lang="ts">
  import { getLocale } from '$lib/locale';

  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import TypeIcon from '@lucide/svelte/icons/type';

  import {
    defaultReaderPreferences,
    READER_FONT_PRESETS,
    READER_FONT_SIZES,
    READER_LINE_HEIGHTS,
    READER_TRANSLATION_LANGUAGES,
    READER_WIDTHS,
    type ReaderFontPreset,
    type ReaderFontSize,
    type ReaderLineHeight,
    type ReaderPreferences,
    type ReaderTranslationLanguage,
    type ReaderWidth,
  } from '../reader-preferences';
  import { Button, buttonVariants } from './ui/button';
  import * as DropdownMenu from './ui/dropdown-menu';
  import * as Field from './ui/field';
  import * as Popover from './ui/popover';
  import * as ToggleGroup from './ui/toggle-group';

  const { language, t } = getLocale();

  let {
    onChange,
    preferences,
  }: {
    onChange: (preferences: ReaderPreferences) => void;
    preferences: ReaderPreferences;
  } = $props();

  const selectedFont = $derived(
    READER_FONT_PRESETS.find((option) => option.value === preferences.fontPreset) ??
      READER_FONT_PRESETS[0],
  );
  const selectedTranslationLanguage = $derived(
    READER_TRANSLATION_LANGUAGES.find(
      (option) => option.value === preferences.translationLanguage,
    ) ?? READER_TRANSLATION_LANGUAGES[0],
  );

  function setFontPreset(value: string): void {
    if (!READER_FONT_PRESETS.some((option) => option.value === value)) return;
    update({ fontPreset: value as ReaderFontPreset });
  }

  function setFontSize(value: string): void {
    if (!READER_FONT_SIZES.some((option) => option.value === value)) return;
    update({ fontSize: value as ReaderFontSize });
  }

  function setLineHeight(value: string): void {
    if (!READER_LINE_HEIGHTS.some((option) => option.value === value)) return;
    update({ lineHeight: value as ReaderLineHeight });
  }

  function setWidth(value: string): void {
    if (!READER_WIDTHS.some((option) => option.value === value)) return;
    update({ width: value as ReaderWidth });
  }

  function setTranslationLanguage(value: string): void {
    if (!READER_TRANSLATION_LANGUAGES.some((option) => option.value === value)) return;
    update({ translationLanguage: value as ReaderTranslationLanguage });
  }

  function update(change: Partial<ReaderPreferences>): void {
    onChange({ ...preferences, ...change });
  }
</script>

<Popover.Root>
  <Popover.Trigger
    aria-label={$t('Reading preferences')}
    class={buttonVariants({ size: 'icon', variant: 'ghost' })}
    title={$t('Reading preferences')}
  >
    <TypeIcon />
  </Popover.Trigger>
  <Popover.Content
    align="end"
    variant="menu"
    class="max-h-[min(calc(100dvh-2rem),var(--bits-popover-content-available-height))] w-[min(20rem,calc(100vw-2rem))] gap-3 overflow-y-auto p-3"
    sideOffset={8}
  >
    <div class="flex items-center justify-between gap-2">
      <Popover.Title>{$t('Reading preferences')}</Popover.Title>
      <Button
        onclick={() => onChange(defaultReaderPreferences($language))}
        size="sm"
        variant="ghost"
        class="max-md:min-h-11 pointer-coarse:min-h-11"
      >
        <RotateCcw data-icon="inline-start" />
        {$t('Reset')}
      </Button>
    </div>

    <Field.Group class="gap-2">
      <Field.Field orientation="horizontal" class="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-2">
        <Field.Title id="reader-font-label">{$t('Font')}</Field.Title>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            {#snippet child({ props })}
              <Button
                {...props}
                id="reader-font-trigger"
                aria-labelledby="reader-font-label reader-font-value"
                variant="outline"
                size="sm"
                class="w-full min-w-0 justify-between max-md:min-h-11 pointer-coarse:min-h-11"
              >
                <span id="reader-font-value" class="truncate"
                  >{selectedFont.value === 'system' ? $t('System') : selectedFont.label}</span
                >
                <ChevronDown data-icon="inline-end" />
              </Button>
            {/snippet}
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="end" class="w-56" sideOffset={4}>
            <DropdownMenu.RadioGroup
              value={preferences.fontPreset}
              onValueChange={setFontPreset}
              aria-labelledby="reader-font-label"
            >
              {#each READER_FONT_PRESETS as option}
                <DropdownMenu.RadioItem
                  value={option.value}
                  aria-label={$t('{font} typeface', {
                    font: option.value === 'system' ? $t('System') : option.label,
                  })}
                  class="min-h-8 max-md:min-h-11 pointer-coarse:min-h-11"
                >
                  <span style:font-family={option.family}
                    >{option.value === 'system' ? $t('System') : option.label}</span
                  >
                </DropdownMenu.RadioItem>
              {/each}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </Field.Field>

      <Field.Field orientation="horizontal" class="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-2">
        <Field.Title id="reader-size-label">{$t('Size')}</Field.Title>
        <ToggleGroup.Root
          aria-labelledby="reader-size-label"
          bind:value={() => preferences.fontSize, setFontSize}
          class="w-full"
          size="sm"
          spacing={1}
          type="single"
          variant="segmented"
        >
          {#each READER_FONT_SIZES as option}
            <ToggleGroup.Item
              aria-label={$t('{size} pixel text', { size: option.label })}
              class="flex-auto px-1 max-md:min-h-11"
              value={option.value}
            >
              {option.label}
            </ToggleGroup.Item>
          {/each}
        </ToggleGroup.Root>
      </Field.Field>

      <Field.Field orientation="horizontal" class="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-2">
        <Field.Title id="reader-spacing-label">{$t('Spacing')}</Field.Title>
        <ToggleGroup.Root
          aria-labelledby="reader-spacing-label"
          bind:value={() => preferences.lineHeight, setLineHeight}
          class="w-full"
          size="sm"
          spacing={1}
          type="single"
          variant="segmented"
        >
          {#each READER_LINE_HEIGHTS as option}
            <ToggleGroup.Item class="flex-auto px-1 max-md:min-h-11" value={option.value}>
              {$t(option.label)}
            </ToggleGroup.Item>
          {/each}
        </ToggleGroup.Root>
      </Field.Field>

      <Field.Field orientation="horizontal" class="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-2">
        <Field.Title id="reader-width-label">{$t('Width')}</Field.Title>
        <ToggleGroup.Root
          aria-labelledby="reader-width-label"
          bind:value={() => preferences.width, setWidth}
          class="w-full"
          size="sm"
          spacing={1}
          type="single"
          variant="segmented"
        >
          {#each READER_WIDTHS as option}
            <ToggleGroup.Item
              aria-label={$t('{width} article width', { width: $t(option.label) })}
              class="flex-auto px-1 max-md:min-h-11"
              value={option.value}
            >
              {$t(option.label)}
            </ToggleGroup.Item>
          {/each}
        </ToggleGroup.Root>
      </Field.Field>

      <Field.Field orientation="horizontal" class="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-2">
        <Field.Title id="reader-translation-language-label">{$t('Target language')}</Field.Title>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            {#snippet child({ props })}
              <Button
                {...props}
                id="reader-translation-language-trigger"
                aria-labelledby="reader-translation-language-label reader-translation-language-value"
                variant="outline"
                size="sm"
                class="w-full min-w-0 justify-between max-md:min-h-11 pointer-coarse:min-h-11"
              >
                <span id="reader-translation-language-value" class="truncate"
                  >{$t(selectedTranslationLanguage.label)}</span
                >
                <ChevronDown data-icon="inline-end" />
              </Button>
            {/snippet}
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="end" class="w-56" sideOffset={4}>
            <DropdownMenu.RadioGroup
              value={preferences.translationLanguage}
              onValueChange={setTranslationLanguage}
              aria-labelledby="reader-translation-language-label"
            >
              {#each READER_TRANSLATION_LANGUAGES as option}
                <DropdownMenu.RadioItem
                  value={option.value}
                  aria-label={$t(option.label)}
                  class="min-h-8 max-md:min-h-11 pointer-coarse:min-h-11"
                >
                  {$t(option.label)}
                </DropdownMenu.RadioItem>
              {/each}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </Field.Field>
    </Field.Group>
  </Popover.Content>
</Popover.Root>
