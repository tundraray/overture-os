import { useMemo } from 'react';
import { useAuiState } from '@assistant-ui/react';
import { MessageToolSchema, type MessageTool } from '@overture-os/contracts';
import { z } from 'zod';

const MessageToolsSchema = z.array(MessageToolSchema);

/** What the user chose for the message (`FeedMessageMeta.tools`); empty for a message that carries none. */
export function useMessageTools(): readonly MessageTool[] {
  const tools = useAuiState((s): unknown => s.message.metadata.custom['tools']);
  return useMemo(() => MessageToolsSchema.safeParse(tools).data ?? [], [tools]);
}
