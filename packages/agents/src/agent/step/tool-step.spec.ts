import { z } from 'zod';

import { createLogger } from '@overture-os/common';
import type { StepContext, StepEffects } from '@overture-os/runtime';

import type { CallState } from '../../session/call-state';
import { done, type AgentTool, type Attendance } from '../../tools/tool';
import type { SessionTool } from '../../tools/tool-registry';
import { ToolRunner } from '../../tools/tool-runner';
import type { AgentState } from '../agent-state';
import type { BaseAgent } from '../base-agent';

import { runToolStep } from './tool-step';

/** Commits a step with one call of a tool only the user's own turn makes: whether the tool ran, and how the call ended. */
async function callIn(attendance: Attendance) {
  let ran = false;
  const endings: { outcome: string; refusalReason?: string }[] = [];
  const argsSchema = z.object({});

  const tool: AgentTool = {
    name: 'manage_task',
    description: 'Change a task',
    argsSchema,
    mode: 'in_commit',
    attendedOnly: true,
    execute: async () => {
      ran = true;
      return done('Changed');
    },
  };

  const listed: SessionTool = {
    kind: 'external',
    name: tool.name,
    description: tool.description,
    inputSchema: argsSchema,
    tool,
  };

  const startedBy =
    attendance.kind === 'tracker_task' ? attendance.trackerTaskId : undefined;

  const access =
    attendance.kind === 'tracker_task' ? attendance.access : undefined;

  const callRecords = {
    close: async (_caller: unknown, _call: unknown, ending: never) => {
      endings.push(ending);
      return undefined;
    },
  };

  const agent = {
    runner: new ToolRunner(callRecords as never, {} as never, {} as never),
    callRecords,
    caller: { ownerId: 'anna', rootId: 'chat-1', attendance: { kind: 'user' } },
    input: {
      grantingTaskIds: startedBy === undefined ? undefined : [startedBy],
    },
    definition: { skills: [] },
    library: { listVisible: async () => [] },
    ownTools: {},
    usesPluginActions: false,
    promptBlocks: { taskAccess: async () => access },
    history: { append: async () => undefined },
    sessions: { getMany: async () => new Map() },
    cardHolds: true,
    cardDescription: async () => '',
    closeDelegated: async () => [],
    delegates: () => false,
    operationValue: () => undefined,
  } as unknown as BaseAgent;

  const call = {
    callId: 'call-1',
    origin: { kind: 'model' },
    tool: tool.name,
    server: null,
    args: {},
    state: 'requested',
    delegation: null,
    result: null,
  } as unknown as CallState;

  const step = await runToolStep(
    agent,
    {
      taskId: 'agent-1',
      rootId: 'chat-1',
      ownerId: 'anna',
      messages: [],
      signal: new AbortController().signal,
      logger: createLogger({ sinks: [], minLevel: 'error' }),
    } as unknown as StepContext,
    { session: {}, entries: [], requestStart: null } as unknown as AgentState,
    [call],
    { tools: [listed], connectable: [] },
  );

  await step.commit?.({
    savepoint: async (work: () => Promise<unknown>) => ({
      ok: true,
      value: await work(),
    }),
  } as unknown as StepEffects);

  return { ran, endings };
}

// Red if a task's run at its time changes the user's tasks, with any access, or the user's own turn cannot.
it.each<{
  name: string;
  attendance: Attendance;
  ran: boolean;
  ending: object;
}>([
  {
    name: "is refused in a task's run that only reads",
    attendance: {
      kind: 'tracker_task',
      trackerTaskId: 'night',
      access: 'read',
    },
    ran: false,
    ending: { outcome: 'refused', refusalReason: 'unattended' },
  },
  {
    name: "is refused in a task's run with full access",
    attendance: {
      kind: 'tracker_task',
      trackerTaskId: 'night',
      access: 'full',
    },
    ran: false,
    ending: { outcome: 'refused', refusalReason: 'unattended' },
  },
  {
    name: "runs in the user's turn",
    attendance: { kind: 'user' },
    ran: true,
    ending: { outcome: 'success' },
  },
])(
  "a tool only the user's own turn calls $name",
  async ({ attendance, ran, ending }) => {
    const step = await callIn(attendance);
    expect(step.ran).toBe(ran);
    expect(step.endings).toEqual([expect.objectContaining(ending)]);
  },
);
