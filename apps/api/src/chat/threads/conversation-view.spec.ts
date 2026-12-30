import type {
  AgentConfirmation,
  AgentView as AgentsAgentView,
  RunOrigin,
} from '@overture-os/agents';
import type { StepMessage } from '@overture-os/runtime';
import {
  toAgentTree,
  toAgentView,
  toConfirmation,
  toPending,
} from './conversation-view';

const CREATED = new Date('2026-11-14T10:00:00.000Z');
const RESOLVED = new Date('2026-11-14T10:05:00.000Z');
const RECORD_ID = 'fb06f3c1-a1be-4167-9896-f0d0fba21a89';
const AUTHOR_ID = '0b4f1c2e-3d5a-4e6f-8a7b-9c0d1e2f3a4b';

/** A deep agent's step: a colleague's record, its subagent named. */
const STEP_ORIGIN: RunOrigin = {
  recordId: RECORD_ID,
  kind: 'deep_agent',
  version: 3,
  name: 'Incident review',
  author: { id: AUTHOR_ID, name: 'Anna' },
  builtinKey: null,
  subagent: 'gather',
};

function agent(
  agentId: string,
  parentId: string | null,
  origin: RunOrigin | null = null,
): AgentsAgentView {
  return {
    agentId,
    parentId,
    rootId: 'root',
    depth: 0,
    name: origin?.name ?? 'Main chat',
    origin,
    firstRun: false,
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

/** A card of a kind without a form. */
type PlainCard = Exclude<
  AgentConfirmation,
  {
    kind:
      | 'agents.question'
      | 'agents.elicitation'
      | 'agents.cli_permission'
      | 'agents.cli_plan'
      | 'agents.cli_start';
  }
>;

function confirmation(overrides: Partial<PlainCard>): PlainCard {
  return {
    decisionId: 'd1',
    agentId: 'a1',
    callId: 'call-1',
    description: 'agent a1',
    kind: 'agents.tool_confirmation',
    tool: 'create_issue',
    server: 'jira',
    args: { summary: 'Bug' },
    content: { toolDescription: 'Creates an issue' },
    status: 'open',
    resolution: null,
    createdAt: CREATED,
    resolvedAt: null,
    ...overrides,
  };
}

function message(seq: number, kind: string, payload: unknown): StepMessage {
  return {
    messageId: `m${seq}`,
    seq,
    kind,
    payload,
    revive: false,
    createdAt: CREATED,
  };
}

// AC-17.3 (a decision request as the card shows it, with the asking agent's origin), AC-24.1 (the
// conversation's agent tree), KD-4: the conversation view's mapping of agents and runtime views; every
// Date is ISO.
describe('conversation view maps confirmations, the agent tree and the pending queue', () => {
  it("confirmation: an open MCP request of a deep agent step carries the step's origin", () => {
    const views = [agent('root', null), agent('a1', 'root', STEP_ORIGIN)];
    expect(toConfirmation(confirmation({}), views)).toEqual({
      decisionId: 'd1',
      agentId: 'a1',
      callId: 'call-1',
      description: 'agent a1',
      origin: STEP_ORIGIN,
      kind: 'agents.tool_confirmation',
      tool: 'create_issue',
      server: 'jira',
      args: { summary: 'Bug' },
      content: { toolDescription: 'Creates an issue' },
      status: 'open',
      resolution: null,
      createdAt: '2026-11-14T10:00:00.000Z',
      resolvedAt: null,
    });
  });

  it('confirmation: a request of the root has no origin', () => {
    const request = confirmation({ agentId: 'root' });
    expect(toConfirmation(request, [agent('root', null)]).origin).toBeNull();
  });

  // AC-17.1, AC-15.6: the record a run started from, with its author and subagent, and the first-run
  // mark; the author's `disabled`, which an origin read through a version's agent may carry, never reaches the web.
  it('agent: name, origin with author and subagent, firstRun; no author.disabled; dates are ISO', () => {
    const origin = {
      ...STEP_ORIGIN,
      author: { id: AUTHOR_ID, name: 'Anna', disabled: true },
    };
    const step = {
      ...agent('s1', 'c1', origin),
      firstRun: true,
      finishedAt: RESOLVED,
    };

    expect(toAgentView(step)).toEqual({
      agentId: 's1',
      parentId: 'c1',
      rootId: 'root',
      depth: 0,
      name: 'Incident review',
      origin: STEP_ORIGIN,
      firstRun: true,
      description: 'agent s1',
      model: 'claude-haiku',
      status: 'working',
      failureReason: null,
      waitReason: null,
      forkedFrom: null,
      createdAt: '2026-11-14T10:00:00.000Z',
      finishedAt: '2026-11-14T10:05:00.000Z',
    });
  });

  it('tree: five agents with a grandchild, without the root, each level in creation order', () => {
    const views = [
      agent('root', null),
      agent('a', 'root'),
      agent('b', 'root'),
      agent('a1', 'a'),
      agent('c', 'root'),
    ];

    const ids = (nodes: ReturnType<typeof toAgentTree>): unknown =>
      nodes.map((node) => ({ id: node.agentId, children: ids(node.children) }));
    expect(ids(toAgentTree(views, 'root'))).toEqual([
      { id: 'a', children: [{ id: 'a1', children: [] }] },
      { id: 'b', children: [] },
      { id: 'c', children: [] },
    ]);
  });

  // data-model design-runtime.md: an interrupt and a question's end are left out; turn-context KD-6: so is a
  // subagent's `child_waiting`, which would otherwise throw as an unknown kind.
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
        status: 'failed',
        createdAt: '2026-11-14T10:00:00.000Z',
      },
      {
        messageId: 'm7',
        source: 'report',
        agentDescription: 'Count errors',
        status: 'completed',
        createdAt: '2026-11-14T10:00:00.000Z',
      },
    ]);
  });
});
