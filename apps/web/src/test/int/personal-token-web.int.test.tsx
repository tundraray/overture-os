import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it } from 'vitest';

import { type McpConnection } from '@overture-os/contracts';
import { threadList } from '@overture-os/contracts/testing';

import { server } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';
import { threadListHandler } from '@/test/web-handlers';

const API = 'http://api.test';
const SERVER = 'tracker';
const TOKEN = 'tracker-token-9f3a';

const NOT_CONNECTED: McpConnection = {
  server: SERVER,
  url: 'https://tracker.example/mcp',
  mode: 'token',
  status: 'needs_auth',
};

const CONNECTED: McpConnection = {
  server: SERVER,
  url: 'https://tracker.example/mcp',
  mode: 'token',
  status: 'connected',
  expiresAt: null,
  tasks: [],
};

const FAILURE = { statusCode: 500, message: 'Internal server error' };

describe('enterprise-access / personal-token - the token in "My access" and on the connect card', () => {
  afterEach(() => {
    server.events.removeAllListeners('request:start');
  });

  // Catches: «Save» not sending `PUT /api/mcp/connections/:server/token` with the token, the token left
  //   in the field after a failed save, or the row not turning connected after a saved one.
  it.each([
    { name: 'saved: the form closes and the row is connected', status: 204 },
    {
      name: 'refused: the form stays with an empty field and the error',
      status: 500,
    },
  ])('$name', async ({ status }) => {
    const bodies: unknown[] = [];
    let saved = false;

    server.use(
      threadListHandler(() => HttpResponse.json(threadList([]))),
      http.get(`${API}/api/mcp/connections`, () =>
        HttpResponse.json([saved ? CONNECTED : NOT_CONNECTED]),
      ),
      http.put(
        `${API}/api/mcp/connections/${SERVER}/token`,
        async ({ request }) => {
          bodies.push(await request.json());
          saved = status === 204;
          return status === 204
            ? new HttpResponse(null, { status })
            : HttpResponse.json(FAILURE, { status });
        },
      ),
    );

    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/account' });

    await user.click(
      await screen.findByRole('button', { name: 'Enter token' }),
    );

    const field = screen.getByLabelText(`Personal token ${SERVER}`);
    await user.type(field, TOKEN);
    // The connections section stands first on the page; the assistant's name below has its own "Save".
    await user.click(screen.getAllByRole('button', { name: 'Save' })[0]!);

    await waitFor(() => expect(bodies).toEqual([{ token: TOKEN }]));

    if (status === 204) {
      expect(
        await screen.findByRole('button', { name: 'Replace token' }),
      ).toBeInTheDocument();

      expect(screen.getByText('Connected')).toBeInTheDocument();
      expect(screen.queryByLabelText(`Personal token ${SERVER}`)).toBeNull();
    } else {
      expect(
        await screen.findByText(
          `Couldn't save the ${SERVER} token. Paste it again.`,
        ),
      ).toBeInTheDocument();

      expect(screen.getByLabelText(`Personal token ${SERVER}`)).toHaveValue('');
    }
  });
});
