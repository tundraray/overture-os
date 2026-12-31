'use client';

import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';

import {
  describeApiError,
  parseShellRoute,
  projectsApi,
} from '@overture-os/client';

import { useAppPath, useAppPlatform } from '../../app-platform';
import {
  useMainViewState,
  usePlaceView,
} from '../../lib/shell/main-view-state';
import { useSidebar } from '../../sidebar';

import { useConversationProject } from './use-conversation-project';

/** The project the screen belongs to, `null` outside projects; `undefined` until an opening conversation tells it. */
function useScreenProject(): string | null | undefined {
  const route = parseShellRoute(useAppPath());
  const { view, routeThreadId, mainRemoteId } = useMainViewState();
  const ofConversation = useConversationProject();
  const pageShown = usePlaceView() !== 'closed';
  if (route.kind === 'project') return pageShown ? route.projectId : null;
  if (routeThreadId === undefined) return null;
  if (view.kind === 'not-found' || view.kind === 'load-error') return null;

  return routeThreadId === mainRemoteId ? ofConversation : undefined;
}

/** The sidebar takes the settings of the project on screen, on its page and in its conversations, and leaves them outside it. */
export function ProjectSidebarWatch() {
  const t = useTranslations('projects');
  const { projectsOnComputer, logger } = useAppPlatform();
  const { settings } = useSidebar();
  const onPage = parseShellRoute(useAppPath()).kind === 'project';
  const projectId = useScreenProject();

  useEffect(() => {
    const refused = (projectId: string, error: unknown): void => {
      logger.warn('projects: sidebar setting not saved', {
        projectId,
        ...describeApiError(error),
      });

      toast.error(t('settingFailed'));
    };

    settings.keepWith({
      saveMarked: async (id, marked) => {
        try {
          await projectsApi.savePreferences(id, marked);
        } catch (error) {
          refused(id, error);
          throw error;
        }
      },
      ...(projectsOnComputer && {
        own: {
          read: async (id) => {
            try {
              return (await projectsOnComputer.read(id)).sidebar;
            } catch {
              logger.warn('projects: settings of this computer not read', {
                projectId: id,
              });

              return {};
            }
          },
          save: (id, change) =>
            void projectsOnComputer
              .saveSidebar(id, change)
              .catch((error: unknown) => refused(id, error)),
        },
      }),
    });
  }, [settings, projectsOnComputer, logger, t]);

  const entered = useRef<string | null>(null);

  useEffect(() => {
    if (projectId === undefined || projectId === entered.current) return;

    entered.current = projectId;
    settings.enter(projectId);
    // The project's page reads the project itself and passes the settings on.
    if (projectId === null || onPage) return;

    projectsApi.get(projectId).then(
      ({ preferences }) => settings.receive(projectId, preferences),
      (error: unknown) =>
        logger.info('projects: sidebar settings not read', {
          projectId,
          ...describeApiError(error),
        }),
    );
  }, [projectId, onPage, settings, logger]);

  return null;
}
