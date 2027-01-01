import {
  conversationMessages,
  createScriptedModel,
  DEFAULT_USAGE,
  isTextCompletion,
  typedText,
  type ScriptedModel,
} from '@overture-os/agents/testing';

/**
 * The scripted model behind a recorder of what each agent call was given, for the files whose assertions read the
 * instructions and messages of calls no script of theirs names.
 */

/** The answer of a call no script names: a child's report reaching a root, a call past a script's replies. */
export const UNSCRIPTED_ANSWER = 'Accepted.';

type TurnClient = ScriptedModel['turnClient'];
type TurnCall = Parameters<TurnClient['streamTurn']>[0];
type TurnGeneration = Awaited<ReturnType<TurnClient['streamTurn']>>;

/** One agent call as the tests read it: the run's name, its instructions, its latest user message and its history. */
export interface ModelCall {
  /** The definition name: the record name in the run's snapshot. */
  readonly agentName: string;
  readonly instructions: string;
  /** The task or the user's message the call answers (a chip line included). */
  readonly lastUser: string | undefined;
  /** The history with the platform messages: at a root they hold the chat's list. */
  readonly messages: TurnCall['messages'];
}

function modelCallOf(call: TurnCall): ModelCall {
  const lastUser = conversationMessages(call.messages).findLast(
    (message) => message.role === 'user',
  );

  return {
    agentName: call.agentName,
    instructions: call.instructions,
    lastUser:
      lastUser?.role === 'user' ? typedText(lastUser.content) : undefined,
    messages: call.messages,
  };
}

/** The scripted double's refusal of a call no script answers (`createScriptedModel`). */
function isUnscripted(error: unknown): boolean {
  return (
    error instanceof Error &&
    /^No script answers|has no answer for call/.test(error.message)
  );
}

/**
 * The double of the package, whose calls go through a recorder; one per file, so scripts outlive a reboot. A call
 * no script answers gets {@link UNSCRIPTED_ANSWER}: a row scripts the calls it asserts on, not every report.
 */
export function recordingModel(): { model: ScriptedModel; calls: ModelCall[] } {
  const scripted = createScriptedModel();
  const calls: ModelCall[] = [];

  const turnClient: TurnClient = {
    async streamTurn(call, options): Promise<TurnGeneration> {
      if (isTextCompletion(call)) {
        return scripted.turnClient.streamTurn(call, options);
      }

      calls.push(modelCallOf(call));

      try {
        return await scripted.turnClient.streamTurn(call, options);
      } catch (error) {
        if (!isUnscripted(error)) throw error;

        return {
          finishReason: 'stop',
          text: UNSCRIPTED_ANSWER,
          toolCalls: [],
          reasoning: [],
          usage: DEFAULT_USAGE,
        };
      }
    },
  };

  return { model: { ...scripted, turnClient }, calls };
}
