'use client';

import { Tabs as TabsPrimitive } from '@base-ui/react/tabs';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

function Tabs({
  className,
  orientation = 'horizontal',
  ...props
}: TabsPrimitive.Root.Props) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      orientation={orientation}
      className={cn(
        'group/tabs flex gap-2 data-[orientation=horizontal]:flex-col',
        className,
      )}
      {...props}
    />
  );
}

/**
 * `default` — a segmented row on `--muted`; `line` — an underline; `pill` — the 28 px pills of a panel's
 * chrome row, 4 px apart, scrolling sideways without a visible bar (design system, tab-pill); the row's scroll clips
 * outside the pills, so their focus ring stands inside.
 */
const tabsListVariants = cva(
  'group/tabs-list inline-flex w-fit items-center text-muted-foreground group-data-[orientation=vertical]/tabs:h-fit group-data-[orientation=vertical]/tabs:flex-col',
  {
    variants: {
      variant: {
        default:
          'justify-center rounded-lg bg-muted p-1 group-data-[orientation=horizontal]/tabs:h-9',
        line: 'justify-center gap-1 bg-transparent p-1 group-data-[orientation=horizontal]/tabs:h-9',
        pill: 'no-scrollbar max-w-full gap-1 overflow-x-auto',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

function TabsList({
  className,
  variant = 'default',
  ...props
}: TabsPrimitive.List.Props & VariantProps<typeof tabsListVariants>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-variant={variant}
      className={cn(tabsListVariants({ variant }), className)}
      {...props}
    />
  );
}

function TabsTrigger({ className, ...props }: TabsPrimitive.Tab.Props) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn(
        "relative inline-flex items-center justify-center gap-1.5 rounded-md whitespace-nowrap disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 group-data-[orientation=vertical]/tabs:w-full group-data-[orientation=vertical]/tabs:justify-start [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        'group-data-[variant=default]/tabs-list:h-full group-data-[variant=default]/tabs-list:flex-1 group-data-[variant=default]/tabs-list:px-3 group-data-[variant=default]/tabs-list:text-sm group-data-[variant=default]/tabs-list:font-medium group-data-[variant=default]/tabs-list:hover:text-foreground group-data-[variant=default]/tabs-list:data-active:bg-background group-data-[variant=default]/tabs-list:data-active:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-xs',
        'group-data-[variant=line]/tabs-list:h-full group-data-[variant=line]/tabs-list:flex-1 group-data-[variant=line]/tabs-list:px-3 group-data-[variant=line]/tabs-list:text-sm group-data-[variant=line]/tabs-list:font-medium group-data-[variant=line]/tabs-list:hover:text-foreground group-data-[variant=line]/tabs-list:data-active:text-foreground',
        'after:absolute after:bg-foreground after:opacity-0 after:transition-opacity group-data-[orientation=horizontal]/tabs:after:inset-x-0 group-data-[orientation=horizontal]/tabs:after:-bottom-[5px] group-data-[orientation=horizontal]/tabs:after:h-0.5 group-data-[variant=line]/tabs-list:data-active:after:opacity-100',
        "group-data-[variant=pill]/tabs-list:h-7 group-data-[variant=pill]/tabs-list:focus-inset group-data-[variant=pill]/tabs-list:max-w-45 group-data-[variant=pill]/tabs-list:shrink-0 group-data-[variant=pill]/tabs-list:pr-2 group-data-[variant=pill]/tabs-list:pl-1.5 group-data-[variant=pill]/tabs-list:text-xs group-data-[variant=pill]/tabs-list:hover:bg-state-hover group-data-[variant=pill]/tabs-list:data-active:bg-state-active group-data-[variant=pill]/tabs-list:data-active:text-foreground group-data-[variant=pill]/tabs-list:touch:h-9 group-data-[variant=pill]/tabs-list:[&_svg:not([class*='size-'])]:size-3.5 group-data-[variant=pill]/tabs-list:*:[span]:truncate",
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({ className, ...props }: TabsPrimitive.Panel.Props) {
  return (
    <TabsPrimitive.Panel
      data-slot="tabs-content"
      className={cn('flex-1 text-sm', className)}
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent };
