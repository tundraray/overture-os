'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';
import type { ProjectsOnComputer } from './app-platform';
import { Button } from './button';
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip';

/** The project's folder on this computer and the button that chooses it in the system's window and keeps it at once. */
export function FolderRow({
  folder,
  projectId,
  computer,
  onChosen,
}: {
  /** `null` — not chosen yet. */
  folder: string | null;
  projectId: string;
  computer: ProjectsOnComputer;
  onChosen: (folder: string) => void;
}) {
  const t = useTranslations('projects');
  const [choosing, setChoosing] = useState(false);

  const choose = async (): Promise<void> => {
    setChoosing(true);
    try {
      const next = await computer.chooseFolder(projectId);
      if (next !== null) onChosen(next);
    } catch {
      toast.error(t('settingFailed'));
    } finally {
      setChoosing(false);
    }
  };

  return (
    <div className="flex min-h-8 items-center gap-2">
      {folder !== null && <FolderPath path={folder} />}
      <Button
        variant="outline"
        size="sm"
        className="shrink-0 aria-disabled:opacity-50"
        disabled={choosing}
        focusableWhenDisabled
        onClick={() => void choose()}
      >
        {t(folder === null ? 'folder.choose' : 'folder.change')}
      </Button>
    </div>
  );
}

/** Where the last part of the path starts, with its divider. */
const lastPartOf = (path: string): number =>
  Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));

/** The path on one line, cut in the middle: its last folder tells it from the others. */
function FolderPath({ path }: { path: string }) {
  const last = lastPartOf(path);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            tabIndex={0}
            className="flex min-w-0 flex-1 text-ui whitespace-pre text-foreground"
          />
        }
      >
        <span className="truncate">{path.slice(0, last)}</span>
        <span className="max-w-1/2 shrink-0 truncate">{path.slice(last)}</span>
      </TooltipTrigger>
      <TooltipContent className="break-all">{path}</TooltipContent>
    </Tooltip>
  );
}

/** The folder's own name; the whole path is in its tooltip. */
export function FolderName({ path }: { path: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            tabIndex={0}
            className="text-ui text-foreground min-w-0 flex-1 truncate font-medium"
          />
        }
      >
        {path.slice(lastPartOf(path) + 1) || path}
      </TooltipTrigger>
      <TooltipContent className="break-all">{path}</TooltipContent>
    </Tooltip>
  );
}
