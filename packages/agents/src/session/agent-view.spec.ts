import type { AgentStatus } from '@overture-os/contracts';

import { agentStatus, type AgentStatusInput } from './agent-view';

const PLAIN = {
  pendingInterrupt: false,
  sessionInterrupted: false,
};

describe('agent status is derived from the task status and the session mark', () => {
  it.each<[string, AgentStatusInput, AgentStatus]>([
    [
      'held by its question awaits confirmation',
      { ...PLAIN, taskStatus: 'waiting', waitReason: 'children' },
      'awaiting_confirmation',
    ],
    [
      'waiting for messages is working',
      { ...PLAIN, taskStatus: 'waiting', waitReason: 'messages' },
      'working',
    ],
    [
      'running with a pending interrupt is interrupted',
      {
        ...PLAIN,
        taskStatus: 'running',
        waitReason: null,
        pendingInterrupt: true,
      },
      'interrupted',
    ],
    [
      'waiting for messages with the session mark is interrupted',
      {
        ...PLAIN,
        taskStatus: 'waiting',
        waitReason: 'messages',
        sessionInterrupted: true,
      },
      'interrupted',
    ],
    [
      'stopped, even with a stale interrupted mark',
      {
        ...PLAIN,
        taskStatus: 'stopped',
        waitReason: null,
        sessionInterrupted: true,
      },
      'stopped',
    ],
  ])('%s', (_, input, expected) => {
    expect(agentStatus(input)).toBe(expected);
  });
});
