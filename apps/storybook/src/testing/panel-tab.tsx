import type { ReactNode } from 'react';

/** The body of a tab of the side panel; `wide` — as wide as the page, where the comments stand beside the text. */
export function PanelTab({
  wide = false,
  children,
}: {
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`bg-sidebar flex h-dvh flex-col overflow-y-auto p-4 ${wide ? '' : 'max-w-[640px]'}`}
    >
      {children}
    </div>
  );
}
