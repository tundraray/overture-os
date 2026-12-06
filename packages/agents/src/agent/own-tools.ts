import type { Logger } from '@overture-os/common';
import {
  READ_FILE_TOOL,
  RUN_CODE_TOOL,
  SAVE_FILE_TOOL,
  type SkillScript,
} from '@overture-os/contracts';
import { scriptToolName, skillScriptToolName } from '../tools/script-tool-name';
import {
  DocumentsRepository,
  SettingsRepository,
  ToolResultsRepository,
} from '@overture-os/db';
import { TaskControl } from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';

import { AGENTS_LOGGER, MASK_SECRETS, RECORD_LIBRARY } from '../agents.tokens';
import { ConversationFiles } from '../files/conversation-files';
import { History } from '../session/history';
import type { RecordLibrary } from '../start/record-library';
import { McpAccounts } from '../mcp/mcp-accounts';
import { createAskUserTool } from '../tools/ask-user';
import { createConnectServerTool } from '../tools/connect-server';
import { createFileTools } from '../tools/files/file-tools';
import { createProposeStepsTool } from '../tools/propose-steps';
import { MemoryRecords } from '../tools/memory/memory-records';
import { createMemoryTools } from '../tools/memory/memory-tools';
import { NotepadDocuments } from '../tools/notepad/notepad-documents';
import { createNotepadTools } from '../tools/notepad/notepad-tools';
import { createReadSkillTool } from '../tools/read-skill';
import { createToolResultTools } from '../tools/results/tool-result-tools';
import { RunCodeTool } from '../tools/run-code/run-code';
import type { AgentTool, ToolDeclaration } from '../tools/tool';
import {
  type ConnectableServer,
  declaredTools,
  type SessionTool,
  sessionToolOf,
} from '../tools/tool-registry';

/** The file tools and `run_code` a kind declares (`BaseAgent.kindTools`): every kind but the nightly review. */
export const FILES_AND_CODE: readonly string[] = [
  READ_FILE_TOOL,
  SAVE_FILE_TOOL,
  RUN_CODE_TOOL,
];

/**
 * The common own tools of the agents (tool-declaration.md): they work over the agent's own state and come with its
 * class — its declaration names them (`BaseAgent.kindTools`, the definition's tools); no role rights apply to them.
 * A kind's own tools (the trainer's, `read_run`, `task`) are built by its class (`BaseAgent.kindOwnTools`). Built
 * once; each tool reads its caller from the call.
 */
@Injectable()
export class OwnTools {
  /** The common tools a declaration names: `ask_user`, `read_skill`, `propose_steps`, memory, notepad. */
  readonly named: readonly AgentTool[];
  /** `read_tool_result` and `search_tool_result` (tool-result-reading R-2): every agent has them. */
  readonly reading: readonly AgentTool[];
  /** `read_file` and `save_file` (conversation-files KD-5): given when the declaration names them (`FILES_AND_CODE`). */
  readonly files: readonly AgentTool[];
  /** `run_code` (every agent's, code-execution KD-3) and the tools of scripts, over the one code run. */
  readonly codeRun: Pick<RunCodeTool, 'runCodeTool' | 'scriptTool'>;
  /** `connect_server` of a step over the servers its owner may connect (personal-token KD-2). */
  readonly connectServer: (
    connectable: readonly [ConnectableServer, ...ConnectableServer[]],
  ) => AgentTool;

  constructor(
    @Inject(History) history: History,
    @Inject(ToolResultsRepository) toolResultRows: ToolResultsRepository,
    @Inject(SettingsRepository) settingsRows: SettingsRepository,
    @Inject(MemoryRecords) memoryRecords: MemoryRecords,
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
    this.connectServer = (connectable) =>
      createConnectServerTool({ connectable, accounts, logger });
    this.reading = createToolResultTools({
      toolResultRows,
      settingsRows,
      tasks,
    });
    this.files = createFileTools({ files, settingsRows, logger });
    this.named = [
      // `read_skill` of a version with skills and of the chat (agent-guidance KD-6), `ask_user` of every kind but the
      // trainer (KD-1).
      createReadSkillTool({ library, history, logger }),
      createAskUserTool({ logger }),
      // The chat's order of steps in plan mode (turn-context KD-4).
      createProposeStepsTool({ logger }),
      // Declared by a deep agent with self-learning on and each of its subagents (design-memory.md KD-4).
      ...createMemoryTools({ records: memoryRecords, maskSecrets, logger }),
      // Declared by every deep agent and its subagents (design-notepad.md KD-3) and by the chat (document-coediting KD-6).
      ...createNotepadTools({
        documentRows,
        documents,
        settingsRows,
        logger,
      }),
    ];
  }

  /** An own tool a declaration names, by its name. */
  toolOf(name: string): AgentTool | undefined {
    return this.named.find((tool) => tool.name === name);
  }
}

/**
 * The own tools of an agent's turn: those its declaration names among the common ones and its kind's
 * (`kindOwnTools`), in its order, then the reading tools, then the file tools and `run_code` it names, with the tool
 * of each script the declaration owns while it names `run_code` (self-learning scripts KD-4).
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

/** The tool of each script of the loaded skills (plugins design-skills.md, KD-5). */
export function skillScriptToolsOf(
  own: Pick<OwnTools, 'codeRun'>,
  scripts: readonly {
    readonly skillId: string;
    readonly script: SkillScript;
  }[],
  declaration: ToolDeclaration,
): SessionTool[] {
  return scripts.map(({ skillId, script }) =>
    sessionToolOf(
      own.codeRun.scriptTool(script, skillScriptToolName(skillId, script.name)),
      'own',
      declaration,
    ),
  );
}
