import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import type { Logger } from '@overture-os/common';
import type {
  CliActions,
  CliCall,
  CliDecision,
  CliEvent,
  CliFailure,
  CliRequest,
  CliState,
  FileSummary,
} from '@overture-os/contracts';

/** Drops fields from each variant of a union on its own. */
export type Without<T, Key extends PropertyKey> = T extends unknown
  ? Omit<T, Key>
  : never;

/** An event of the conversation before the feed has given it a number and a time. */
export type FeedEvent = Without<CliEvent, 'number' | 'at'>;

/** An event of the program. */
export type CliOutput = Extract<
  FeedEvent,
  { kind: 'answer' | 'result' | 'compacted' }
>;
/** A call as a row of the feed, before it has an id. */
export type CallBody = Without<CliCall, 'callId'>;
export type CallResult = Omit<
  Extract<CliOutput, { kind: 'result' }>,
  'kind' | 'callId'
>;
/** How the program itself ended its work. */
export type CliEnd = Without<Extract<FeedEvent, { kind: 'end' }>, 'kind'>;
/** What the program waits for the user to decide; the conversation gives it an id. */
export type CliAsk = Without<CliRequest, 'requestId'>;
export type CliReply = CliDecision;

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
  /** Absent — any version is taken. */
  minVersion?: string;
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
  actions: CliActions['actions'];
  /** A new MCP server `overture` with the actions, for one connection. */
  actionServer: () => McpServer;
  /**
   * Adds an event to the history. Every call gets one `result`, a notice right after itself. The end of the
   * turn closes the calls left open as interrupted, so the adapter itself closes as `unknown` those of a program that has
   * gone. A text stays within 512 KB: `textPart`.
   */
  emit: (event: CliOutput) => void;
  /** Adds to the text the program writes now; an `answer` with the same `generationId` takes its place. */
  write: (generationId: string, delta: string) => void;
  /**
   * Asks the user; the call itself is emitted first. `withdrawn` — the program no longer waits. Rejects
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
  /** Sends no message. Rejects when the program could not be asked. */
  check: (run: CliRun) => Promise<CliCheck>;
  /** Rejects when the turn did not start. */
  start: (run: CliTurnRun) => Promise<CliRunning>;
};
