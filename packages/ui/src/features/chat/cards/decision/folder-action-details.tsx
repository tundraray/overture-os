'use client';

import { useMemo } from 'react';
import { useTranslations } from 'use-intl';
import {
  useAppPlatform,
  type ProjectsOnComputer,
} from '../../../../app-platform';
import { diffFileEdit } from '../../../../documents/line-diff';
import { FileEdit } from '../../../../documents/text-diff';
import { useConversationFeed } from '../../../../lib/shell/main-view-state';
import { codeRow } from '../../../../project-folder-call';
import { useResource } from '../../../../use-resource';
import { RowList, RowPair } from '../../../../value-rows';
import { useFeedStoreSelector } from '../../feed/feed-context';

type ArgLabels = Readonly<Record<string, string>> | undefined;

/** What writing a file changes: its path and the whole comparison. */
export function FileEditDetails({
  path,
  replace,
  text,
  labels,
}: {
  path: string;
  replace: string;
  text: string;
  labels: ArgLabels;
}) {
  const diff = useMemo(() => diffFileEdit(replace, text), [replace, text]);
  return (
    <>
      <RowList rows={[codeRow('path', path, labels)]} density="ui" />
      <FileEdit diff={diff} aria-label={path} />
    </>
  );
}

/**
 * The program the user agrees to: the whole command, the folder it runs in, and what a permission for the conversation
 * covers. The folder is known only on the computer that runs the program.
 */
export function ProgramDetails({
  command,
  onThisComputer,
  labels,
}: {
  command: string;
  onThisComputer: boolean;
  labels: ArgLabels;
}) {
  const t = useTranslations('agents.decision');
  const { projectsOnComputer } = useAppPlatform();
  return (
    <>
      <RowList rows={[codeRow('command', command, labels)]} density="ui">
        {onThisComputer && projectsOnComputer !== undefined && (
          <ConversationFolder computer={projectsOnComputer} />
        )}
      </RowList>
      <p className="text-muted-foreground text-caption">
        {t('sameCommandOnly')}
      </p>
    </>
  );
}

/** The folder of the open conversation's project, an agent's card included. */
function ConversationFolder({ computer }: { computer: ProjectsOnComputer }) {
  const projectId = useFeedStoreSelector(
    useConversationFeed(),
    ({ view }) => (view?.kind === 'thread' ? view.projectId : null),
    null,
  );
  return projectId === null ? null : (
    <FolderRow projectId={projectId} computer={computer} />
  );
}

function FolderRow({
  projectId,
  computer,
}: {
  projectId: string;
  computer: ProjectsOnComputer;
}) {
  const t = useTranslations('agents.decision');
  const { data } = useResource(
    () => computer.read(projectId),
    projectId,
    'project folder',
  );
  const folder = data?.folder ?? null;
  return folder === null ? null : (
    <RowPair
      row={{
        key: 'folder',
        label: t('folder'),
        value: { kind: 'text', text: folder },
      }}
      density="ui"
    />
  );
}
