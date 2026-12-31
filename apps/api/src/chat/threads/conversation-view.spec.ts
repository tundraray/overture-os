import type { AgentView as AgentsAgentView } from '@overture-os/agents';
import type { StepMessage } from '@overture-os/runtime';

import { toPending } from './conversation-view';

const CREATED = new Date('2026-11-14T10:00:00.000Z');

function agent(agentId: string, parentId: string | null): AgentsAgentView {
  return {
    agentId,
    parentId,
    rootId: 'root',
    depth: 0,
    name: 'Main chat',
    origin: null,
    description: `agent ${agentId}`,
    model: 'claude-haiku',
    status: 'working',
    failureReason: null,
    waitReason: null,
    forkedFrom: null,
    createdAt: CREATED,
    finishedAt: null,
  };
}

function message(seq: number, kind: string, payload: unknown): StepMessage {
  return {
    messageId: `m${seq}`,
    seq,
    kind,
    payload,
    createdAt: CREATED,
  };
}

describe('conversation view maps the pending queue', () => {
  it('pending: messages in queue order with their sources, an interrupt, a child_waiting and a question end left out', () => {
    const child = '00000000-0000-4000-8000-00000000000a';
    const question = '00000000-0000-4000-8000-00000000000b';
    const script = '00000000-0000-4000-8000-00000000000c';

    const messages = [
      message(5, 'child_finished', {
        taskId: question,
        status: 'completed',
        result: { approve: true },
        durationMs: 3,
      }),
      message(4, 'child_finished', {
        taskId: child,
        status: 'failed',
        failure: { reason: 'model_error', message: 'overloaded' },
        durationMs: 10,
      }),
      message(1, 'user_message', {
        text: 'hello',
        files: [],
        mentions: [],
        context: null,
      }),
      message(3, 'interrupt', {}),
      message(8, 'user_message', {
        text: 'sum up the day',
        trackerTaskId: 't1',
        files: [],
        mentions: [],
        context: null,
      }),
      message(6, 'child_waiting', { agentId: child, waitsFor: 'answer' }),
      message(2, 'agent_message', { text: 'from parent', fromAgentId: 'p' }),
      message(7, 'child_finished', {
        taskId: script,
        status: 'completed',
        result: { outcome: 'success', text: '42', output: null },
        durationMs: 40_000,
      }),
    ];

    expect(
      toPending(
        messages,
        [agent(child, 'root')],
        [{ id: script, title: 'Count errors' }],
        [{ decisionId: question }],
      ),
    ).toEqual([
      {
        messageId: 'm1',
        source: 'user',
        text: 'hello',
        files: [],
        mentions: [],
        createdAt: '2026-11-14T10:00:00.000Z',
      },
      {
        messageId: 'm2',
        source: 'parent',
        text: 'from parent',
        createdAt: '2026-11-14T10:00:00.000Z',
      },
      {
        messageId: 'm4',
        source: 'report',
        agentDescription: `agent ${child}`,
        createdAt: '2026-11-14T10:00:00.000Z',
      },
      {
        messageId: 'm7',
        source: 'report',
        agentDescription: 'Count errors',
        createdAt: '2026-11-14T10:00:00.000Z',
      },
    ]);
  });
});
