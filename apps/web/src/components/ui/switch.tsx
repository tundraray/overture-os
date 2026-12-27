'use client';

import { cn } from '@overture-os/ui';
import { Switch as SwitchPrimitive } from '@base-ui/react/switch';

function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        'peer relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border border-transparent shadow-xs control-transition after:absolute after:-inset-x-3 after:-inset-y-2 aria-invalid:border-destructive data-checked:bg-primary data-unchecked:border-control-edge data-unchecked:bg-muted data-disabled:cursor-not-allowed data-disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block size-3 rounded-full transition-transform duration-(--duration-fast) ease-out data-checked:translate-x-3 data-checked:bg-primary-foreground data-unchecked:translate-x-0 data-unchecked:bg-foreground"
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
