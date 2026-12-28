import type { PropsWithChildren, Ref } from 'react';

/**
 * The text of a document with the room its blocks' field takes at the side: for two buttons, in a narrow panel for one,
 * and none under a finger, where there is no field. The reading view stands in it too while the editor loads, so the
 * text does not move.
 */
export function BlockFieldRoom({
  ref,
  children,
}: PropsWithChildren<{ ref?: Ref<HTMLDivElement> }>) {
  return (
    <div className="@container">
      <div
        ref={ref}
        className="relative pointer-fine:ps-6 pointer-fine:@min-[560px]:ps-12"
      >
        {children}
      </div>
    </div>
  );
}
