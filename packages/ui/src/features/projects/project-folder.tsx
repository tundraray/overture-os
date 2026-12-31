'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import type { ProjectsOnComputer } from '../../app-platform';
import { FolderRow } from '../../folder-row';
import { TabError } from '../../panel-read';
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
  if (read.status === 'error') {
    return <TabError text={tPanel('loadError')} onRetry={read.reload} />;
  }
  if (read.data === undefined) return null;

  const folder = chosen ?? read.data.folder;

  return (
    <section aria-labelledby={labelId} className="flex flex-col gap-1 px-1">
      <h2 id={labelId} className="text-ui font-medium">
        {t('folder.title')}
      </h2>
      <FolderRow
        folder={folder}
        choose={() => computer.chooseFolder(projectId)}
        onChosen={setChosen}
      />
      {folder === null && (
        <p className="text-caption text-muted-foreground">{t('folder.hint')}</p>
      )}
    </section>
  );
}
