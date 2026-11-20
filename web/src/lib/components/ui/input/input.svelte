<script lang="ts" module>
  import { type VariantProps, tv } from 'tailwind-variants';

  export const inputVariants = tv({
    base: 'h-9 pointer-coarse:h-11 rounded-md border border-input bg-transparent px-2.5 py-1 text-base shadow-none transition-[color,box-shadow] file:h-7 file:text-sm file:font-medium aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 w-full min-w-0 outline-none file:inline-flex file:border-0 file:bg-transparent file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50',
    variants: {
      variant: {
        default: 'focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50',
        flat: 'forced-colors:border-[CanvasText]',
        'task-title':
          'h-9 rounded-none border-0 border-b border-ring px-0 text-[15px] md:text-[15px] focus-visible:border-ring focus-visible:ring-0 focus-visible:ring-ring/50 pointer-coarse:text-base',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  });

  export type InputVariant = VariantProps<typeof inputVariants>['variant'];
</script>

<script lang="ts">
  import { cn, type WithElementRef } from '$lib/utils.js';
  import type { HTMLInputAttributes, HTMLInputTypeAttribute } from 'svelte/elements';

  type InputType = Exclude<HTMLInputTypeAttribute, 'file'>;

  type Props = WithElementRef<
    Omit<HTMLInputAttributes, 'type'> &
      ({ type: 'file'; files?: FileList } | { type?: InputType; files?: undefined })
  > & { variant?: InputVariant };

  let {
    ref = $bindable(null),
    value = $bindable(),
    type,
    files = $bindable(),
    variant = 'default',
    class: className,
    'data-slot': dataSlot = 'input',
    ...restProps
  }: Props = $props();
</script>

{#if type === 'file'}
  <input
    bind:this={ref}
    data-slot={dataSlot}
    class={cn(inputVariants({ variant }), className)}
    type="file"
    bind:files
    bind:value
    {...restProps}
  />
{:else}
  <input
    bind:this={ref}
    data-slot={dataSlot}
    class={cn(inputVariants({ variant }), className)}
    {type}
    bind:value
    {...restProps}
  />
{/if}
