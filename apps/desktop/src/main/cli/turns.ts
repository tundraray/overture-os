import type { Logger } from '@overture-os/common';
import type {
  CliAnswer,
  CliAnswerResult,
  CliTurn,
  CliTurnResult,
} from '@overture-os/contracts';
import { CLI_ADAPTERS } from './adapters';
import { openTurn, type Employee, type StartingTurn, type Turn } from './turn';

const isStarting = (command: CliTurn): command is StartingTurn =>
  command.start !== undefined;

/** The turns of the CLIs on this computer. */
export function createTurns(logger: Logger) {
  const turns = new Map<string, Turn>();
  /** The end of the processes of each conversation's last turn: one process at a time works with its session. */
  const released = new Map<string, Promise<void>>();
  let closing = false;

  function start(command: StartingTurn, employee: Employee): Turn | undefined {
    const { turnId, conversationId, executor } = command;
    const adapter = CLI_ADAPTERS[executor];
    if (!adapter) return undefined;
    // The server starts a turn only after it has closed the one before: that one learns it now.
    for (const turn of turns.values()) turn.poke();
    const turn = openTurn({
      command,
      adapter,
      employee,
      previous: released.get(conversationId) ?? Promise.resolve(),
      logger: logger.child({ turnId, conversationId, executor }),
    });
    turns.set(turnId, turn);
    released.set(conversationId, turn.released);
    void turn.released.then(() => {
      if (released.get(conversationId) === turn.released)
        released.delete(conversationId);
    });
    void turn.over.then(() => turns.delete(turnId));
    return turn;
  }

  return {
    /** Starts a turn once or attaches to the one that runs, until it is over or `signal` ends. */
    async run(
      command: CliTurn,
      signal: AbortSignal,
      employee: Employee,
    ): Promise<CliTurnResult> {
      let turn = turns.get(command.turnId);
      if (!turn) {
        if (!isStarting(command)) return { status: 'turn_unknown' };
        if (closing) return { status: 'refused', reason: 'desktop_offline' };
        turn = start(command, employee);
        if (!turn) return { status: 'refused', reason: 'desktop_outdated' };
      }
      return turn.attach(command, signal);
    },
    answer: ({ turnId, requestId, answer }: CliAnswer): CliAnswerResult =>
      turns.get(turnId)?.answer(requestId, answer) ?? 'gone',
    /** The channel has opened again: every turn asks at once whether the server still has it. */
    poke: (): void => {
      for (const turn of turns.values()) turn.poke();
    },
    /** Ends every program and gives the server a short time to take the last events. */
    close: async (): Promise<void> => {
      closing = true;
      try {
        await Promise.all([...turns.values()].map((turn) => turn.close()));
        // A turn the server has already let go may still be ending its processes.
        await Promise.all(released.values());
      } finally {
        closing = false;
      }
    },
    /** The session of the employee is over: the programs end, and nothing more is sent. */
    drop(): void {
      for (const turn of turns.values()) turn.drop();
      turns.clear();
    },
  };
}
export type Turns = ReturnType<typeof createTurns>;
