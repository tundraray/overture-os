import { describe, expect, it } from 'vitest';

import { ApiRequestError } from '@overture-os/client';

import { isNotFound } from './admin-errors';
import { TabState } from './tab-state';
import { render, screen } from './test-support';
import type { Resource } from './use-resource';

const readFailed = (kind: 'not_found' | 'http', status: number) =>
  new ApiRequestError({
    kind,
    method: 'GET',
    path: '/api/schedules/s-1',
    status,
  });

const resource = (
  state: Pick<Resource<string | null>, 'status' | 'data' | 'error'>,
): Resource<string | null> => ({ ...state, reload: () => undefined });

// feed-widgets FW-03, MC-5, AC-04.6: the states every item tab shows. Catches: a deleted item (404 or `null` where the
// key points) offered "Try again", which can never succeed; a failed read told as "no longer exists", which closes
// a tab the next read would fill; the item drawn before it is read.
describe('TabState', () => {
  it.each<{
    name: string;
    state: Pick<Resource<string | null>, 'status' | 'data' | 'error'>;
    text: string;
    button: string | null;
  }>([
    {
      name: 'a read in progress',
      state: { status: 'loading', data: undefined, error: null },
      text: 'Loading…',
      button: null,
    },
    {
      name: 'nothing where the key points',
      state: { status: 'ready', data: null, error: null },
      text: 'This schedule no longer exists',
      button: 'Close tab',
    },
    {
      name: 'a 404',
      state: {
        status: 'error',
        data: undefined,
        error: readFailed('not_found', 404),
      },
      text: 'This schedule no longer exists',
      button: 'Close tab',
    },
    {
      name: 'a failed read',
      state: {
        status: 'error',
        data: undefined,
        error: readFailed('http', 500),
      },
      text: "Couldn't load.",
      button: 'Try again',
    },
    {
      name: 'the item read',
      state: { status: 'ready', data: 'Payments summary', error: null },
      text: 'Payments summary',
      button: null,
    },
  ])('$name shows «$text»', ({ state, text, button }) => {
    render(
      <TabState
        resource={resource(state)}
        gone="schedule"
        isNotFound={isNotFound}
        onClose={() => undefined}
      >
        {(item) => <p>{item}</p>}
      </TabState>,
    );

    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryAllByRole('button').map((b) => b.textContent)).toEqual(
      button === null ? [] : [button],
    );
  });
});
