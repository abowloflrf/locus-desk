<script lang="ts" module>
  import { type VariantProps, tv } from 'tailwind-variants';

  export const textareaVariants = tv({
    base: 'rounded-md border border-input bg-transparent px-2.5 py-1.5 text-[13px] shadow-none transition-[color,box-shadow] aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 flex field-sizing-content min-h-14 w-full outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50',
    variants: {
      variant: {
        default: 'focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50',
        quiet: 'focus-visible:border-input focus-visible:ring-1 focus-visible:ring-foreground/10',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  });

  export type TextareaVariant = VariantProps<typeof textareaVariants>['variant'];
</script>

<script lang="ts">
  import { cn, type WithElementRef, type WithoutChildren } from '$lib/utils.js';
  import type { HTMLTextareaAttributes } from 'svelte/elements';

  let {
    ref = $bindable(null),
    value = $bindable(),
    variant = 'default',
    class: className,
    'data-slot': dataSlot = 'textarea',
    ...restProps
  }: WithoutChildren<WithElementRef<HTMLTextareaAttributes>> & {
    variant?: TextareaVariant;
  } = $props();
</script>

<textarea
  bind:this={ref}
  data-slot={dataSlot}
  class={cn(textareaVariants({ variant }), className)}
  bind:value
  {...restProps}></textarea>
