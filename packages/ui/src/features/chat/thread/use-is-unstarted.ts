'use client';

import { isNewChatTarget, type SeedTarget } from '@overture-os/client';

import { useIsAssistant } from '../../../lib/shell/use-assistant';
import { useFeedSelector } from '../feed/feed-context';

/**
 * Whether the conversation has no first message yet, under its own feed: a new chat, or the assistant's before anything
 * was written to it. The server knows neither, and the first message takes the model chosen in the field.
 */
export function useIsUnstarted(target: SeedTarget | null): boolean {
  const assistant = useIsAssistant(target);

  const empty = useFeedSelector(
    (state) => state.loaded && state.view === null,
    false,
  );

  return target !== null && (isNewChatTarget(target) || (assistant && empty));
}
