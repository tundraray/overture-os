import { type ReactNode } from 'react';
import type { ConversationMatch } from '@overture-os/contracts';
import { type chatMessages, type TurnTime } from '@overture-os/client';
import {
  ActivitySummary,
  useOpenTarget,
  MarkdownAnswer,
  ReasoningRoot,
  ReasoningBody,
  RunActivitySteps,
  outcomeOf,
  type TurnEnd,
} from '@overture-os/ui';
import { CodeHeader } from './copy-text';

export type ChatRow = ReturnType<typeof chatMessages>[number];
type Step = Extract<ChatRow, { role: 'tool' | 'reasoning' }>;

export function groupTurns(messages: readonly ChatRow[]) {
  const turns: { key: string; rows: ChatRow[] }[] = [];
  for (const row of messages) {
    const key =
      row.role !== 'user' && 'turnKey' in row ? 'turn-' + row.turnKey : row.id;
    const turn = turns.at(-1);
    if (turn?.key === key) turn.rows.push(row);
    else turns.push({ key, rows: [row] });
  }
  return turns;
}

export function isChainStep(row: ChatRow): row is Step {
  return (
    row.role === 'reasoning' ||
    (row.role === 'tool' && outcomeOf(row.progress) !== 'awaiting_confirmation')
  );
}

export function ReasoningStep({
  row,
}: {
  row: Extract<Step, { role: 'reasoning' }>;
}) {
  const { timing, writing } = row;
  return (
    <ReasoningRoot streaming={writing}>
      <ReasoningBody streaming={writing} timing={timing}>
        <MarkdownAnswer
          text={row.text}
          running={writing}
          CodeHeader={CodeHeader}
        />
      </ReasoningBody>
    </ReasoningRoot>
  );
}

export function TurnActivity({
  steps,
  end,
  timing,
  searchMatch,
  children,
}: {
  steps: readonly Step[];
  end: TurnEnd;
  timing: TurnTime | undefined;
  searchMatch: ConversationMatch | null;
  children: ReactNode;
}) {
  const [open, setOpen] = useOpenTarget(searchMatch, (target) =>
    steps.some((row) => row.id === target.callId),
  );
  const parts = steps.map((row) => {
    if (row.role === 'reasoning') return { type: 'reasoning' };
    const artifact = row.progress.artifact;
    const start = 'startedAt' in artifact ? artifact.startedAt : null;
    const end = 'finishedAt' in artifact ? artifact.finishedAt : null;
    return {
      type: 'tool-call',
      ...row.progress,
      timing: start
        ? {
            startedAt: Date.parse(start),
            completedAt: end ? Date.parse(end) : undefined,
          }
        : undefined,
    };
  });
  return (
    <ActivitySummary
      parts={parts}
      end={end}
      turnTiming={timing}
      thought={null}
      open={open}
      setOpen={setOpen}
    >
      <RunActivitySteps>{children}</RunActivitySteps>
    </ActivitySummary>
  );
}
