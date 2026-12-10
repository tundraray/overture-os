'use client';

import { PRESENT_TOOL } from '@overture-os/contracts';
import { useMessages, useTranslations } from 'next-intl';
import { useOpenOnMark } from '@/features/chat/feed/search-target';
import {
  commentarySeqOf,
  type FeedMessageMeta,
} from '@/features/chat/feed/to-feed';
import { formatDuration } from '@/i18n/formats';
import { presentationSpec } from '@/features/chat/presentation/presentation-spec';
import { outcomeOf, toolCallNaming } from './tool-call-outcome';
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

/**
 * The calls of a group with their outcomes. The feed's messages are complete for the library, so a call's own outcome
 * tells that it runs or waits on the user; its id lets a search target among them open the group (KD-7).
 */
function useGroupCalls(group: ThreadGroupPart) {
  const calls = useAuiState((s) =>
    group.indices
      .flatMap((index) => {
        const part = s.message.parts[index];
        return part?.type === 'tool-call'
          ? [`${part.toolCallId}\t${outcomeOf(part.artifact, part.toolName)}`]
          : [];
      })
      .join('\n'),
  );
  const rows =
    calls === '' ? [] : calls.split('\n').map((row) => row.split('\t'));
  return {
    ids: rows.map(([id]) => id),
    running: rows.some(([, outcome]) => outcome === 'running'),
    awaiting: rows.some(([, outcome]) => outcome === 'awaiting_confirmation'),
  };
}

export const DefaultToolGroup: FC<
  PropsWithChildren<{ group: ThreadGroupPart }>
> = ({ group, children }) => {
  const t = useTranslations('formats');
  const calls = useGroupCalls(group);
  const [open, setOpen] = useOpenOnMark(
    (mark) => mark.callId !== null && calls.ids.includes(mark.callId),
  );

  return (
    <ToolGroupRoot open={open || calls.awaiting} onOpenChange={setOpen}>
      <ToolGroupTrigger
        label={t('toolCallCount', { count: group.indices.length })}
        active={calls.running}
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
  const { tools } = useMessages();
  const calls = useGroupCalls(group);
  // The draft reasons before its text arrives (model-catalogue KD-5).
  const draftReasons = useAuiState(
    (s) =>
      s.message.metadata.custom['kind'] === 'draft' &&
      !s.message.parts.some((part) => part.type === 'text'),
  );
  const running = calls.running || draftReasons;
  // While the turn runs, the row names the call that runs (run activity), as that call's own row does.
  const currentCall = useAuiState((s) => {
    const index = group.indices.findLast((i) => {
      const part = s.message.parts[i];
      return (
        part?.type === 'tool-call' &&
        outcomeOf(part.artifact, part.toolName) === 'running'
      );
    });
    const part = index === undefined ? undefined : s.message.parts[index];
    return part?.type === 'tool-call'
      ? toolCallNaming(tools, part.toolName, part.artifact).name
      : null;
  });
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
      (mark.callId !== null && calls.ids.includes(mark.callId)) ||
      (mark.seq !== null &&
        commentarySeqs.split('\n').includes(String(mark.seq))),
  );
  const count =
    calls.ids.length === 0
      ? null
      : tFormats('toolCallCount', { count: calls.ids.length });
  const span = answer?.span ?? null;
  const duration =
    span === null
      ? null
      : formatDuration(
          tFormats,
          new Date(span.endedAt).getTime() - new Date(span.startedAt).getTime(),
        );
  const summary = running
    ? currentCall === null
      ? t('working')
      : `${t('working')} · ${currentCall}`
    : !last
      ? calls.ids.length === 0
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
      open={open || calls.awaiting}
      onOpenChange={setOpen}
    >
      <ToolGroupTrigger
        label={[summary, running ? null : count]
          .filter((text) => text !== null)
          .join(' · ')}
        active={running}
      />
      <ToolGroupContent>{children}</ToolGroupContent>
    </ToolGroupRoot>
  );
};
