import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Logger } from '@overture-os/common';
import type {
  CliAnswer,
  CliCall,
  CliEvent,
  CliFailure,
  CliRequest,
  CliState,
  CliTurn,
  FileSummary,
} from '@overture-os/contracts';

/** Drops fields from each variant of a union on its own. */
type Without<T, Key extends PropertyKey> = T extends unknown
  ? Omit<T, Key>
  : never;

type EndEvent = Extract<CliEvent, { kind: 'end' }>;

/** An event of the program; the turn numbers it. */
export type CliOutput = Without<Exclude<CliEvent, EndEvent>, 'number'>;
/** A call as a row of the feed, before it has an id. */
export type CallBody = Without<CliCall, 'callId'>;
export type CallResult = Omit<
  Extract<CliOutput, { kind: 'result' }>,
  'kind' | 'callId'
>;
/** How the program itself ended the turn; the turn adds the messages the program got. */
export type CliEnd = Without<EndEvent, 'number' | 'kind' | 'messageIds'>;
/** What the program waits for; the turn gives it an id. */
export type CliAsk = Without<CliRequest, 'requestId'>;
export type CliReply = CliAnswer['answer'];

/** A failure with a reason the server knows. Any other error of an adapter becomes `cli_failed` without a text. */
export class CliError extends Error {
  constructor(readonly failure: CliFailure) {
    super(failure.reason);
  }
}

/** Where the program is looked for and which version is enough. */
export type CliProgram = {
  /** The name it is started by in a terminal, without an extension. */
  name: string;
  /** The parts of the path to the program from the folder of its npm `.cmd`. */
  npm: readonly string[];
  /** The folder of the program's own installer, looked into after `PATH`. */
  installerFolder?: string;
  minVersion: string;
};

/** What the program is started with, for a check and for a turn. */
export type CliRun = {
  /** The program by its full path. */
  file: string;
  folder: string;
  /** The app's environment without the variables of somebody else's session. */
  env: NodeJS.ProcessEnv;
  /**
   * Starts the program in the folder, once per run. The app itself ends the process with its whole tree after the check
   * or the turn; the adapter reads `stdout` and `stderr`.
   */
  launch: (
    args: readonly string[],
    env?: NodeJS.ProcessEnv,
  ) => ChildProcessWithoutNullStreams;
  logger: Logger;
};

/** What the program tells of itself. `newer` — it no longer speaks the known protocol. */
export type CliCheck =
  | Without<Extract<CliState, { status: 'ready' }>, 'version'>
  | { status: 'sign_in' | 'newer' };

export type CliMessage = {
  id: string;
  text: string;
  /** Every file already lies on this computer. */
  files: (FileSummary & { path: string })[];
};

/** What the computer remembers of the conversation's session between the turns. */
export type CliSession = {
  id: string;
  /** The MCP servers whose missing sign-in the feed has already named. */
  signInsShown: string[];
  /** What the session has cost so far; absent — the program names the cost of a turn alone, or no cost. */
  costUsd?: number;
};

export type CliTurnRun = CliRun & {
  /** The folder with the files of the conversation, outside `folder`. */
  filesFolder: string;
  /** Absent — the conversation has no session yet. */
  session?: CliSession;
  saveSession: (session: CliSession) => Promise<void>;
  /** `null` — as the program is set up. */
  model: string | null;
  effort: string | null;
  /** The turn compacts the context and has no messages. */
  compact: boolean;
  messages: CliMessage[];
  /** The plugins' actions; without them the program gets no `overture` server. */
  actions: NonNullable<CliTurn['start']>['actions'];
  /** A new MCP server `overture` with the actions, for one connection. */
  actionServer: () => McpServer;
  /**
   * Adds an event to the history. Every call gets one `result`, a notice right after itself. The server closes the
   * calls left open at the end as interrupted, so the adapter itself closes as `unknown` those of a program that has
   * gone. The texts of one event stay within 512 KB together: `textPart`.
   */
  emit: (event: CliOutput) => void;
  /** Adds to the text the program writes now; an `answer` with the same `generationId` takes its place. */
  write: (generationId: string, delta: string) => void;
  /**
   * Asks the user or the server; the call itself is emitted first. `withdrawn` — the program no longer waits. Rejects
   * when it is withdrawn and when the turn ends.
   */
  ask: (request: CliAsk, withdrawn: AbortSignal) => Promise<CliReply>;
};

/** A turn the program works on. */
export type CliRunning = {
  /** Gives a message to the running turn; `ended` — the program has ended it. Settles at the turn's end at the latest. */
  send: (message: CliMessage) => Promise<'taken' | 'ended'>;
  /** Asks the program to stop itself and its commands; `end` tells that it has. */
  interrupt: () => Promise<void>;
  /**
   * Settles when the turn is over by the rules of the program, or its process is gone. A rejection is a failure, with
   * its reason in `CliError`.
   */
  end: Promise<CliEnd>;
};

/** One CLI program behind the turn: how it is found, asked about itself and led through a turn. */
export type CliAdapter = {
  program: CliProgram;
  /** How long the program may take to stop itself; after that its processes are ended. */
  interruptMs: number;
  /** Sends no message. Rejects when the program could not be asked. */
  check: (run: CliRun) => Promise<CliCheck>;
  /** Rejects when the turn did not start. */
  start: (run: CliTurnRun) => Promise<CliRunning>;
};
