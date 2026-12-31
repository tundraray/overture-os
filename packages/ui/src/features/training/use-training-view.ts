'use client';

import { libraryApi } from '@overture-os/client';
import type { TrainingView } from '@overture-os/contracts';

import { useReloadOnThreadChange } from '../../lib/shell/use-reload-on-thread-change';
import { useResource } from '../../use-resource';

/** A training read on open and, once it is read, again on each live change of its conversation. */
export function useTrainingView(
  agentId: string,
  trainingId: string,
): TrainingView | undefined {
  const { data, reload } = useResource(
    () => libraryApi.training(agentId, trainingId),
    `training:${agentId}:${trainingId}`,
    'library',
  );

  // The training's conversation is its root's: its id is the training's.
  useReloadOnThreadChange(data === undefined ? null : trainingId, reload);
  return data;
}
