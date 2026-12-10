'use client';

import { PRESENT_TOOL } from '@overture-os/contracts';
import { useTranslations } from 'next-intl';
import { useOpenOnMark } from '@/features/chat/feed/search-target';
import {
  commentarySeqOf,
  type FeedMessageMeta,
} from '@/features/chat/feed/to-feed';
import { formatDuration } from '@/i18n/formats';
import {
  ToolGroupContent,
  ToolGroupRoot,
  ToolGroupTrigger,
} from '@/features/chat/thread/tool-group.aui';
import {
  groupPartByType,
  MessagePrimitive,
  useAuiState,
  type GroupByContext,
} from '@assistant-ui/react';
import { type FC, type PropsWithChildren } from 'react';

export type ThreadGroupPart = MessagePrimitive.GroupedParts.GroupPart;

export const DefaultToolGroup: FC<
  PropsWithChildren<{ group: ThreadGroupPart }>
> = ({ group, children }) => {
  const t = useTranslations('formats');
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
        label={t('toolCallCount', { count: group.indices.length })}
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
const groupByType = groupPartByType({
  reasoning: ['group-activity', 'group-reasoning'],
  [`tool-call:${PRESENT_TOOL}`]: [],
  'tool-call': ['group-activity', 'group-tool'],
  'standalone-tool-call': [],
});

/**
 * A turn's reasoning, calls and commentary under one activity row (run activity); the visual report of `present`, a
 * standalone tool and the turn's answer stand outside it.
 */
export const messageGroupBy = (
  part: Parameters<typeof groupByType>[0],
  context?: GroupByContext,
): readonly `group-${string}`[] =>
  part.type === 'text' && commentarySeqOf(part) !== null
    ? ['group-activity']
    : groupByType(part, context);

type AnswerMeta = Extract<FeedMessageMeta, { kind: 'answer' }>;

const answerMetaOf = (custom: Record<string, unknown>): AnswerMeta | null =>
  custom['kind'] === 'answer' ? (custom as unknown as AnswerMeta) : null;

/**
 * A turn's work in one collapsed row (run activity): while it runs — «Working» and the calls so far; once done — how
 * long the turn took and how many calls it made. Opens for a search target inside it and for a call that waits on
 * the user; the turn's answer stays outside, always seen.
 */
export const RunActivity: FC<PropsWithChildren<{ group: ThreadGroupPart }>> = ({
  group,
  children,
}) => {
  const t = useTranslations('chat.activity');
  const tFormats = useTranslations('formats');
  const callIds = useAuiState((s) =>
    group.indices
      .map((index) => {
        const part = s.message.parts[index];
        return part?.type === 'tool-call' ? part.toolCallId : '';
      })
      .filter((id) => id !== '')
      .join('\n'),
  );
  const answer = useAuiState((s) => answerMetaOf(s.message.metadata.custom));
  // The earlier answers' text lies inside; the last answer's own seq marks the message, not the row.
  const innerSeqs = answer?.seqs.slice(0, -1) ?? [];
  const [open, setOpen] = useOpenOnMark(
    (mark) =>
      (mark.callId !== null && callIds.split('\n').includes(mark.callId)) ||
      (mark.seq !== null && innerSeqs.includes(mark.seq)),
  );
  const running = group.status.type === 'running';
  const calls = callIds === '' ? 0 : callIds.split('\n').length;
  const count =
    calls === 0 ? null : tFormats('toolCallCount', { count: calls });
  const span = answer?.span ?? null;
  const duration =
    span === null
      ? null
      : formatDuration(
          tFormats,
          new Date(span.endedAt).getTime() - new Date(span.startedAt).getTime(),
        );
  const summary = running
    ? t('working')
    : duration === null
      ? t('done')
      : calls === 0
        ? t('thought', { duration })
        : t('worked', { duration });

  return (
    <ToolGroupRoot
      data-slot="run-activity"
      open={open || group.counts.requiresAction > 0}
      onOpenChange={setOpen}
    >
      <ToolGroupTrigger
        label={count === null ? summary : `${summary} · ${count}`}
        active={running}
      />
      <ToolGroupContent>{children}</ToolGroupContent>
    </ToolGroupRoot>
  );
};
