import { type VariantProps, tv } from 'tailwind-variants';

export const toggleVariants = tv({
  base: "gap-1 rounded-md text-[13px] font-medium transition-[color,box-shadow] hover:text-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 aria-pressed:bg-muted dark:aria-invalid:ring-destructive/40 [&_svg:not([class*='size-'])]:size-3.5 group/toggle inline-flex items-center justify-center whitespace-nowrap outline-none hover:bg-muted focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  variants: {
    variant: {
      default: 'bg-transparent',
      outline: 'border border-input bg-transparent shadow-none hover:bg-muted',
      segmented:
        'bg-transparent data-[state=on]:bg-accent data-[state=on]:font-semibold data-[state=on]:text-accent-foreground',
      priority:
        'bg-transparent data-[priority=high]:text-priority-high data-[priority=high]:hover:text-priority-high',
    },
    size: {
      default:
        'h-8 min-w-8 px-2 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5',
      xs: 'relative h-6 min-w-6 px-1.5 text-xs',
      sm: 'h-7 min-w-7 px-2 text-[12.5px] has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5',
      lg: 'h-9 min-w-9 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
    },
  },
  defaultVariants: {
    variant: 'default',
    size: 'default',
  },
});

export type ToggleVariants = VariantProps<typeof toggleVariants>;
