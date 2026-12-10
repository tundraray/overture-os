'use client';

import { PRESENT_TOOL } from '@overture-os/contracts';
import { useTranslations } from 'next-intl';
import { useOpenOnMark } from '@/features/chat/feed/search-target';
import {
  commentarySeqOf,
  type FeedMessageMeta,
} from '@/features/chat/feed/to-feed';
import { formatDuration } from '@/i18n/formats';
import { presentationSpec } from '@/features/chat/presentation/presentation-spec';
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
  'tool-call': ['group-activity', 'group-tool'],
  'standalone-tool-call': [],
});

type GroupedPart = Parameters<typeof groupByType>[0];

/** A `present` call that draws its visual report; a refused one is an ordinary call of the activity. */
const showsReport = (part: GroupedPart): boolean =>
  part.type === 'tool-call' &&
  part.toolName === PRESENT_TOOL &&
  presentationSpec(part.args, part.artifact) !== null;

/**
 * A turn's reasoning, calls and commentary under one activity row (run activity); a drawn visual report, a standalone
 * tool and the turn's answer stand outside it.
 */
export const messageGroupBy = (
  part: GroupedPart,
  context?: GroupByContext,
): readonly `group-${string}`[] => {
  if (part.type === 'text')
    return commentarySeqOf(part) === null ? [] : ['group-activity'];
  return showsReport(part) ? [] : groupByType(part, context);
};

/** The part belongs to a turn's activity row. */
const inActivity = (part: GroupedPart): boolean =>
  messageGroupBy(part)[0] === 'group-activity';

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
  // The earlier answers whose text this row holds: a search target among them opens it.
  const commentarySeqs = useAuiState((s) =>
    group.indices
      .map((index) => {
        const part = s.message.parts[index];
        return part?.type === 'text' ? (commentarySeqOf(part) ?? '') : '';
      })
      .filter((seq) => seq !== '')
      .join('\n'),
  );
  // A drawn report may split the turn's work into several rows: the turn's time stands on the last one only.
  const last = useAuiState((s) =>
    s.message.parts
      .slice((group.indices.at(-1) ?? 0) + 1)
      .every((part) => !inActivity(part)),
  );
  // «Thought» or «Worked» names the whole turn: whether any of its rows made a call.
  const turnCalls = useAuiState((s) =>
    s.message.parts.some(
      (part) => part.type === 'tool-call' && inActivity(part),
    ),
  );
  const answer = useAuiState((s) => answerMetaOf(s.message.metadata.custom));
  const [open, setOpen] = useOpenOnMark(
    (mark) =>
      (mark.callId !== null && callIds.split('\n').includes(mark.callId)) ||
      (mark.seq !== null &&
        commentarySeqs.split('\n').includes(String(mark.seq))),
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
    : !last
      ? calls === 0
        ? t('steps')
        : null
      : duration === null
        ? t('done')
        : turnCalls
          ? t('worked', { duration })
          : t('thought', { duration });

  return (
    <ToolGroupRoot
      data-slot="run-activity"
      open={open || group.counts.requiresAction > 0}
      onOpenChange={setOpen}
    >
      <ToolGroupTrigger
        label={[summary, count].filter((text) => text !== null).join(' · ')}
        active={running}
      />
      <ToolGroupContent>{children}</ToolGroupContent>
    </ToolGroupRoot>
  );
};
