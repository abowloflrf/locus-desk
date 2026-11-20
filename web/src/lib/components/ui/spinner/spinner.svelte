<script lang="ts">
  import { getLocale } from '$lib/locale';
  import Loader2Icon from '@lucide/svelte/icons/loader-2';
  import { cn } from '$lib/utils.js';
  import type { SVGAttributes } from 'svelte/elements';

  const { t } = getLocale();

  let {
    class: className,
    role = 'status',
    // we add name, color, and stroke for compatibility with different icon libraries props
    name,
    color,
    stroke,
    'aria-label': ariaLabel,
    ...restProps
  }: SVGAttributes<SVGSVGElement> = $props();
</script>

<Loader2Icon
  {role}
  name={name === null ? undefined : name}
  color={color === null ? undefined : color}
  stroke={stroke === null ? undefined : stroke}
  aria-label={ariaLabel ?? $t('Loading')}
  class={cn('size-4 animate-spin', className)}
  {...restProps}
/>
