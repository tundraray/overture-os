import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import {
  type LibraryChoices,
  type TrainingState,
} from '@overture-os/contracts';
import {
  deepAgentContent,
  fixtureId,
  threadList,
} from '@overture-os/contracts/testing';

import { recordDetail } from '@/test/fixtures';
import { server } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';
import { threadListHandler } from '@/test/web-handlers';

const API = 'http://api.test';
const AGENT_ID = fixtureId(81);
const TRAINING_ID = fixtureId(82);
const AGENT_NAME = 'Order review';

/** The page of Anna's self-learning deep agent, with the reads the record page makes. */
function recordPageHandlers() {
  return [
    threadListHandler(() => HttpResponse.json(threadList([]))),
    http.get(`${API}/api/library/${AGENT_ID}`, () =>
      HttpResponse.json(
        recordDetail({
          id: AGENT_ID,
          kind: 'deep_agent',
          name: AGENT_NAME,
          content: deepAgentContent({ selfLearning: true }),
        }),
      ),
    ),
    http.get(`${API}/api/library/choices`, () =>
      HttpResponse.json({
        servers: ['logs'],
        defaultModel: 'anthropic/claude-haiku-4-5',
        defaultMaxTurns: 40,
      } satisfies LibraryChoices),
    ),
    http.get(`${API}/api/library/${AGENT_ID}/training`, () =>
      HttpResponse.json({
        canTrain: true,
        selfLearning: true,
        running: null,
        lastFinished: null,
      } satisfies TrainingState),
    ),
  ];
}

describe('self-learning / training-web - integration (jsdom + MSW)', () => {
  // Catches: a started training that does not open its conversation.
  it('a started training opens its conversation', async () => {
    server.use(
      ...recordPageHandlers(),
      http.post(`${API}/api/library/${AGENT_ID}/training`, () =>
        HttpResponse.json({ trainingId: TRAINING_ID }, { status: 201 }),
      ),
    );

    const user = userEvent.setup();
    const { router } = renderWithRuntime({ pathname: `/library/${AGENT_ID}` });

    await user.click(await screen.findByRole('button', { name: 'Train' }));
    const start = await screen.findByRole('button', { name: 'Start training' });
    await user.click(start);

    await vi.waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(`/chat/${TRAINING_ID}`),
    );
  });
});
