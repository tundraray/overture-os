import type { AgentTurnMessage } from '@overture-os/agents';
import {
  type RecordedModelCall,
  type ScriptedAnswer,
  type ScriptedModel,
  userText,
} from '@overture-os/agents/testing';
import { BUILTIN } from './library';

/** The answers of the main chat to the messages that carry one marker, and the calls they answered. */
export interface ChatReply {
  readonly calls: readonly RecordedModelCall[];
}

/**
 * Answers of the main chat chosen by a marker the employee's message contains, not by its whole text: the model reads
 * a message with its send time, its mention lines and its file references around the text, so a script keyed by the
 * exact text would never match. One fallback script of the main chat's definition answers every call; the latest
 * user message that contains a registered marker picks the replies, the n-th call of a marker gets its n-th reply and
 * `thereafter` past them.
 */
export function chatReplies(model: ScriptedModel): {
  on(
    marker: string,
    thereafter: ScriptedAnswer,
    replies?: readonly ScriptedAnswer[],
  ): ChatReply;
} {
  const routes: {
    marker: string;
    replies: readonly ScriptedAnswer[];
    thereafter: ScriptedAnswer;
    calls: RecordedModelCall[];
  }[] = [];

  const answer = (
    messages: readonly AgentTurnMessage[],
    call: RecordedModelCall,
  ): ScriptedAnswer => {
    for (const message of [...messages].reverse()) {
      if (message.role !== 'user') continue;
      const text = userText(message.content);
      const route = routes.find(({ marker }) => text.includes(marker));
      if (route === undefined) continue;
      route.calls.push(call);
      return route.replies[route.calls.length - 1] ?? route.thereafter;
    }
    throw new Error('No chat reply answers this call');
  };
  model.script({ agent: BUILTIN.chat.name }, [], { thereafter: answer });

  return {
    on(marker, thereafter, replies = []) {
      const route = { marker, replies, thereafter, calls: [] };
      // The longest marker first: "CC2 edited" wins over "CC2".
      routes.push(route);
      routes.sort((a, b) => b.marker.length - a.marker.length);
      return route;
    },
  };
}
