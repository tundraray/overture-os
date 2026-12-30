import { describe, expect, it } from 'vitest';

import type { TaskStatus, WaitReason } from '@overture-os/contracts';
import { QUESTION_TASK_TYPE, type Task } from '@overture-os/runtime';

import { interruptActionOf, isRetryable } from './control-rules';

// turn-context AC-04.3, AC-04.6: the one rule of the retry route and the view's `retryable`.
describe('isRetryable', () => {
  it.each([
    ['failed by the model', 'failed', 'model_error', true],
    ['failed without a reason', 'failed', null, true],
    ['failed by the quota', 'failed', 'quota_exhausted', false],
    ['failed by a disabled account', 'failed', 'owner_disabled', false],
    ['failed by a refusal of the model', 'failed', 'model_refused', false],
    ['failed by an empty answer', 'failed', 'empty_answer', true],
    ['working again after a retry', 'working', null, false],
  ])('%s → %s', (_, status, failureReason, expected) => {
    expect(isRetryable({ status, failureReason })).toBe(expected);
  });
});

describe('interruptActionOf', () => {
  const at = new Date(0);
  const task = (
    taskId: string,
    fields: Pick<Task, 'type' | 'parentId' | 'status' | 'waitReason'>,
  ): Task => ({
    taskId,
    ownerId: 'u1',
    rootId: 'root',
    depth: fields.parentId === null ? 0 : 1,
    stepNo: 1,
    result: null,
    failure: null,
    createdAt: at,
    updatedAt: at,
    finishedAt: null,
    input: {},
    ...fields,
  });
  const root = (status: TaskStatus, waitReason: WaitReason | null) =>
    task('root', { type: 'chat', parentId: null, status, waitReason });
  const question = (status: TaskStatus) =>
    task('q1', {
      type: QUESTION_TASK_TYPE,
      parentId: 'root',
      status,
      waitReason: status === 'waiting' ? 'human' : null,
    });
  const subagent = task('a1', {
    type: 'agent',
    parentId: 'root',
    status: 'running',
    waitReason: null,
  });

  it.each([
    [
      'a working agent gets the interrupt message',
      root('running', null),
      [],
      'interrupt',
    ],
    [
      'an agent waiting for messages is left as it is',
      root('waiting', 'messages'),
      [],
      'nothing',
    ],
    [
      'an agent waiting for messages beside its open request gets the interrupt message',
      root('waiting', 'messages'),
      [question('waiting'), subagent],
      'interrupt',
    ],
    [
      'an agent waiting for the answer to its request is stopped',
      root('waiting', 'children'),
      [question('waiting'), subagent],
      'stop',
    ],
    [
      'an agent waiting only for its sub-agents gets the interrupt message',
      root('waiting', 'children'),
      [question('completed'), subagent],
      'interrupt',
    ],
  ] as const)('%s', (_, agent, below, expected) => {
    expect(interruptActionOf(agent, [agent, ...below])).toBe(expected);
  });
});
