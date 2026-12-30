import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { ApiRequestError, type SendContext } from '@overture-os/client';
import { runningLink } from './features/library/library-errors';
import { trainerRefusal } from './reply-error';
import { sendRefusalText, startRefusal } from './send-refusal';
import { render, testTranslator } from './test-support';

const t = testTranslator('errors');

type RefusalBody = {
  reason?: string;
  model?: string | null;
  testRun?: { id: string; title: string };
};

const refused = (
  status: number,
  code: string,
  body: RefusalBody = {},
): ApiRequestError =>
  new ApiRequestError({
    kind: status === 404 ? 'not_found' : 'http',
    method: 'POST',
    path: '/api/threads/t1/messages',
    status,
    code,
    ...body,
  });

const TEST_RUN = { testRun: { id: 'run-1', title: 'Invoice triage' } };
const RUNNING_LINK =
  '<a class="underline underline-offset-2" href="/chat/run-1">Invoice triage</a>';

const markup = (text: ReactNode): string | null =>
  text === null ? null : render(text).container.innerHTML;

// Catches: a trainer's refusal read as a deleted agent; a text where the general failed send line should stand.
describe('sendRefusalText', () => {
  it.each<[string, unknown, SendContext, string | null]>([
    [
      'a message with a deep agent that is gone',
      refused(404, 'RECORD_NOT_FOUND'),
      { where: 'message', kind: 'deep_agent' },
      "The deep agent isn't available: it was deleted or closed to you",
    ],
    [
      'no connection → the general line',
      new ApiRequestError({
        kind: 'network',
        method: 'POST',
        path: '/api/threads/t1/messages',
      }),
      { where: 'message', kind: 'agent' },
      null,
    ],
    [
      'a refused first message names the model',
      refused(409, 'START_REFUSED', {
        reason: 'model_not_allowed',
        model: 'anthropic/claude-haiku-5-5',
      }),
      { where: 'first_message' },
      "The Haiku model isn't available to you — the chat didn't start",
    ],
    [
      'a refused first message without a model → the general line',
      refused(409, 'START_REFUSED', {
        reason: 'model_not_allowed',
        model: null,
      }),
      { where: 'first_message' },
      null,
    ],
    [
      'a training is running',
      refused(409, 'TRAINING_RUNNING'),
      { where: 'message', name: 'Invoice bot' },
      "Couldn't send: training “Invoice bot” is in progress — continue after it.",
    ],
    [
      'a check is running in the trainer’s conversation',
      refused(409, 'TEST_RUN_RUNNING', TEST_RUN),
      { where: 'message', name: 'Invoice bot' },
      `Couldn't send: check “${RUNNING_LINK}” is already running — wait for its result or stop it.`,
    ],
    [
      'the trained agent was deleted',
      refused(409, 'TRAINER_NOT_ACCEPTING', { reason: 'agent_deleted' }),
      { where: 'message' },
      "Couldn't send: the agent was deleted.",
    ],
    [
      'the trainer is working → the general line',
      refused(409, 'TRAINER_NOT_ACCEPTING', { reason: 'working' }),
      { where: 'message' },
      null,
    ],
    [
      'a test run is running when a message starts another',
      refused(409, 'TEST_RUN_RUNNING', TEST_RUN),
      { where: 'test_run' },
      `A test run “${RUNNING_LINK}” is already running — wait for its result or stop it.`,
    ],
  ])('%s', (_, error, context, expected) => {
    expect(markup(sendRefusalText(t, error, context, runningLink))).toBe(
      expected,
    );
  });
});

// Catches: a retry that says "send"; a line under «Try again» of a conversation the re-read view closes.
describe('trainerRefusal of a retry', () => {
  it.each<[string, { code: string; reason?: string }, string | null]>([
    [
      'the role may no longer train',
      { code: 'TRAINING_FORBIDDEN' },
      "Couldn't retry: your role can no longer train this agent.",
    ],
    [
      'the agent was deleted → no line',
      { code: 'TRAINER_NOT_ACCEPTING', reason: 'agent_deleted' },
      null,
    ],
  ])('%s', (_, error, expected) => {
    expect(
      markup(trainerRefusal(t, error, 'retry', 'Invoice bot', runningLink)),
    ).toBe(expected);
  });
});

// Catches: a restart refused for the model that does not offer to open the record, or names the wrong way out.
describe('startRefusal', () => {
  it.each([
    [
      'the model is not allowed, own agent',
      'model_not_allowed',
      { kind: 'agent', own: true },
      "The Sonnet model isn't available to you — the agent didn't start. Open it and choose another model",
    ],
    [
      'the provider has no key',
      'provider_key_missing',
      { kind: 'deep_agent', own: false },
      "The Sonnet model's provider has no key — the deep agent didn't start",
    ],
  ] as const)('%s', (_, reason, context, text) => {
    const error = refused(409, 'START_REFUSED', {
      reason,
      model: 'anthropic/claude-sonnet-5-5',
    });
    expect(startRefusal(t, error, context)).toEqual({ text, open: true });
  });
});
