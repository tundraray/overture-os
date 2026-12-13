'use client';

// Copied from the assistant-ui registry item `image` (MIT; THIRD_PARTY_NOTICES.md) and styled with the roles of
// conversation-file.md, «Картинка в ленте». Kept: the frame, the preview with its loading and error states, the name.
// Removed: the variants and sizes, the source line, the actions, the generating and content-filter states and the
// part component bound to the `image` part; the enlarged picture is the feed's one dialog, not this element's zoom.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ImageIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/skeleton';

export type ImageRootProps = React.ComponentProps<'div'>;

/** The frame: the picture's transparent places show its fill, so a tiny or transparent picture stays visible. */
function ImageRoot({ className, children, ...props }: ImageRootProps) {
  return (
    <div
      data-slot="image-root"
      className={cn(
        'bg-surface-recessed relative flex min-h-12 min-w-12 items-center justify-center overflow-hidden rounded-lg border',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

type ImagePreviewProps = Omit<React.ComponentProps<'img'>, 'children'> & {
  containerClassName?: string | undefined;
  /** What the failed state says under its icon. */
  errorLabel?: ReactNode;
};

function ImagePreview({
  className,
  containerClassName,
  errorLabel,
  onLoad,
  onError,
  alt = '',
  src,
  ...props
}: ImagePreviewProps) {
  const imgRef = useRef<HTMLImageElement>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | undefined>(undefined);
  const [errorSrc, setErrorSrc] = useState<string | undefined>(undefined);

  const loaded = loadedSrc === src;
  const error = errorSrc === src;

  useEffect(() => {
    const image = imgRef.current;
    if (typeof src !== 'string' || !image?.complete) return;
    if (image.naturalWidth > 0) setLoadedSrc(src);
    else setErrorSrc(src);
  }, [src]);

  return (
    <div
      data-slot="image-preview"
      className={cn(
        'relative flex items-center justify-center',
        containerClassName,
      )}
    >
      {!loaded && !error && (
        <Skeleton
          data-slot="image-preview-loading"
          className="h-24 w-full rounded-none"
        />
      )}
      {error ? (
        <div
          data-slot="image-preview-error"
          className="text-muted-foreground flex h-24 w-full flex-col items-center justify-center gap-1 p-4 text-center text-caption"
        >
          <ImageIcon aria-hidden className="size-6" />
          {errorLabel}
        </div>
      ) : (
        // The file's address on the API: next/image cannot fetch it with the session.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          ref={imgRef}
          src={src}
          alt={alt}
          className={cn(
            'block h-auto max-h-full max-w-full object-contain',
            !loaded && 'absolute invisible',
            className,
          )}
          onLoad={(e) => {
            if (typeof src === 'string') setLoadedSrc(src);
            onLoad?.(e);
          }}
          onError={(e) => {
            if (typeof src === 'string') setErrorSrc(src);
            onError?.(e);
          }}
          {...props}
        />
      )}
    </div>
  );
}

function ImageFilename({
  className,
  children,
  ...props
}: React.ComponentProps<'span'>) {
  if (!children) return null;

  return (
    <span
      data-slot="image-filename"
      className={cn(
        'text-muted-foreground block min-w-0 text-caption',
        className,
      )}
      {...props}
    >
      {children}
    </span>
  );
}

export { ImageRoot, ImagePreview, ImageFilename };
