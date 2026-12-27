'use client';

// Copied from the assistant-ui registry item `elements-artifact-card` (MIT; THIRD_PARTY_NOTICES.md) and styled with the
// roles of artifact-card.md: the registry's `paper` surface is our `--card` with its border, its `mono` caption is
// Caption, its shimmer is our `ShimmerLabel`. Changed: the root is a button that opens the artifact, or a group that
// does not; the count is a ready phrase (characters, not words); the line can start with a state icon; the lift and
// scale on hover and press are our hover and press fills; the text being written can stand under the line.

import { cn } from '@overture-os/ui';
import { useId, type ReactNode } from 'react';
import { ArrowUpRightIcon, FileTextIcon } from 'lucide-react';
import { ShimmerLabel } from '@/components/surfaces';

/** The line under the title: the artifact's meta line, or "Writing…" with the count while it is written. */
export type ArtifactCardLine =
  | { kind: 'meta'; text: string; icon?: ReactNode }
  | { kind: 'writing'; label: string; count: string };

/** How the card opens its artifact (artifact-card.md, Accessibility); null — the card does not open. */
export type ArtifactCardOpen = {
  /** The button's accessible name. */
  label: string;
  /** The id of the region the card opens the artifact in. */
  controls: string | undefined;
  onOpen: (button: HTMLElement) => void;
} | null;

export function ArtifactCard({
  title,
  line,
  muted = false,
  open,
  children,
}: {
  title: string;
  /** Null while the line is not known yet: the card keeps its height. */
  line: ArtifactCardLine | null;
  /** The artifact is gone: its icon and title step back. */
  muted?: boolean;
  open: ArtifactCardOpen;
  /** The area of the text being written, under the line; a press on it opens the artifact too. */
  children?: ReactNode;
}) {
  const lineId = useId();
  const body = (
    <>
      <span className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-md">
        <FileTextIcon aria-hidden className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          title={title}
          className={cn(
            'truncate text-ui font-medium',
            muted ? 'text-muted-foreground' : 'text-foreground',
          )}
        >
          {title}
        </span>
        <span
          id={lineId}
          className="text-muted-foreground flex min-h-[18px] min-w-0 items-center gap-1 text-caption tabular-nums"
        >
          {line?.kind === 'writing' && (
            <>
              <ShimmerLabel>{line.label}</ShimmerLabel>
              <span aria-hidden>·</span>
              <span>{line.count}</span>
            </>
          )}
          {line?.kind === 'meta' && (
            <span
              title={line.text}
              className="animate-in fade-in-0 flex min-w-0 items-center gap-1 duration-(--duration-fast) motion-reduce:animate-none"
            >
              {line.icon}
              <span className="min-w-0 truncate">{line.text}</span>
            </span>
          )}
        </span>
      </span>
    </>
  );
  const header =
    'flex h-[50px] w-full min-w-0 items-center gap-3 px-3 text-left touch:h-[54px]';

  return (
    <div
      className={cn(
        'bg-card border-border relative w-full max-w-[30rem] min-w-0 rounded-lg border',
        open !== null &&
          'group control-transition hover:bg-state-hover active:bg-state-active has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-ring',
      )}
    >
      {open === null ? (
        <div
          role="group"
          aria-label={title}
          aria-describedby={line === null ? undefined : lineId}
          data-slot="artifact-card"
          className={header}
        >
          {body}
        </div>
      ) : (
        <button
          type="button"
          aria-label={open.label}
          aria-describedby={line === null ? undefined : lineId}
          aria-controls={open.controls}
          data-slot="artifact-card"
          onClick={(event) => open.onOpen(event.currentTarget)}
          // The press area is the whole card, the text under the header included.
          className={cn(header, 'outline-none after:absolute after:inset-0')}
        >
          {body}
          <ArrowUpRightIcon
            aria-hidden
            className="text-subtle-foreground size-3.5 shrink-0 opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100"
          />
        </button>
      )}
      {children}
    </div>
  );
}
