'use client';

import { useId, useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';
import type { ProjectsOnComputer } from '../../app-platform';
import { Button } from '../../button';
import { TabError } from '../../panel-read';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../tooltip';
import { useResource } from '../../use-resource';

/** The employee's folder of the project on this computer: chosen in the system's window and kept at once. */
export function ProjectFolder({
  projectId,
  computer,
}: {
  projectId: string;
  computer: ProjectsOnComputer;
}) {
  const t = useTranslations('projects');
  const tPanel = useTranslations('shell.panel');
  const labelId = useId();
  const read = useResource(
    () => computer.read(projectId),
    projectId,
    'projects',
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  if (read.status === 'error')
    return <TabError text={tPanel('loadError')} onRetry={read.reload} />;
  if (read.data === undefined) return null;
  const folder = chosen ?? read.data.folder;

  const choose = async (): Promise<void> => {
    setChoosing(true);
    try {
      const next = await computer.chooseFolder(projectId);
      if (next !== null) setChosen(next);
    } catch {
      toast.error(t('settingFailed'));
    } finally {
      setChoosing(false);
    }
  };

  return (
    <section aria-labelledby={labelId} className="flex flex-col gap-1 px-1">
      <h2 id={labelId} className="text-ui font-medium">
        {t('folder.title')}
      </h2>
      <div className="flex min-h-8 items-center gap-2">
        {folder !== null && <FolderPath path={folder} />}
        <Button
          variant="outline"
          size="sm"
          className="shrink-0"
          disabled={choosing}
          focusableWhenDisabled
          onClick={() => void choose()}
        >
          {t(folder === null ? 'folder.choose' : 'folder.change')}
        </Button>
      </div>
      {folder === null && (
        <p className="text-caption text-muted-foreground">{t('folder.hint')}</p>
      )}
    </section>
  );
}

/** The path on one line, cut in the middle: its last folder tells it from the others. */
function FolderPath({ path }: { path: string }) {
  const last = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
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
