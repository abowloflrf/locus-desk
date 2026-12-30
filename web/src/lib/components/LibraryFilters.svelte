<script lang="ts" module>
  import type { LibraryItemStatus } from '../api/types';

  export type LibraryFilters = {
    view: 'all' | 'unread' | 'starred';
    status: LibraryItemStatus;
    tag: string;
  };
</script>

<script lang="ts">
  import Archive from '@lucide/svelte/icons/archive';
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import Check from '@lucide/svelte/icons/check';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Funnel from '@lucide/svelte/icons/funnel';
  import ListFilter from '@lucide/svelte/icons/list-filter';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import Star from '@lucide/svelte/icons/star';
  import Tag from '@lucide/svelte/icons/tag';
  import { tick } from 'svelte';
  import { getLocale } from '../locale';
  import { Button } from './ui/button';
  import { Input } from './ui/input';
  import * as Popover from './ui/popover';

  const { t } = getLocale();
  let {
    view,
    status,
    tag,
    availableTags,
    onChange,
  }: LibraryFilters & {
    availableTags: string[];
    onChange: (next: LibraryFilters) => void;
  } = $props();

  let open = $state(false);
  let choosingTag = $state(false);
  let draft = $state('');
  let input = $state<HTMLInputElement | null>(null);
  let tagButton = $state<HTMLButtonElement | HTMLAnchorElement | null>(null);
  const views = ['all', 'unread', 'starred'] as const;
  const rowClass = 'h-9 justify-start gap-3 rounded-xl aria-pressed:bg-muted max-md:h-11';
  const labels = $derived({ all: $t('All'), unread: $t('Unread'), starred: $t('Starred') });
  const archived = $derived(status === 'ARCHIVED');
  const filtered = $derived(view !== 'all' || archived || !!tag);
  const summary = $derived(
    [
      view !== 'all' || !archived ? labels[view] : '',
      archived ? $t('Archived') : '',
      tag && '#' + tag,
    ]
      .filter(Boolean)
      .join(' · '),
  );
  const normalized = $derived(draft.trim().replace(/^#/, '').toLocaleLowerCase());

  function select(next: Partial<LibraryFilters>) {
    open = false;
    const filters = { view, status, tag, ...next };
    if (filters.view !== view || filters.status !== status || filters.tag !== tag)
      onChange(filters);
  }

  async function showTags(show: boolean) {
    choosingTag = show;
    draft = '';
    await tick();
    if (show) input?.focus();
    else tagButton?.focus();
  }
</script>

<Popover.Root
  bind:open
  onOpenChange={(value) => {
    if (value) choosingTag = false;
  }}
>
  <Popover.Trigger>
    {#snippet child({ props })}
      <Button
        {...props}
        variant="ghost"
        class="mb-2 w-full min-w-0 justify-between px-2 max-md:h-10"
        aria-label={filtered
          ? $t('Filters: {filters}', { filters: summary })
          : $t('Filter Library')}
        title={summary}
      >
        <span class={['truncate', !filtered && 'text-muted-foreground']}>{summary}</span>
        <Funnel class={filtered ? 'text-primary fill-primary/15' : 'text-muted-foreground'} />
      </Button>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content
    align="end"
    variant="menu"
    aria-label={$t('Filter Library')}
    class="w-44 max-w-[calc(100vw-2rem)] max-h-[var(--bits-popover-content-available-height)] gap-0 overflow-y-auto rounded-2xl p-1.5"
  >
    {#if choosingTag}
      <Button variant="ghost" class={rowClass} onclick={() => showTags(false)}
        ><ChevronLeft />{$t('Tag')}</Button
      >
      <form
        class="flex items-center gap-1 p-1"
        onsubmit={(event) => {
          event.preventDefault();
          if (normalized) select({ tag: normalized });
        }}
      >
        <Input
          bind:ref={input}
          bind:value={draft}
          id="library-tag-filter"
          aria-label={$t('Tag')}
          placeholder={$t('Any tag')}
        />
        <Button
          type="submit"
          variant="ghost"
          size="icon"
          disabled={!normalized}
          aria-label={$t('Apply')}><ArrowRight /></Button
        >
      </form>
      <div class="flex max-h-52 flex-col overflow-y-auto">
        {#each ['', ...new Set([tag, ...availableTags].filter(Boolean))] as option (option)}
          {#if !option || option.includes(normalized)}
            <Button
              variant="ghost"
              class={rowClass}
              aria-pressed={option === tag}
              onclick={() => select({ tag: option })}
            >
              <span class="truncate">{option ? '#' + option : $t('Any tag')}</span>
              {#if option === tag}<Check class="ml-auto size-3.5" />{/if}
            </Button>
          {/if}
        {/each}
      </div>
    {:else}
      <div role="group" aria-label={$t('Library view')} class="flex flex-col">
        {#each views as option}
          <Button
            variant="ghost"
            class={rowClass}
            aria-pressed={view === option}
            onclick={() => select({ view: option })}
          >
            {#if option === 'all'}<ListFilter />
            {:else if option === 'unread'}<span class="grid size-4 place-items-center"
                ><span class="size-2 rounded-full bg-primary"></span></span
              >
            {:else}<Star class="text-warning" />{/if}
            {labels[option]}
            {#if view === option}<Check class="ml-auto size-3.5" />{/if}
          </Button>
        {/each}
      </div>
      <hr class="mx-2 my-1 border-border" />
      <Button
        variant="ghost"
        class={rowClass}
        aria-pressed={archived}
        onclick={() => select({ status: archived ? 'ACTIVE' : 'ARCHIVED' })}
      >
        <Archive />{$t('Archived')}{#if archived}<Check class="ml-auto size-3.5" />{/if}
      </Button>
      <Button bind:ref={tagButton} variant="ghost" class={rowClass} onclick={() => showTags(true)}>
        <Tag /><span class="truncate">{tag ? '#' + tag : $t('Tag')}</span><ChevronRight
          class="ml-auto size-3.5"
        />
      </Button>
      {#if filtered}
        <hr class="mx-2 my-1 border-border" />
        <Button
          variant="ghost"
          class={rowClass}
          onclick={() => select({ view: 'all', status: 'ACTIVE', tag: '' })}
          ><RotateCcw />{$t('Reset filters')}</Button
        >
      {/if}
    {/if}
  </Popover.Content>
</Popover.Root>
