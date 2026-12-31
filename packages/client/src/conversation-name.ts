/** The user's assistant as the interface names it. */
export type NamedAssistant = { threadId: string; name: string };

/**
 * What a conversation is called wherever it is named: the user's own conversation with the assistant by the assistant's
 * name, any other by its title, one without a title by `untitled`.
 */
export function conversationName(
  { id, title }: { id: string | undefined; title: string | null | undefined },
  assistant: NamedAssistant | null,
  untitled: string,
): string {
  if (assistant !== null && id === assistant.threadId) return assistant.name;

  return title?.trim() || untitled;
}
