import { describe, expect, it } from 'vitest';

import type { AppBuildData } from '@overture-os/client';
import { fixtureId, recordSummary } from '@overture-os/contracts/testing';

import { appCardView } from './app-card';

const app = (version: number) =>
  recordSummary({ id: fixtureId(1), kind: 'app', version });

// The card's line from its group and the library list.
// Catches an unsaved change shown as ready, a deleted app still shown as saved, and a saved card naming
// another version than the one its call made.
describe('appCardView', () => {
  it.each<{
    name: string;
    data: Omit<AppBuildData, 'name' | 'preview'>;
    live: ReturnType<typeof app> | null | undefined;
    view: string;
  }>([
    {
      name: 'a save the list is not yet re-read for shows its own success',
      data: {
        appId: 'a1',
        stage: 'saved',
        saved: { version: 1, edited: false },
      },
      live: undefined,
      view: 'default saved 1',
    },
    {
      name: 'the card of an edit keeps its own number after a return to the previous version',
      data: {
        appId: 'a1',
        stage: 'saved',
        saved: { version: 2, edited: true },
      },
      live: app(1),
      view: 'default changed 2',
    },
    {
      name: 'the card of a creation keeps its own number after later edits',
      data: {
        appId: 'a1',
        stage: 'saved',
        saved: { version: 1, edited: false },
      },
      live: app(3),
      view: 'default saved 1',
    },
    {
      name: 'a saved app the list no longer holds is unavailable',
      data: {
        appId: 'a1',
        stage: 'saved',
        saved: { version: 1, edited: false },
      },
      live: null,
      view: 'gone unavailable -',
    },
    {
      name: 'an unsaved change names the open version',
      data: { appId: 'a1', stage: 'not_saved', saved: null },
      live: app(4),
      view: 'failed changeNotSaved 4',
    },
    {
      name: 'an unsaved change waits for the list to know the open version',
      data: { appId: 'a1', stage: 'stopped', saved: null },
      live: undefined,
      view: 'loading - -',
    },
    {
      name: 'an app never saved is not built',
      data: { appId: null, stage: 'not_saved', saved: null },
      live: null,
      view: 'failed notBuilt -',
    },
    {
      name: 'a stopped first build',
      data: { appId: null, stage: 'stopped', saved: null },
      live: null,
      view: 'failed buildStopped -',
    },
  ])('$name', ({ data, live, view }) => {
    const { state, line } = appCardView(
      { ...data, name: null, preview: null },
      live,
    );

    expect(`${state} ${line?.key ?? '-'} ${line?.version ?? '-'}`).toBe(view);
  });
});
