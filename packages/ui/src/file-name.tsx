'use client';

// Copied from the assistant-ui registry item `file` (MIT; THIRD_PARTY_NOTICES.md) and styled with the roles of
// conversation-file.md. Kept: the name. Removed: the root and the kind icon slot (the compact card draws its own), the
// variants and sizes, the audio and video player, the size, the download link and the part component bound to the
// `file` part: a conversation file comes by its address on the API with a known size, and the feed formats and
// downloads it.

import type { ComponentProps } from 'react';
import { cn } from './utils';

function FileNameSlot({
  className,
  children,
  ...props
}: ComponentProps<'span'>) {
  return (
    <span
      data-slot="file-name"
      className={cn('text-foreground min-w-0 flex-1 text-ui', className)}
      {...props}
    >
      {children}
    </span>
  );
}

export { FileNameSlot };
