'use client';

import { useAuiState, type AssistantState } from '@assistant-ui/react';
import { isComposerMessage } from '@overture-os/client';
import {
  MessageEditProvider as EditProvider,
  EditMessageButton as EditButton,
  EditableUserMessage as EditableMessage,
  MessageEditField,
} from '@overture-os/ui';
import type { ReactNode } from 'react';
import { useMessageFiles } from '@/features/chat/conversation-file';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import {
  canFork,
  feedSeqOf,
  selectThreadId,
} from '@/features/chat/feed/to-feed';
import type { FeedState } from '@/features/chat/feed/feed-store';
import { messageTextOf } from './to-main-chat';
import { useMessageTools } from './message-tools';
import { useOpenBranch } from './use-open-branch';
import { useMessageMentions } from './mention-pill';

const threadIdOf = (state: FeedState) => selectThreadId(state.view);
const editableSeqOf = (s: AssistantState) =>
  isComposerMessage(s.message.metadata.custom) ? feedSeqOf(s.message.id) : null;

export function MessageEditProvider({ children }: { children: ReactNode }) {
  const threadId = useFeedSelector(threadIdOf, null);
  return <EditProvider threadId={threadId}>{children}</EditProvider>;
}

export function EditMessageButton() {
  const seq = useAuiState(editableSeqOf);
  const forkable = useFeedSelector((state) => canFork(state.view), false);
  return <EditButton seq={seq} forkable={forkable} />;
}

export function EditableUserMessage({ children }: { children: ReactNode }) {
  const seq = useAuiState(editableSeqOf);
  return (
    <EditableMessage seq={seq} field={(id) => <EditField seq={id} />}>
      {children}
    </EditableMessage>
  );
}

function EditField({ seq }: { seq: number }) {
  const initialText = useAuiState(messageTextOf);
  const tools = useMessageTools();
  const hasFiles = useMessageFiles().length > 0;
  const mentions = useMessageMentions();
  const threadId = useFeedSelector(threadIdOf, null);
  const openBranch = useOpenBranch();
  if (threadId === null) return null;
  return (
    <MessageEditField
      seq={seq}
      initialText={initialText}
      hasFiles={hasFiles}
      tools={tools}
      mentions={mentions}
      onSubmit={(body) => openBranch(threadId, body)}
    />
  );
}
