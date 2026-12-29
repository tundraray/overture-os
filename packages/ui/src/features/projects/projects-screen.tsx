'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';
import type { Project } from '@overture-os/contracts';
import { projectPath } from '@overture-os/client';
import { useAppPlatform } from '../../app-platform';
import { Button } from '../../button';
import { EmptyTable } from '../../data-table';
import { focusShellTarget } from '../../focus';
import { LinkRow, LinkRowsSkeleton } from '../../link-row';
import { PageContainer } from '../../page-container';
import { PageHeader } from '../../page-header';
import { TabError } from '../../panel-read';
import { PROJECT_ICON } from '../../project-icon';
import { useShellServices } from '../../lib/shell/shell-services';
import { NewProjectDialog } from './new-project-dialog';

/** The page "Projects": every project the user sees, by name; a row opens the project. */
export function ProjectsScreen() {
  const t = useTranslations('projects');
  const { navigate, logger } = useAppPlatform();
  const { projects } = useShellServices();
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    void projects.refresh();
  }, [projects]);
  useEffect(() => {
    focusShellTarget('page-title', logger);
  }, [logger]);

  return (
    <PageContainer variant="wide">
      <PageHeader title={t('title')}>
        <Button
          size="sm"
          className="w-full md:w-auto"
          onClick={() => setCreating(true)}
        >
          {t('create')}
        </Button>
      </PageHeader>
      <ProjectList />
      <NewProjectDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(project) => navigate(projectPath(project.id))}
      />
    </PageContainer>
  );
}

/** A failed re-read keeps the rows on screen; only a list never read shows the skeleton or the error. */
function ProjectList() {
  const t = useTranslations('projects');
  const tPanel = useTranslations('shell.panel');
  const { projects } = useShellServices();
  const { status, records } = useStore(projects);

  if (records === null)
    return status === 'error' ? (
      <TabError
        text={tPanel('loadError')}
        onRetry={() => void projects.refresh()}
      />
    ) : (
      <LinkRowsSkeleton />
    );
  if (records.size === 0)
    return (
      <EmptyTable
        Icon={PROJECT_ICON}
        title={t('emptyTitle')}
        description={t('emptyHint')}
      />
    );
  return (
    <ul aria-label={t('title')} className="flex flex-col">
      {[...records.values()].map((project) => (
        <ProjectRow key={project.id} project={project} />
      ))}
    </ul>
  );
}

/** The name, and under a colleague's project its owner. */
function ProjectRow({ project: { id, name, owner } }: { project: Project }) {
  const t = useTranslations('projects');
  const { currentUser } = useShellServices();
  const userId = useStore(currentUser, (state) => state.user?.id);
  return (
    <LinkRow href={projectPath(id)}>
      <span title={name} className="truncate text-ui text-foreground">
        {name}
      </span>
      {userId !== undefined && userId !== owner.id && (
        <span className="truncate text-caption text-muted-foreground">
          {t('owner', { name: owner.name })}
        </span>
      )}
    </LinkRow>
  );
}
