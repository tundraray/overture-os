import type { ReactNode } from 'react';

import { cn } from './utils';

export function LoginFrame({
  heading,
  className,
  children,
}: {
  heading: string;
  className: string;
  children: ReactNode;
}) {
  return (
    <main
      className={cn(
        'flex flex-col items-center bg-background px-4 pt-[16svh] pb-12',
        className,
      )}
    >
      <div className="flex w-full max-w-[400px] shrink-0 flex-col gap-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <p className="text-body font-medium text-muted-foreground">
            ◆ Overture OS
          </p>
          <h1 className="text-display font-semibold">{heading}</h1>
        </div>
        {children}
      </div>
    </main>
  );
}
