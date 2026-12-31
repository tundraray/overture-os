'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';

import { useShellServices } from './shell-services';

/**
 * The name of a conversation's project from the shell's list; `null` — outside projects, or not known yet. The user
 * sees the project of every conversation he sees, so a list without it is older than the project and is read again.
 */
export function useProjectName(projectId: string | null): string | null {
  const services = useShellServices();

  // The list is touched only for a conversation of a project: a visit without projects reads nothing.
  const subscribe = useCallback(
    (listener: () => void) =>
      projectId === null ? () => {} : services.projects.subscribe(listener),
    [services, projectId],
  );

  const name = useSyncExternalStore(
    subscribe,
    () => {
      if (projectId === null) return undefined;

      const project = services.projects.summaryOf(projectId);
      return project === null ? null : project?.name;
    },
    () => undefined,
  );

  useEffect(() => {
    if (projectId === null) return;

    const { projects } = services;
    if (name === null || projects.getState().status === 'idle') {
      void projects.refresh();
    }
  }, [services, projectId, name]);

  return name ?? null;
}
