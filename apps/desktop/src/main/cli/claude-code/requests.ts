import { relative, resolve } from 'node:path';
import type {
  CanUseTool,
  PermissionResult,
  PermissionUpdate,
} from '@anthropic-ai/claude-agent-sdk';
import type { CliPermission } from '@overture-os/contracts';
import { z } from 'zod';
import type { CliReply, CliTurnRun } from '../adapter';
import { shownPath, textPart } from '../event-text';
import { answersOf, mcpToolOf } from './calls';
import type { Translator } from './translator';

type Input = Record<string, unknown>;
type Asked = Pick<
  Parameters<CanUseTool>[2],
  'suggestions' | 'suppressAlwaysAllowRule' | 'blockedPath' | 'decisionReason'
>;

/** What a card about a tool is about; any other tool is shown as a command with its arguments. */
const SUBJECTS: Partial<Record<string, CliPermission['subject']>> = {
  Edit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  Read: 'outside',
  Grep: 'outside',
  Glob: 'outside',
  WebFetch: 'network',
  WebSearch: 'network',
  SandboxNetworkAccess: 'network',
};

const TargetSchema = z.object({
  command: z.string().optional(),
  file_path: z.string().optional(),
  notebook_path: z.string().optional(),
  path: z.string().optional(),
  url: z.string().optional(),
  query: z.string().optional(),
  host: z.string().optional(),
  description: z.string().optional(),
});

/** What the program suggests to allow until the reply ends; whatever else it suggests is left out. */
function allowedUntilEnd({
  suggestions = [],
  suppressAlwaysAllowRule,
}: Asked): PermissionUpdate[] {
  if (suppressAlwaysAllowRule) return [];
  return suggestions
    .filter(
      (update) =>
        update.type === 'addDirectories' ||
        (update.type === 'addRules' && update.behavior === 'allow') ||
        (update.type === 'setMode' && update.mode === 'acceptEdits'),
    )
    .map((update) => ({ ...update, destination: 'session' }));
}

function sessionOf(updates: PermissionUpdate[]): CliPermission['session'] {
  if (updates.length === 0) return 'none';
  return updates.some(({ type }) => type === 'setMode') ? 'all_edits' : 'same';
}

/** The path the tool names, and the one it leads to through a link. */
function pathOf(
  folder: string,
  named: string | undefined,
  real: string | undefined,
): string | undefined {
  const shown = [named, real]
    .filter((path) => path !== undefined)
    .map((path) => shownPath(folder, path));
  const isOne =
    named === undefined ||
    real === undefined ||
    relative(resolve(folder, named), resolve(folder, real)) === '';
  return isOne ? shown[0] : shown.join(' → ');
}

/** The card about a tool the program asks to use. */
function permissionOf(
  tool: string,
  input: Input,
  asked: Asked,
  folder: string,
): Omit<CliPermission, 'session'> {
  const target = TargetSchema.safeParse(input).data ?? {};
  const path = pathOf(
    folder,
    target.file_path ?? target.notebook_path ?? target.path,
    asked.blockedPath,
  );
  const subject = SUBJECTS[tool];
  const mcp = mcpToolOf(tool);
  const name = mcp ? `${mcp.server} · ${mcp.tool}` : tool;
  const whole = `${name} ${JSON.stringify(input)}`;
  const targets: Record<CliPermission['subject'], string | undefined> = {
    edit: path,
    outside: path,
    network: target.url ?? target.query ?? target.host,
    command: target.command,
  };
  const reason = [target.description, asked.decisionReason]
    .filter(Boolean)
    .join('\n');
  return {
    subject: subject ?? 'command',
    target: textPart(targets[subject ?? 'command'] ?? whole).text,
    ...(reason !== '' && { reason }),
  };
}

/** The answer to the program. `updates` — what the user may allow until the reply ends. */
function permissionResult(
  reply: CliReply,
  input: Input,
  updates: PermissionUpdate[],
): PermissionResult {
  switch (reply.kind) {
    case 'allow':
      return { behavior: 'allow', updatedInput: input };
    case 'allow_session':
      return {
        behavior: 'allow',
        updatedInput: input,
        updatedPermissions: updates,
      };
    case 'form':
      return {
        behavior: 'allow',
        updatedInput: { ...input, answers: answersOf(input, reply.answers) },
      };
    default:
      return { behavior: 'deny', message: 'The user declined this.' };
  }
}

/** Answers the program's requests with the decisions of the user. */
export function answerRequests(
  { folder, ask, logger }: Pick<CliTurnRun, 'folder' | 'ask' | 'logger'>,
  translator: Translator,
): CanUseTool {
  return async (tool, input, options) => {
    const { toolUseID: callId, agentID, signal } = options;
    const { call, subagentTask } = translator.asked(
      callId,
      tool,
      input,
      agentID,
    );
    // Questions that no form can hold.
    if (tool === 'AskUserQuestion' && call?.name !== 'cli_question') {
      translator.refuse(callId);
      translator.notice({ kind: 'unknown_request', title: tool });
      return {
        behavior: 'deny',
        message: 'These questions cannot be shown to the user. Ask in text.',
      };
    }
    const updates = allowedUntilEnd(options);
    const request = () => {
      switch (call?.name) {
        case 'cli_question':
          return {
            kind: 'question' as const,
            callId,
            questions: call.args.questions,
          };
        case 'cli_plan':
          return { kind: 'plan' as const, callId, text: call.args.text };
        default:
          return {
            kind: 'permission' as const,
            callId,
            ...permissionOf(tool, input, options, folder),
            session: sessionOf(updates),
            ...(subagentTask !== undefined && { subagentTask }),
          };
      }
    };
    let reply: CliReply;
    try {
      reply = await ask(request(), signal);
    } catch {
      // The program no longer waits, or the turn is over; the log of the turn tells which.
      return { behavior: 'deny', message: 'Nobody answered.' };
    }
    const result = permissionResult(reply, input, updates);
    if (result.behavior === 'deny') translator.refuse(callId);
    logger.info('claude code request answered', {
      callId,
      answer: reply.kind,
    });
    return result;
  };
}
