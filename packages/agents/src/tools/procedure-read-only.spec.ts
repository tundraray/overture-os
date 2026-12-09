import { z } from 'zod';
import { RUN_CODE_TOOL } from '@overture-os/contracts';

import { checkCall } from './call-check';
import { procedureReadTool } from './procedure-read-only';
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

function own(name: string, readOnly = false): SessionTool {
  return {
    kind: 'own',
    name,
    description: name,
    inputSchema: argsSchema,
    tool: { name, readOnly },
  } as SessionTool;
}

// AC-04: the same check rules direct calls and MCP calls from code.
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
    expect(check.kind).toBe(allowed ? 'allowed' : 'refused');
    expect(procedureReadTool(tool, normal)).toBe(tool);
  });

  it('narrows run_code even if a conversation could approve a write', () => {
    const schema = z.object({ class: z.enum(['read', 'write']) });
    const reading = schema.extend({ class: z.literal('read') });
    const tool = {
      ...own(RUN_CODE_TOOL),
      inputSchema: schema,
      tool: {
        name: RUN_CODE_TOOL,
        confirmation: {
          withoutCard: { description: 'Read code', argsSchema: reading },
        },
      },
    } as SessionTool;
    for (const runClass of ['read', 'write']) {
      const result = checkCall(
        { callId: 'call', toolName: tool.name, args: { class: runClass } },
        { sessionTools: [tool], caller },
      );
      expect(result.kind).toBe(runClass === 'read' ? 'allowed' : 'refused');
    }
  });

  it('refuses a saved write script before confirmation', () => {
    const tool = {
      ...own('script__write'),
      tool: { name: 'script__write', confirmation: {} },
    } as SessionTool;
    expect(procedureReadTool(tool, caller)).toBeNull();
  });
});
