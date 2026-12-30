import type {
  CanUseTool,
  PermissionResult,
} from '@anthropic-ai/claude-agent-sdk';
import type { CliPermission } from '@overture-os/contracts';
import { z } from 'zod';
import type { CliReply, CliTurnRun } from '../adapter';
import { shownPath } from '../event-text';
import { answersOf, mcpToolOf, textPart } from './calls';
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

function sessionOf({
  suggestions = [],
  suppressAlwaysAllowRule,
}: Asked): CliPermission['session'] {
  if (suppressAlwaysAllowRule || suggestions.length === 0) return 'none';
  return suggestions.some(({ type }) => type === 'setMode')
    ? 'all_edits'
    : 'same';
}

/** The card about a tool the program asks to use. */
export function permissionOf(
  tool: string,
  input: Input,
  asked: Asked,
  folder: string,
): CliPermission {
  const target = TargetSchema.safeParse(input).data ?? {};
  const path =
    target.file_path ??
    target.notebook_path ??
    asked.blockedPath ??
    target.path;
  const subject = SUBJECTS[tool];
  const mcp = mcpToolOf(tool);
  const name = mcp ? `${mcp.server} · ${mcp.tool}` : tool;
  const whole = `${name} ${JSON.stringify(input)}`;
  const targets: Record<CliPermission['subject'], string | undefined> = {
    edit: path && shownPath(folder, path),
    outside: path && shownPath(folder, path),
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
    session: sessionOf(asked),
  };
}

/**
 * The answer to the program. What the user allows until the reply ends stays in the session: the program itself offers
 * to keep it in the settings of the project.
 */
export function permissionResult(
  reply: CliReply,
  input: Input,
  suggestions: Asked['suggestions'],
): PermissionResult {
  switch (reply.kind) {
    case 'allow':
      return { behavior: 'allow', updatedInput: input };
    case 'allow_session':
      return {
        behavior: 'allow',
        updatedInput: input,
        updatedPermissions: suggestions?.map((update) => ({
          ...update,
          destination: 'session',
        })),
      };
    case 'form':
      return {
        behavior: 'allow',
        updatedInput: { ...input, answers: answersOf(input, reply.answers) },
      };
    default:
      return {
        behavior: 'deny',
        message:
          (reply.kind === 'deny' && reply.comment) || 'The user declined this.',
      };
  }
}

/** Answers the program's requests with the decisions of the user. */
export function answerRequests(
  { folder, ask, logger }: Pick<CliTurnRun, 'folder' | 'ask' | 'logger'>,
  translator: Translator,
): CanUseTool {
  return async (tool, input, options) => {
    const { toolUseID: callId, agentID, signal, suggestions } = options;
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
    const result = permissionResult(reply, input, suggestions);
    if (result.behavior === 'deny') translator.refuse(callId);
    logger.info('claude code request answered', {
      callId,
      answer: reply.kind,
    });
    return result;
  };
}
