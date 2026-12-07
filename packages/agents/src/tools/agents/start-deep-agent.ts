import type { Logger } from '@overture-os/common';
import {
  AGENTS_BRIEF_CONFIRMATION,
  type ChipRecord,
  type FileSummary,
  RecordNameSchema,
  START_DEEP_AGENT_TOOL,
} from '@overture-os/contracts';
import type { z } from 'zod';

import type {
  NamedStartRequest,
  NamedStartResolution,
  StartRefusal,
} from '../../start/resolve-start';
import type { History } from '../../session/history';
import type { Sessions } from '../../session/sessions';
import { FILE_NOT_FOUND } from '../../files/agent-files';
import type { ConversationFiles } from '../../files/conversation-files';
import { briefJson, DeepAgentBriefSchema } from '../../start/brief';
import type { InCommitAgentTool } from '../tool';
import { CHILD_FILES_ARG, CHOSEN_RULE, WAITING_RULE } from './start-agent';
import { startChild, startLogFields } from './start-child';

/** Arguments of `start_deep_agent`: the name of the deep agent and the brief. */
const StartDeepAgentArgsSchema = DeepAgentBriefSchema.extend({
  deepAgent: RecordNameSchema.describe(
    'The name of the deep agent to start, as the list below gives it',
  ),
  files: CHILD_FILES_ARG,
});
export type StartDeepAgentArgs = z.infer<typeof StartDeepAgentArgsSchema>;

export interface StartDeepAgentDeps {
  /**
   * The start procedure by name (data-model design-agents.md, KD-5): the deep agent's version and model on
   * behalf of the user.
   */
  resolveNamedStart(request: NamedStartRequest): Promise<NamedStartResolution>;
  /** The records chosen for the message the call answers are read from the caller's history. */
  readonly history: Pick<History, 'answeredRecords'>;
  /** Writes the `access_denied` record of a start refused for its model; asked only when that refusal is the outcome. */
  auditStartRefusal(refusal: StartRefusal): Promise<void>;
  /** Writes the deep agent's session in the commit that spawns its task. */
  readonly sessions: Pick<Sessions, 'ensureSession'>;
  /** The files of the call are checked against the caller's (conversation-files DC-11). */
  readonly files: Pick<ConversationFiles, 'givenBy'>;
  /** `AGENT_MAX_DEPTH`. */
  readonly maxDepth: number;
  readonly logger: Logger;
}

/** What `prepare` hands `execute`: the start procedure's answer and when the start began (the log's duration). */
export interface PreparedDeepAgentStart {
  readonly resolution: NamedStartResolution;
  /** The records chosen for the message the call answers. */
  readonly chosen: readonly ChipRecord[];
  /** The summaries of the call's `files`; `undefined` when the caller does not see one of them. */
  readonly files: FileSummary[] | undefined;
  readonly startedAt: number;
}

type DeepAgentRefusalReason = StartRefusal['reason'] | 'not_allowed';

/** DC-27: the name of an agent is started by `start_agent`, never by this tool. */
const AGENT_NAME_TEXT =
  'This name is an agent, not a deep agent: start it with start_agent.';

/** The tool's own text; `describeStartDeepAgent` appends the deep agents the chat offers. */
const DESCRIPTION = [
  'Start a deep agent on a brief. The call shows the user the brief to confirm, edit or reject;',
  'the deep agent starts only after the user confirms it, and the result names its run id.',
].join('\n');

/** The description of `start_deep_agent` with the chat's listing: the tool's own text, then the deep agents the chat offers. */
function describeStartDeepAgent(deepAgents: readonly string[]): string {
  const lines =
    deepAgents.length === 0
      ? ['(none)']
      : deepAgents.map((line) => `- ${line}`);
  return [
    DESCRIPTION,
    'Deep agents you may start, by name:',
    ...lines,
    "A name not listed here still starts the deep agent of that name the user can see — their own first, then a colleague's, then a system one; only a name none of these has starts a temporary deep agent under that name, on the brief.",
    CHOSEN_RULE,
  ].join('\n');
}

/**
 * `start_deep_agent` (deep-agents KD-2; data-model design-agents.md, KD-5): a built-in tool of the root.
 * `agents` asks the user for a decision on the brief; after a confirmation `prepare` resolves the deep
 * agent the confirmed name starts on behalf of the user — the record he chose for the message the call
 * answers, when it is that record's name, else the winner of the name among the deep agents he sees, else a
 * temporary deep agent under that name — before the commit (ADR-0017), and `execute` starts it
 * as a child of the caller on its version, with the whole team. A refusal is the call's result: the name of
 * an agent the user sees (`not_allowed`, DC-27), then a model that is not allowed, has no ready provider
 * or none chosen; nothing starts. Only a refused model is audited.
 */
