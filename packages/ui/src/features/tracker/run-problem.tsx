import { CircleXIcon } from 'lucide-react';

/** The line that says why a run did not start or failed. */
export function RunProblem({ text }: { text: string }) {
  return (
    <p className="flex min-w-0 items-start gap-1 text-caption text-destructive">
      <CircleXIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 wrap-break-word">{text}</span>
    </p>
  );
}
