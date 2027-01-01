'use client';

import { cliNameOf, cliOf } from '@overture-os/client';

import { useFeedSelector } from '../feed/feed-context';

/** The CLI of the feed on view and the name the texts call it by; `executor` is null in the feed of a model's agent. */
export function useCli() {
  const executor = useFeedSelector(
    (state) => cliOf(state.view)?.executor ?? state.startingCli,
    null,
  );

  return { executor, cli: cliNameOf(executor) };
}