export function createStartDeepAgentTool(
  deps: StartDeepAgentDeps,
): InCommitAgentTool<StartDeepAgentArgs, PreparedDeepAgentStart> {
  const logger = deps.logger.child({ service: 'agents.start_deep_agent' });

  return {
    name: START_DEEP_AGENT_TOOL,
    description: DESCRIPTION,
    argsSchema: StartDeepAgentArgsSchema,
    mode: 'in_commit',
    rootOnly: true,
    // A declaration without the deep-agent lines (`deepAgents` null) keeps the tool's own text.
    describe: ({ deepAgents }) => ({
      description:
        deepAgents === null ? DESCRIPTION : describeStartDeepAgent(deepAgents),
    }),
    // The brief stays out of the log; the files by id only.
    loggedArgs: ({ deepAgent, files }) => ({ deepAgent, files: files ?? [] }),
    confirmation: {
      kind: AGENTS_BRIEF_CONFIRMATION,
      editableArgs: true,
      content(args): StartDeepAgentArgs {
        return {
          deepAgent: args.deepAgent,
          question: args.question,
          boundaries: args.boundaries,
          result: args.result,
        };
      },
    },
    async prepare({ callId, args, caller }) {
      const startedAt = Date.now();
      const chosen = await deps.history.answeredRecords(caller.agentId, callId);
      const resolution = await deps.resolveNamedStart({
        ownerId: caller.ownerId,
        listed: caller.listed,
        name: args.deepAgent,
        kind: 'deep_agent',
        // The version's model, else the chat's (data-model design-agents.md, KD-3).
        callerModel: caller.run.model,
        chosen,
      });
      const files = await deps.files.givenBy(caller.agentId, args.files ?? []);
      return { resolution, chosen, files, startedAt };
    },
    async execute({ callId, args, caller, effects, prepared }) {
      if (prepared === undefined) {
        throw new Error(
          `start_deep_agent of agent ${caller.agentId} runs without its prepare`,
        );
      }
      const { resolution, chosen, files } = prepared;
      // Logged as `start_agent` logs a start; the brief stays out.
      const entry = {
        ownerId: caller.ownerId,
        rootId: caller.rootId,
        parentId: caller.agentId,
        source: 'name' as const,
        name: args.deepAgent,
        chosenRecordIds: chosen.map((record) => record.id),
        resolution: resolution.kind === 'other_kind' ? null : resolution,
        startedAt: prepared.startedAt,
      };
      const refuse = (
        reason: DeepAgentRefusalReason,
        model: string | null,
        text?: string,
      ) => {
        logger.info(
          'agents start refused',
          startLogFields({ ...entry, agentId: null, refusal: reason }),
        );
        return {
          kind: 'refused' as const,
          reason,
          refusalDetail: model === null ? null : { model },
          ...(text === undefined ? {} : { text }),
        };
      };
      // DC-11: one id the caller does not see, and the deep agent does not start.
      if (files === undefined) {
        logger.info(
          'agents start refused',
          startLogFields({
            ...entry,
            agentId: null,
            refusal: 'file_not_found',
          }),
        );
        return { kind: 'done', outcome: 'tool_error', text: FILE_NOT_FOUND };
      }
      if (resolution.kind === 'other_kind')
        return refuse('not_allowed', null, AGENT_NAME_TEXT);
      if (resolution.kind === 'refused') {
        await deps.auditStartRefusal(resolution);
        return refuse(resolution.reason, resolution.model);
      }

      const { run } = resolution;
      const brief = briefJson(args);
      const agentId = await startChild(
        deps,
        { effects, caller, callId },
        { run, prompt: brief, description: args.question, files },
      );
      logger.info(
        'agents start done',
        startLogFields({ ...entry, agentId, refusal: null }),
      );
      return {
        kind: 'done',
        outcome: 'success',
        text: `Deep agent "${run.name}" started in the background, run id ${agentId}. Confirmed brief: ${brief}\nIts answer will arrive as a message when it finishes. ${WAITING_RULE}`,
        childAgentId: agentId,
      };
    },
  };
}
