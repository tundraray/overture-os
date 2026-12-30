import type { Logger } from '@overture-os/common';
import {
  RecordToolSchema,
  START_AGENT_TOOL,
  START_DEEP_AGENT_TOOL,
} from '@overture-os/contracts';
import {
  ConversationTasksRepository,
  MessagesRepository,
  RuntimeModelCallsRepository,
  SettingsRepository,
  TrainingsRepository,
} from '@overture-os/db';
import { TaskControl } from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';

import type { AccessAudit, AccessGate } from '../../access-gate';
import {
  ACCESS_AUDIT,
  ACCESS_GATE,
  AGENTS_CONFIG,
  AGENTS_LOGGER,
  CLI_ACCESS,
  RECORD_LIBRARY,
} from '../../agents.tokens';
import type { CliAccess } from '../../cli/cli-access';
import type { AgentsConfig } from '../../config';
import { AgentsProviders } from '../../model/providers/provider-registry';
import { History } from '../../session/history';
import { Sessions } from '../../session/sessions';
import type { RecordLibrary } from '../../start/record-library';
import {
  auditStartRefusal,
  resolveNamedStart,
} from '../../start/resolve-start';
import type { AgentTool, ToolCaller, ToolDeclaration } from '../tool';
import { createTaskListTools } from '../task-list/task-list-tools';
import { declaredTools, type SessionTool } from '../tool-registry';
import {
  createListAgentsTool,
  createMessageAgentTool,
  createStopAgentTool,
} from './agent-control-tools';
import { ConversationFiles } from '../../files/conversation-files';
import { createStartAgentTool } from './start-agent';
import { createStartDeepAgentTool } from './start-deep-agent';
import { childTooDeep } from './start-child';
import {
  createReadAgentHistoryTool,
  READ_AGENT_HISTORY_TOOL,
} from './read-agent-history';

/** The tool whose declaration also gives `read_agent_history` (descendant-history KD-1). */
const LIST_AGENTS_TOOL = RecordToolSchema.enum.list_agents;

/** The tools that start a child: not given at the depth limit. */
const START_TOOLS: readonly string[] = [
  START_AGENT_TOOL,
  START_DEEP_AGENT_TOOL,
];

/**
 * The runtime tools (tool-declaration.md), what the platform gives every agent as a system capability: the session's
 * task list (`task_create`, `task_update`, `task_get`, `task_list`; design-task-list.md KD-2) and `start_agent`,
 * `start_deep_agent`, `stop_agent`, `message_agent`, `list_agents` and `read_agent_history`, built once on the runtime's primitives and the
 * session write. An agent gets them at the start of each turn, bound to its launch context — the caller carries the
 * owner, root, parent and depth (`runtimeToolsOf`).
 */
@Injectable()
export class RuntimeTools {
  readonly tools: readonly AgentTool[];
  /** `AGENT_MAX_DEPTH`: an agent at it gets no start tool. */
  readonly maxDepth: number;

  constructor(
    @Inject(Sessions) sessions: Sessions,
    @Inject(MessagesRepository) messageRows: MessagesRepository,
    @Inject(ConversationTasksRepository)
    sessionTaskRows: ConversationTasksRepository,
    @Inject(History) history: History,
    @Inject(TaskControl) tasks: Pick<TaskControl, 'get' | 'listTree' | 'stop'>,
    @Inject(RECORD_LIBRARY) library: RecordLibrary,
    @Inject(ACCESS_GATE) access: AccessGate,
    @Inject(AgentsProviders)
    providers: Pick<AgentsProviders, 'readyConnection'>,
    @Inject(ACCESS_AUDIT) audit: AccessAudit,
    @Inject(AGENTS_CONFIG) config: Pick<AgentsConfig, 'maxDepth'>,
    @Inject(ConversationFiles) files: ConversationFiles,
    @Inject(SettingsRepository) settingsRows: SettingsRepository,
    @Inject(TrainingsRepository) trainingRows: TrainingsRepository,
    @Inject(RuntimeModelCallsRepository)
    modelCalls: RuntimeModelCallsRepository,
    @Inject(CLI_ACCESS) cliAccess: CliAccess,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    const { maxDepth } = config;
    const startDeps = { library, access, providers, audit };
    this.maxDepth = maxDepth;
    this.tools = [
      ...createTaskListTools({ sessionTaskRows, logger }),
      createStartAgentTool({
        ...startDeps,
        maxDepth,
        sessions,
        messageRows,
        history,
        files,
        cliAccess,
        logger,
      }),
      createStartDeepAgentTool({
        resolveNamedStart: (request) => resolveNamedStart(request, startDeps),
        history,
        auditStartRefusal: (refusal) => auditStartRefusal(audit, refusal),
        sessions,
        files,
        maxDepth,
        logger,
      }),
      createMessageAgentTool({
        tasks,
        cliAccess,
        revival: {
          access,
          history,
          trainingRows,
          modelCalls,
          settingsRows,
          logger,
        },
      }),
      createListAgentsTool({ tasks, sessions }),
      createReadAgentHistoryTool({ tasks, history, settingsRows }),
      createStopAgentTool({ tasks }),
    ];
  }

  /** A runtime tool by its name. */
  toolOf(name: string): AgentTool | undefined {
    return this.tools.find((tool) => tool.name === name);
  }
}

/**
 * The runtime tools of an agent's turn: those its declaration selects (`declaredTools`: the named ones, and
 * `start_deep_agent` of a root), `read_agent_history` right after `list_agents` when it selects that one
 * (descendant-history KD-1), without the start tools when a child of the caller would be deeper than
 * `AGENT_MAX_DEPTH`.
 */
export function runtimeToolsOf(
  runtime: Pick<RuntimeTools, 'tools' | 'maxDepth'>,
  declaration: ToolDeclaration,
  caller: Pick<ToolCaller, 'depth'>,
): SessionTool[] {
  const startsChildren = !childTooDeep(caller.depth, runtime.maxDepth);
  const tools = declaration.tools.flatMap((name) =>
    name === LIST_AGENTS_TOOL ? [name, READ_AGENT_HISTORY_TOOL] : [name],
  );
  return declaredTools(
    runtime.tools.filter(
      (tool) => startsChildren || !START_TOOLS.includes(tool.name),
    ),
    { ...declaration, tools },
    'runtime',
  );
}
