<script lang="ts">
  import Search from '@lucide/svelte/icons/search';
  import { Input } from './ui/input';
  import { cn } from '../utils';

  let {
    label,
    placeholder,
    value,
    oninput,
    ref = $bindable(null),
    fullWidth = false,
  }: {
    label: string;
    placeholder: string;
    value: string;
    oninput: (event: Event) => void;
    ref?: HTMLInputElement | null;
    fullWidth?: boolean;
  } = $props();
</script>

<label class={cn('search-field', fullWidth && 'search-field-wide')}>
  <Search
    aria-hidden="true"
    class="pointer-events-none absolute left-3 size-4 text-muted-foreground"
  />
  <span class="sr-only">{label}</span>
  <Input
    class="pl-9"
    autocomplete="off"
    bind:ref
    {oninput}
    {placeholder}
    type="search"
    {value}
    variant="flat"
  />
</label>
