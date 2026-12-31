import { z } from 'zod';

import { RUN_CODE_TOOL } from '@overture-os/contracts';

import { checkCall } from './call-check';
import {
  PROCEDURE_READ_ONLY_TEXT,
  procedureReadTool,
} from './procedure-read-only';
import type { ToolCaller } from './tool';
import type { SessionTool } from './tool-registry';

const caller = { procedureReadOnly: true } as ToolCaller;
const normal = {} as ToolCaller;
const argsSchema = z.object({});

function mcp(readOnly: boolean): SessionTool {
  return {
    kind: 'external',
    name: 'mcp__logs__query',
    description: 'Query',
    inputSchema: { type: 'object' },
    mcp: { readOnly, inputSchema: { type: 'object' } },
  } as SessionTool;
}

function own(
  name: string,
  readOnly = false,
): Extract<SessionTool, { tool: unknown }> {
  return {
    kind: 'own',
    name,
    description: name,
    inputSchema: argsSchema,
    tool: {
      name,
      description: name,
      argsSchema,
      readOnly,
      mode: 'outside',
      execute: () =>
        Promise.resolve({ kind: 'done', outcome: 'success', text: '' }),
    },
  };
}

// The same check rules direct calls and MCP calls from code.
describe('procedure read-only scope', () => {
  it.each([
    ['read MCP', mcp(true), true],
    ['write MCP', mcp(false), false],
    ['start agent', own('start_agent'), false],
    ['write memory', own('remember'), false],
    ['read memory', own('read_memory', true), true],
    ['local list', own('task_update'), true],
    ['read script', own('script__collect'), true],
  ] as const)('%s', (_, tool, allowed) => {
    expect(procedureReadTool(tool, caller) !== null).toBe(allowed);

    const check = checkCall(
      { callId: 'call', toolName: tool.name, args: {} },
      { sessionTools: [tool], caller },
    );

    // The refusal is the operation's own, not that of an unknown tool.
    expect(check).toMatchObject(
      allowed
        ? { kind: 'allowed' }
        : { kind: 'refused', text: PROCEDURE_READ_ONLY_TEXT },
    );

    expect(procedureReadTool(tool, normal)).toBe(tool);
  });

  it('narrows run_code even if a conversation could approve a write', () => {
    const schema = z.object({ class: z.enum(['read', 'write']) });
    const reading = schema.extend({ class: z.literal('read') });
    const base = own(RUN_CODE_TOOL);

    const tool: SessionTool = {
      ...base,
      inputSchema: schema,
      tool: {
        ...base.tool,
        argsSchema: schema,
        confirmation: {
          kind: 'test_confirmation',
          editableArgs: false,
          content: () => ({}),
          withoutCard: { description: 'Read code', argsSchema: reading },
        },
      },
    };

    for (const runClass of ['read', 'write']) {
      const result = checkCall(
        { callId: 'call', toolName: tool.name, args: { class: runClass } },
        { sessionTools: [tool], caller },
      );

      expect(result.kind).toBe(runClass === 'read' ? 'allowed' : 'refused');
    }
  });

  it('refuses a saved write script before confirmation', () => {
    const base = own('script__write');

    const tool: SessionTool = {
      ...base,
      tool: {
        ...base.tool,
        confirmation: {
          kind: 'test_confirmation',
          editableArgs: false,
          content: () => ({}),
        },
      },
    };

    expect(procedureReadTool(tool, caller)).toBeNull();
  });
});
