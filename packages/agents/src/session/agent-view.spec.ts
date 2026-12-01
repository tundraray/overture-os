import type { AgentStatus } from '@overture-os/contracts';
import {
  type AgentStatusInput,
  agentStatus,
  reasoningText,
} from './agent-view';

// State Transitions (MC-3 labels) and KD-3: "Interrupted" is visible right after the command, from the
// pending `interrupt`, and after the step took it, from the session's mark. data-model design-runtime.md,
// Agent status, DC-38: `awaiting_confirmation` only while the agent waits for its children with an open question.
const PLAIN = {
  pendingInterrupt: false,
  sessionInterrupted: false,
  openQuestion: false,
};

describe('agent status is derived from the task status and the session mark', () => {
  it.each<[string, AgentStatusInput, AgentStatus]>([
    [
      'queued is working',
      { ...PLAIN, taskStatus: 'queued', waitReason: null },
      'working',
    ],
    [
      'running is working',
      { ...PLAIN, taskStatus: 'running', waitReason: null },
      'working',
    ],
    [
      'waiting for messages is working',
      { ...PLAIN, taskStatus: 'waiting', waitReason: 'messages' },
      'working',
    ],
    [
      'waiting for children with an open question awaits confirmation',
      {
        ...PLAIN,
        taskStatus: 'waiting',
        waitReason: 'children',
        openQuestion: true,
      },
      'awaiting_confirmation',
    ],
    [
      'waiting for children without an open question is working',
      { ...PLAIN, taskStatus: 'waiting', waitReason: 'children' },
      'working',
    ],
    [
      'queued with a pending interrupt is interrupted',
      {
        ...PLAIN,
        taskStatus: 'queued',
        waitReason: null,
        pendingInterrupt: true,
      },
      'interrupted',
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
      'completed',
      { ...PLAIN, taskStatus: 'completed', waitReason: null },
      'completed',
    ],
    ['failed', { ...PLAIN, taskStatus: 'failed', waitReason: null }, 'failed'],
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

// turn-context KD-3, AC-02.6: the employee reads only the reasoning text; a model that thinks by default answers
// `off` with a signed part of empty text, which must not show as an empty reasoning.
describe('the reasoning of an answer as the employee reads it', () => {
  const part = (text: string) => ({
    text,
    providerMetadata: { anthropic: { signature: 'sig' } },
    model: 'anthropic/claude-haiku-5-5',
  });
  it.each<[string, Parameters<typeof reasoningText>[0], string | null]>([
    ['an answer without parts', {}, null],
    ['a signed part with an empty text', { reasoning: [part('')] }, null],
    [
      'the texts of two parts, the empty one left out',
      { reasoning: [part('First.'), part(' '), part('Then.')] },
      'First.\n\nThen.',
    ],
  ])('%s', (_, answer, expected) => {
    expect(reasoningText(answer)).toBe(expected);
  });
});
