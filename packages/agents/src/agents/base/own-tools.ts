import { Inject, Injectable } from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import {
  READ_FILE_TOOL,
  RUN_CODE_TOOL,
  SAVE_FILE_TOOL,
} from '@overture-os/contracts';
import {
  DocumentsRepository,
  SettingsRepository,
  ToolResultsRepository,
} from '@overture-os/db';
import { TaskControl } from '@overture-os/runtime';

import { ConversationFiles } from '../../files';
import { McpAccounts } from '../../mcp';
import { History } from '../../session';
import { AGENTS_LOGGER, MASK_SECRETS, RECORD_LIBRARY } from '../../shared';
import type { RecordLibrary } from '../../start';
import {
  createAskUserTool,
  createConnectServerTool,
  createFileTools,
  createMemoryTools,
  createNotepadTools,
  createReadSkillTool,
  createSearchMemoryTool,
  createToolResultTools,
  declaredTools,
  MemoryRecords,
  MemorySearch,
  NotepadDocuments,
  proposeStepsTool,
  RunCodeTool,
  scriptToolName,
  sessionToolOf,
  type AgentTool,
  type SessionTool,
  type ToolDeclaration,
} from '../../tools';

/** The file tools and `run_code` a kind declares (`ModelAgent.kindTools`): every kind but the nightly review. */
export const FILES_AND_CODE: readonly string[] = [
  READ_FILE_TOOL,
  SAVE_FILE_TOOL,
  RUN_CODE_TOOL,
];

/**
 * The common own tools of the agents: they work over the agent's own state and come with its class — its declaration
 * names them (`ModelAgent.kindTools`, the definition's tools); no role rights apply to them. A kind's own tools (the
 * trainer's, `read_run`, `task`) are built by its class (`ModelAgent.kindOwnTools`). Built once; each tool reads its
 * caller from the call.
 */
@Injectable()
export class OwnTools {
  /** The common tools a declaration names: `ask_user`, `read_skill`, `propose_steps`, memory, notepad. */
  readonly named: readonly AgentTool[];
  /** `read_tool_result` and `search_tool_result`: every agent has them. */
  readonly reading: readonly AgentTool[];
  /** `read_file` and `save_file`: given when the declaration names them (`FILES_AND_CODE`). */
  readonly files: readonly AgentTool[];
  /** `run_code` (every agent's) and the tools of scripts, over the one code run. */
  readonly codeRun: Pick<RunCodeTool, 'runCodeTool' | 'scriptTool'>;
  /** `connect_server`: given to every agent that declares servers, whichever of them its owner may connect. */
  readonly connectServer: AgentTool;

  constructor(
    @Inject(History) history: History,
    @Inject(ToolResultsRepository) toolResultRows: ToolResultsRepository,
    @Inject(SettingsRepository) settingsRows: SettingsRepository,
    @Inject(MemoryRecords) memoryRecords: MemoryRecords,
    @Inject(MemorySearch) memorySearch: MemorySearch,
    @Inject(DocumentsRepository) documentRows: DocumentsRepository,
    @Inject(NotepadDocuments) documents: NotepadDocuments,
    @Inject(RunCodeTool) runCode: RunCodeTool,
    @Inject(ConversationFiles) files: ConversationFiles,
    @Inject(TaskControl) tasks: Pick<TaskControl, 'get' | 'listTree'>,
    @Inject(RECORD_LIBRARY) library: RecordLibrary,
    @Inject(MASK_SECRETS) maskSecrets: (text: string) => string,
    @Inject(McpAccounts) accounts: McpAccounts,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.codeRun = runCode;
    this.connectServer = createConnectServerTool({ accounts, logger });

    this.reading = createToolResultTools({
      toolResultRows,
      settingsRows,
      tasks,
    });

    this.files = createFileTools({ files, settingsRows, logger });

    this.named = [
      // `read_skill` of a version with skills and of the chat, `ask_user` of every kind but the
      // trainer.
      createReadSkillTool({ library, history, codeRun: runCode, logger }),
      createAskUserTool({ logger }),
      // The chat's order of steps in plan mode.
      proposeStepsTool,
      // Declared by a deep agent with self-learning on and each of its subagents.
      ...createMemoryTools({ records: memoryRecords, maskSecrets }),
      createSearchMemoryTool({ search: memorySearch }),
      // Declared by every deep agent, its subagents and the chat.
      ...createNotepadTools({
        documentRows,
        documents,
        settingsRows,
      }),
    ];
  }

  /** An own tool a declaration names, by its name. */
  toolOf(name: string): AgentTool | undefined {
    return this.named.find((tool) => tool.name === name);
  }
}

/**
 * The own tools of an agent's turn: those its declaration names among the common ones and its kind's (`kindOwnTools`),
 * in its order, then the reading tools, then the file tools and `run_code` it names, with the tool of each script the
 * declaration owns while it names `run_code`.
 */
export function ownToolsOf(
  own: Pick<OwnTools, 'named' | 'reading' | 'files' | 'codeRun'>,
  kindOwn: readonly AgentTool[],
  declaration: ToolDeclaration,
): SessionTool[] {
  const named = (tool: AgentTool) => declaration.tools.includes(tool.name);

  const code = named(own.codeRun.runCodeTool)
    ? [
        own.codeRun.runCodeTool,
        ...declaration.scripts.map((script) =>
          own.codeRun.scriptTool(script, scriptToolName(script.name)),
        ),
      ]
    : [];

  return [
    ...declaredTools([...own.named, ...kindOwn], declaration, 'own'),
    ...[...own.reading, ...own.files.filter(named), ...code].map((tool) =>
      sessionToolOf(tool, 'own', declaration),
    ),
  ];
}
