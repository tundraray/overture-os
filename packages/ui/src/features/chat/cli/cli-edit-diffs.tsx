'use client';

import type { CliCall } from '@overture-os/contracts';

import { diffFromPatch, type LineDiff } from '../../../documents/line-diff';
import { FileEdit } from '../../../documents/text-diff';
import { CutLine } from '../../../folder-result-view';
import { cn } from '../../../utils';

type EditedFile = Extract<
  CliCall,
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
