'use client';

import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import {
  conversationName,
  type NamedAssistant,
  type SeedTarget,
} from '@overture-os/client';
import type { CurrentUser } from '@overture-os/contracts';

import { useShellServices } from './shell-services';

/** The assistant of the user's record; `defaultName` stands where the user gave it none. */
export const namedAssistant = (
  assistant: CurrentUser['assistant'],
  defaultName: string,
): NamedAssistant => ({
  threadId: assistant.threadId,
  name: assistant.name ?? defaultName,
});

/** The user's assistant: its permanent conversation and the name the user gave it; `null` until the user is read. */
export function useAssistant(): NamedAssistant | null {
  const { currentUser } = useShellServices();
  const t = useTranslations('common.builtinNames');

  const assistant = useStore(
    currentUser,
    (state) => state.user?.assistant ?? null,
  );

  return assistant === null ? null : namedAssistant(assistant, t('assistant'));
}

/** Whether the conversation is the user's own with the assistant. */
export function useIsAssistant(
  threadId: SeedTarget | null | undefined,
): boolean {
  const assistant = useAssistant();
  return assistant !== null && assistant.threadId === threadId;
}

/** What a conversation is called wherever the shell names it. */
export function useConversationName(): (conversation: {
  id: string | undefined;
  title: string | null | undefined;
}) => string {
  const assistant = useAssistant();
  const t = useTranslations('shell.thread');
  return (conversation) =>
    conversationName(conversation, assistant, t('untitled'));
}
