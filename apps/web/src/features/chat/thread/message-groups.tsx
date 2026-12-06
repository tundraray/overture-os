'use client';

import { useOpenOnMark } from '@/features/chat/feed/search-target';
import {
  ToolGroupContent,
  ToolGroupRoot,
  ToolGroupTrigger,
} from '@/features/chat/thread/tool-group.aui';
import {
  groupPartByType,
  MessagePrimitive,
  useAuiState,
} from '@assistant-ui/react';
import { type FC, type PropsWithChildren } from 'react';

export type ThreadGroupPart = MessagePrimitive.GroupedParts.GroupPart;

export const DefaultToolGroup: FC<
  PropsWithChildren<{ group: ThreadGroupPart }>
> = ({ group, children }) => {
  // The calls of the group, so a search target among them opens it (KD-7).
  const callIds = useAuiState((s) =>
    group.indices
      .map((index) => {
        const part = s.message.parts[index];
        return part?.type === 'tool-call' ? part.toolCallId : '';
      })
      .join('\n'),
  );
  const [open, setOpen] = useOpenOnMark(
    (mark) => mark.callId !== null && callIds.split('\n').includes(mark.callId),
  );

  return (
    <ToolGroupRoot
      open={open || group.counts.requiresAction > 0}
      onOpenChange={setOpen}
    >
      <ToolGroupTrigger
        count={group.indices.length}
        active={group.status.type === 'running'}
      />
      <ToolGroupContent>{children}</ToolGroupContent>
    </ToolGroupRoot>
  );
};
export const reasoningDuration = (timing: ThreadGroupPart['timing']) =>
  timing?.completedAt === undefined
    ? undefined
    : Math.round((timing.completedAt - timing.startedAt) / 1000);
export const messageGroupBy = groupPartByType({
  reasoning: ['group-chainOfThought', 'group-reasoning'],
  'tool-call': ['group-chainOfThought', 'group-tool'],
  'standalone-tool-call': [],
});

type ThreadGroupKey =
  'group-chainOfThought' | 'group-reasoning' | 'group-tool' | 'group-task';

const TASK_GROUP_PATH: readonly ThreadGroupKey[] = [
  'group-chainOfThought',
  'group-task',
];

export const taskAwareGroupBy = (
  part: Parameters<typeof messageGroupBy>[0],
  context?: Parameters<typeof messageGroupBy>[1],
): readonly ThreadGroupKey[] => {
  const path = messageGroupBy(part, context);
  return part.type === 'tool-call' &&
    part.messages !== undefined &&
    path.length > 0 &&
    !context?.toolUIs?.[part.toolName]?.length
    ? TASK_GROUP_PATH
    : path;
};
