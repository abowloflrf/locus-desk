<script lang="ts" module>
  import { tv, type VariantProps } from 'tailwind-variants';

  const inputGroupButtonVariants = tv({
    base: 'gap-1.5 text-[13px] flex items-center shadow-none',
    variants: {
      size: {
        xs: "relative h-6 gap-1 rounded-[5px] px-1.5 text-xs [&>svg:not([class*='size-'])]:size-3.5",
        sm: 'relative h-7 gap-1 rounded-md px-2 text-[12.5px]',
        'icon-xs': 'relative size-6 rounded-[5px] p-0 has-[>svg]:p-0',
        'icon-sm': 'relative size-7 rounded-md p-0 has-[>svg]:p-0',
      },
    },
    defaultVariants: {
      size: 'xs',
    },
  });

  export type InputGroupButtonSize = VariantProps<typeof inputGroupButtonVariants>['size'];
</script>

<script lang="ts">
  import { Button } from '$lib/components/ui/button/index.js';
  import { cn } from '$lib/utils.js';
  import type { ComponentProps } from 'svelte';

  let {
    ref = $bindable(null),
    class: className,
    children,
    type = 'button',
    variant = 'ghost',
    size = 'xs',
    ...restProps
  }: Omit<ComponentProps<typeof Button>, 'href' | 'size'> & {
    size?: InputGroupButtonSize;
  } = $props();
</script>

<Button
  bind:ref
  {type}
  data-size={size}
  {variant}
  class={cn(inputGroupButtonVariants({ size }), className)}
  {...restProps}
>
  {@render children?.()}
</Button>
