import { describe, expect, it, vi } from 'vitest';

import type { AppBuildData } from '@overture-os/client';
import { fixtureId, recordSummary } from '@overture-os/contracts/testing';

import { ShellServicesContext } from '../../lib/shell/shell-services';
import { createTestShellServices, render, screen } from '../../test-support';

import { AppCard } from './app-card';

const APP_ID = fixtureId(1);

const app = (version: number) =>
  recordSummary({ id: APP_ID, kind: 'app', version });

// The card's line from its group and the library list.
// Catches an unsaved change shown as ready, a deleted app still shown as saved, and a saved card naming
// another version than the one its call made.
describe('AppCard', () => {
  it.each<{
    name: string;
    data: Omit<AppBuildData, 'name' | 'preview'>;
    live: ReturnType<typeof app> | null | undefined;
    state: string;
    line: string;
  }>([
    {
      name: 'a save the list is not yet re-read for shows its own success',
      data: {
        appId: APP_ID,
        stage: 'saved',
        saved: { version: 1, edited: false },
      },
      live: undefined,
      state: 'default',
      line: 'App · version 1',
    },
    {
      name: 'the card of an edit keeps its own number after a return to the previous version',
      data: {
        appId: APP_ID,
        stage: 'saved',
        saved: { version: 2, edited: true },
      },
      live: app(1),
      state: 'default',
      line: 'Changed · version 2',
    },
    {
      name: 'the card of a creation keeps its own number after later edits',
      data: {
        appId: APP_ID,
        stage: 'saved',
        saved: { version: 1, edited: false },
      },
      live: app(3),
      state: 'default',
      line: 'App · version 1',
    },
    {
      name: 'a saved app the list no longer holds is unavailable',
      data: {
        appId: APP_ID,
        stage: 'saved',
        saved: { version: 1, edited: false },
      },
      live: null,
      state: 'gone',
      line: 'App deleted',
    },
    {
      name: 'an unsaved change names the open version',
      data: { appId: APP_ID, stage: 'not_saved', saved: null },
      live: app(4),
      state: 'failed',
      line: 'Change not saved: the app still has errors · version 4 is open',
    },
    {
      name: 'an unsaved change waits for the list to know the open version',
      data: { appId: APP_ID, stage: 'stopped', saved: null },
      live: undefined,
      state: 'loading',
      line: '',
    },
    {
      name: 'an app never saved is not built',
      data: { appId: null, stage: 'not_saved', saved: null },
      live: null,
      state: 'failed',
      line: 'App not built: the program still has errors',
    },
    {
      name: 'a stopped first build',
      data: { appId: null, stage: 'stopped', saved: null },
      live: null,
      state: 'failed',
      line: 'Build stopped',
    },
  ])('$name', ({ data, live, state, line }) => {
    const services = createTestShellServices();

    services.libraryIndex.setState({
      records:
        live === undefined
          ? null
          : new Map(live === null ? [] : [[live.id, live]]),
      missingChecked: new Set(live === null ? [APP_ID] : []),
    });

    render(
      <ShellServicesContext.Provider value={services}>
        <AppCard
          data={{ ...data, name: 'Errors', preview: null }}
          onOpen={vi.fn()}
        />
      </ShellServicesContext.Provider>,
    );

    const card = screen.getByRole('group', { name: 'Errors' });
    expect(card).toHaveAttribute('data-state', state);

    if (line === '') expect(card).not.toHaveAccessibleDescription();
    else expect(card).toHaveAccessibleDescription(line);
  });
});
