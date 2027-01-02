'use client';

import type { CliCallBody } from '@overture-os/contracts';

import { diffFromPatch, FileEdit, type LineDiff } from '../../../documents';
import { CutLine } from '../../../elements';
import { cn } from '../../../lib';

type EditedFile = Extract<
  CliCallBody,
  { name: 'cli_edit' }
>['args']['files'][number];

export type EditDiff = {
  path: string;
  /** Null — the CLI named the file and sent no comparison. */
  diff: LineDiff | null;
  cut: boolean;
};

/** The files of an edit with the comparisons the CLI sent. */
export const editDiffsOf = (files: readonly EditedFile[]): EditDiff[] =>
  files.map(({ path, change, diff, cut }) => ({
    path,
    diff: diff === undefined ? null : diffFromPatch(diff, change),
    cut: cut === true,
  }));

/** The comparisons of an edit, each under the path of its file. */
export function EditDiffs({
  files,
  className,
}: {
  files: readonly EditDiff[];
  className?: string;
}) {
  return files.map(({ path, diff, cut }) => (
    <div key={path} className="flex min-w-0 flex-col gap-1">
      <p className="text-foreground font-mono text-mono break-words">{path}</p>
      {cut && <CutLine />}
      {diff !== null && (
        <FileEdit
          diff={diff}
          aria-label={path}
          tabIndex={0}
          className={cn('rounded-md', className)}
        />
      )}
    </div>
  ));
}
