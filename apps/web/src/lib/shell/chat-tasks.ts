import { createContext, useContext } from 'react';
import type { AgentTasksView } from '@overture-os/contracts';
import type { Resource } from '@/hooks/use-resource';

/** The conversation's own task list as the panel's tab «Plan», its menu «+» and the feed's plan card read it. */
export type ChatTasks = {
  /** The conversation's root; null off a conversation and before its first read. */
  rootAgentId: string | null;
  tasks: Resource<AgentTasksView>;
  /** «Plan» is in the menu «+»: it comes with the conversation's first task and stays (feed-widgets FW-01). */
  tabShown: boolean;
};

/**
 * The task list of the conversation whose feed it surrounds (chat-elements KD-2): the shell fills it for the main
 * conversation, the beside conversation's tab for its own, so the list is read once per conversation (Invariant 2).
 */
export const ChatTasksContext = createContext<ChatTasks | null>(null);

/** The task list of the surrounding conversation; a feed without its owner is a programming error. */
export function useChatTasksContext(): ChatTasks {
  const chatTasks = useContext(ChatTasksContext);
  if (chatTasks === null)
    throw new Error('useChatTasksContext must be used inside ChatTasksContext');
  return chatTasks;
}
