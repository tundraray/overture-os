'use client';

import { cn } from '@overture-os/ui';
import { useMemo, type FC, type ReactNode } from 'react';
import { useMessages, useTranslations } from 'next-intl';
import {
  MessagePrimitive,
  useAuiState,
  useMessageTiming,
  type PartState,
} from '@assistant-ui/react';
import { CircleXIcon } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { z } from 'zod';
import {
  endsTurn,
  HistoryEventSchema,
  type HistoryEvent,
} from '@overture-os/contracts';
import { StatusGlyph } from '@/components/agent-status';
import {
  RunActivity,
  RunActivitySteps,
} from '@/components/assistant-ui/elements/run-activity';
import {
  SubagentBlock,
  type LaunchCall,
} from '@/features/chat/cards/subagent-block';
import { standsAlone } from '@/features/chat/feed/feed-widgets';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import { useOpenOnMark } from '@/features/chat/feed/search-target';
import { STOP_EVENTS } from '@overture-os/client';
import { FEED_PART, feedSeqOf, launchOf } from '@/features/chat/feed/to-feed';
import { formatDuration } from '@/i18n/formats';
import { useShellServices } from '@/lib/shell/shell-services';
import {
  FAILED_OUTCOMES,
  OUTCOME_LOOK,
  field,
  outcomeOf,
  toolCallNaming,
  type CallOutcome,
} from './tool-call-outcome';

type ThreadGroupPart = MessagePrimitive.GroupedParts.GroupPart;
/** A part as the rules below read it: its type and the fields the feed build put on it. */
type TurnPart = { readonly type: string };

/** The group paths of a turn's message (chat-aui-model KD-2). */
type TurnGroupKey =
  'group-chain' | 'group-steps' | 'group-reasoning' | `group-launch-${number}`;

const STEPS: readonly TurnGroupKey[] = ['group-chain', 'group-steps'];
const REASONING: readonly TurnGroupKey[] = [...STEPS, 'group-reasoning'];
const NO_GROUP: readonly TurnGroupKey[] = [];

const LAUNCH_PREFIX = 'group-launch-';

export const isLaunchGroup = (type: string): boolean =>
  type.startsWith(LAUNCH_PREFIX);

/** The agents a call launched (KD-4): `launchOf` its artifact; none for any other call. */
const launchedOf = (part: TurnPart): readonly string[] =>
  part.type === 'tool-call'
    ? (launchOf({ artifact: Reflect.get(part, 'artifact') })?.agentIds ?? [])
    : [];

/** The step's subagent block a part joins: a launch call's or a step document's `stepSeq` (KD-2, KD-5). */
const launchPath = (stepSeq: unknown): readonly TurnGroupKey[] => [
  `${LAUNCH_PREFIX}${Number(stepSeq)}`,
];

/** The fields of a call's approval gate its outcome reads (`outcomeOf`). */
const ApprovalStateSchema = z.object({
  id: z.string(),
  approved: z.boolean().optional(),
  resolution: z.enum(['cancelled', 'expired']).optional(),
});

/** A call part's outcome (`outcomeOf` its part). */
function partOutcomeOf(part: TurnPart): CallOutcome {
  const toolName: unknown = Reflect.get(part, 'toolName');
  return outcomeOf({
    artifact: Reflect.get(part, 'artifact'),
    toolName: typeof toolName === 'string' ? toolName : '',
    approval: ApprovalStateSchema.safeParse(Reflect.get(part, 'approval')).data,
  });
}

/** A call that waits for the user: it stands under the chain (TL-03). */
const awaits = (part: TurnPart): boolean =>
  part.type === 'tool-call' && partOutcomeOf(part) === 'awaiting_confirmation';

/** The event an event line carries; null for any other part. */
function eventOf(part: TurnPart): HistoryEvent | null {
  if (part.type !== 'data' || Reflect.get(part, 'name') !== FEED_PART.event)
    return null;
  const data: unknown = Reflect.get(part, 'data');
  return (
    HistoryEventSchema.safeParse(
      typeof data === 'object' && data !== null
        ? Reflect.get(data, 'event')
        : undefined,
    ).data ?? null
  );
}

/** The lines of a turn that are steps; every other `data-*` part of a turn is a result (KD-5). */
const STEP_LINES: ReadonlySet<unknown> = new Set([
  FEED_PART.event,
  FEED_PART.answerRefused,
]);

/**
 * A part's group path in its turn's message (KD-2): reasoning, the general call row, a source and a step line are the
 * steps of the turn's one chain, which the collapsed chain hides whole. A launch call and a document its step's agents
 * named join the step's subagent block. The turn's text, a result — a call its record draws as a card or an answer,
 * the file `save_file` saved, a trainer's or a report's card — the waiting call, the trainer's training-round line
 * (MC-15) and the event that ended the turn get no path: they stand in the turn's flow, in their order, under the
 * chain (`stepsFirst`). `alone` — the call's record draws it on its own (`standsAlone`).
 */
export function turnPathOf(
  part: TurnPart,
  alone: boolean,
): readonly TurnGroupKey[] {
  switch (part.type) {
    case 'reasoning':
      return REASONING;
    case 'text':
      return NO_GROUP;
    case 'source':
      return STEPS;
    case 'file':
      return NO_GROUP;
    case 'tool-call': {
      if (awaits(part)) return NO_GROUP;
      if (launchedOf(part).length > 0)
        return launchPath(field(Reflect.get(part, 'artifact'), 'stepSeq'));
      return alone ? NO_GROUP : STEPS;
    }
    case 'data': {
      const event = eventOf(part);
      if (event !== null)
        return endsTurn({ kind: 'event', content: { event } })
          ? NO_GROUP
          : STEPS;
      const name: unknown = Reflect.get(part, 'name');
      const data: unknown = Reflect.get(part, 'data');
      const stepSeq: unknown =
        typeof data === 'object' && data !== null
          ? Reflect.get(data, 'stepSeq')
          : undefined;
      if (name === FEED_PART.document && typeof stepSeq === 'number')
        return launchPath(stepSeq);
      if (name === FEED_PART.trainingRound) return NO_GROUP;
      return STEP_LINES.has(name) ? STEPS : NO_GROUP;
    }
    default:
      return NO_GROUP;
  }
}

/**
 * A turn's parts with the steps of its chain first, then everything else in its order: the turn's work is one chain at
 * the top, and its text with the results it drew reads below as one flow.
 */
export function stepsFirst<Part extends TurnPart>(
  parts: readonly Part[],
  pathOf: (part: Part) => readonly TurnGroupKey[],
): Part[] {
  const inChain = (part: Part) => pathOf(part)[0] === 'group-chain';
  return [...parts.filter(inChain), ...parts.filter((part) => !inChain(part))];
}

/** The `groupBy` of a turn's message, built once per feed from the registry of views (KD-2). */
export function useTurnGroupBy() {
  const { tools } = useShellServices().slots.feedWidgets;
  const feedKind = useFeedSelector((state) => state.view?.kind ?? null, null);
  return useMemo(
    () =>
      (part: PartState): readonly TurnGroupKey[] =>
        turnPathOf(
          part,
          part.type === 'tool-call' && standsAlone(tools, part, feedKind),
        ),
    [tools, feedKind],
  );
}

/** What the chain's summary counts over its parts (TL-02, MC-1). */
type ChainCounts = {
  /** Tool calls; a launch call stands in the subagent block, outside the chain. */
  calls: number;
  /** Calls that ended in a tool error or a lost server (run-activity.md, «С ошибками»). */
  failed: number;
  /**
   * Steps as the chain shows them: reasoning, text, calls and lines; reasoning parts next to each other are one row.
   * A result — a source, a file, a card, a document — is no step (KD-2).
   */
  steps: number;
  /** Every step is reasoning: the summary reads «Thought». */
  thoughtOnly: boolean;
};

/** A part the chain counts as a step: reasoning, text, a call or a step line (`STEP_LINES` and events). */
function isStep(part: TurnPart): boolean {
  switch (part.type) {
    case 'reasoning':
    case 'text':
    case 'tool-call':
      return true;
    case 'data':
      return (
        eventOf(part) !== null || STEP_LINES.has(Reflect.get(part, 'name'))
      );
    default:
      return false;
  }
}

export function chainCountsOf(parts: readonly TurnPart[]): ChainCounts {
  const counts: ChainCounts = {
    calls: 0,
    failed: 0,
    steps: 0,
    thoughtOnly: true,
  };
  let previous: string | null = null;
  for (const part of parts) {
    if (!isStep(part)) continue;
    if (part.type !== 'reasoning' || previous !== 'reasoning')
      counts.steps += 1;
    if (part.type !== 'reasoning') counts.thoughtOnly = false;
    previous = part.type;
    if (part.type !== 'tool-call') continue;
    counts.calls += 1;
    if (FAILED_OUTCOMES.has(partOutcomeOf(part))) counts.failed += 1;
  }
  return counts;
}

/** The time the turn's message carries (`metadata.timing`, KD-6). */
type TurnTiming = { streamStartTime?: number; totalStreamTime?: number };

/** A part's `timing` as the feed build put it: a call's start and end from its result. */
function timingOf(
  part: TurnPart,
): { startedAt: number; completedAt?: number } | null {
  const timing: unknown = Reflect.get(part, 'timing');
  if (typeof timing !== 'object' || timing === null) return null;
  const startedAt: unknown = Reflect.get(timing, 'startedAt');
  const completedAt: unknown = Reflect.get(timing, 'completedAt');
  if (typeof startedAt !== 'number') return null;
  return typeof completedAt === 'number'
    ? { startedAt, completedAt }
    : { startedAt };
}

/**
 * The chain's «Worked» time in ms (TL-02): from the turn's start, else its first call's, to its last call's end, else
 * the turn's end. Only what a reload reads again counts — calls and the turn — never a reasoning part's live time, so
 * the label is the same live and after a reload. Null when nothing gives both ends.
 */
export function chainDurationOf(
  parts: readonly TurnPart[],
  turn: TurnTiming | undefined,
): number | null {
  let firstStart: number | null = null;
  let lastEnd: number | null = null;
  for (const part of parts) {
    if (part.type !== 'tool-call') continue;
    const timing = timingOf(part);
    if (timing === null) continue;
    firstStart = Math.min(firstStart ?? timing.startedAt, timing.startedAt);
    if (timing.completedAt !== undefined)
      lastEnd = Math.max(lastEnd ?? timing.completedAt, timing.completedAt);
  }
  const turnStart = turn?.streamStartTime;
  const start = turnStart ?? firstStart;
  const end =
    lastEnd ??
    (turnStart === undefined || turn?.totalStreamTime === undefined
      ? null
      : turnStart + turn.totalStreamTime);
  return start === null || end === null || end < start ? null : end - start;
}

export const reasoningDuration = (timing: ThreadGroupPart['timing']) =>
  timing?.completedAt === undefined
    ? undefined
    : Math.round((timing.completedAt - timing.startedAt) / 1000);

/** How the turn ended, for the summary's first part: going, waiting for the user, failed, stopped by the user, or done. */
type TurnEnd = 'running' | 'waiting' | 'failed' | 'stopped' | 'done';

/** A call that is still running. */
const runs = (part: TurnPart): boolean =>
  part.type === 'tool-call' && partOutcomeOf(part) === 'running';

/** How the turn's message ended: its status, else the event that ended it — `failed` outside the chat's error block. */
export function turnEndOf({
  status,
  parts,
}: {
  status?: { readonly type: string } | undefined;
  parts: readonly TurnPart[];
}): TurnEnd {
  if (parts.some(awaits)) return parts.some(runs) ? 'running' : 'waiting';
  if (status?.type === 'running') return 'running';
  if (status?.type === 'incomplete') return 'failed';
  const last = parts.at(-1);
  const event = last === undefined ? null : eventOf(last);
  if (event === 'failed') return 'failed';
  return event !== null && STOP_EVENTS.has(event) ? 'stopped' : 'done';
}

/** What the going turn is on (TL-02): a call by its name. */
type GoingStep = { toolName: string; artifact: unknown } | null;

/**
 * The step the going turn is on: the chain's latest running call. Agents are no
 * step of the summary: the subagent block shows them (KD-2).
 */
export function goingStepOf(chainParts: readonly TurnPart[]): GoingStep {
  const step = chainParts.findLast(runs);
  if (step === undefined) return null;
  const toolName: unknown = Reflect.get(step, 'toolName');
  return {
    toolName: typeof toolName === 'string' ? toolName : '',
    artifact: Reflect.get(step, 'artifact'),
  };
}

/** The parts of a group of the turn's message, by its indices. */
const useGroupParts = (group: ThreadGroupPart): readonly PartState[] =>
  useAuiState(
    useShallow((s) =>
      group.indices.flatMap((index) => {
        const part = s.message.parts[index];
        return part === undefined ? [] : [part];
      }),
    ),
  );

/**
 * The turn's chain (run-activity.md; TL-01, TL-02): the summary, then along the guide line the step segments, which only
 * the open chain shows, and the results, which stay in view. A chain of one step is that step's own row:
 * the summary hides and the step shows, in the same tree, so open rows survive a second step. A search target among its
 * steps opens it. `thought` — what the agent thinks about now: the going turn's summary while no call runs.
 */
export const TurnChain: FC<{
  group: ThreadGroupPart;
  thought: string | null;
  children: ReactNode;
}> = ({ group, thought, children }) => {
  const parts = useGroupParts(group);
  const counts = useMemo(() => chainCountsOf(parts), [parts]);
  return (
    <ChainSummary parts={parts} counts={counts} thought={thought}>
      {children}
    </ChainSummary>
  );
};

function ChainSummary({
  parts,
  counts,
  thought,
  children,
}: {
  parts: readonly PartState[];
  counts: ChainCounts;
  thought: string | null;
  children: ReactNode;
}) {
  const t = useTranslations('chat.activity');
  const tFormats = useTranslations('formats');
  const { tools } = useMessages();
  const end = useAuiState((s) => turnEndOf(s.message));
  const turnTiming = useMessageTiming();
  const going = useMemo(() => goingStepOf(parts), [parts]);
  const [open, setOpen] = useOpenOnMark((mark) =>
    parts.some(
      (part) =>
        (mark.callId !== null &&
          part.type === 'tool-call' &&
          part.toolCallId === mark.callId) ||
        (mark.seq !== null &&
          'id' in part &&
          typeof part.id === 'string' &&
          feedSeqOf(part.id) === mark.seq),
    ),
  );

  const single = counts.steps <= 1;
  const worked = chainDurationOf(parts, turnTiming);
  const duration = worked === null ? null : formatDuration(tFormats, worked);
  const running = end === 'running';
  // The turn is not over yet: it works or waits for the user.
  const unfinished = running || end === 'waiting';
  const thinking = running && going === null && thought !== null;
  const lead = thinking
    ? thought
    : end === 'waiting'
      ? t('waiting')
      : running
        ? // MC-1: «Working» or «Working · {step}», the call the turn is on.
          going === null
          ? t('working')
          : t('workingStep', {
              step: toolCallNaming(tools, going.toolName, going.artifact).name,
            })
        : duration === null
          ? null
          : t(
              end === 'failed'
                ? 'failedAfter'
                : end === 'stopped'
                  ? 'stoppedAfter'
                  : counts.thoughtOnly
                    ? 'thought'
                    : 'worked',
              { duration },
            );
  const look = OUTCOME_LOOK[running ? 'running' : 'awaiting_confirmation'];
  const label = [
    lead,
    unfinished || counts.calls === 0
      ? null
      : tFormats('toolCallCount', { count: counts.calls }),
  ]
    .filter((part) => part !== null)
    .join(' · ');
  const failed =
    counts.failed > 0 ? t('failed', { count: counts.failed }) : null;

  return (
    <RunActivity
      status={
        unfinished ? 'running' : end === 'done' ? 'complete' : 'incomplete'
      }
      open={single || open}
      onOpenChange={setOpen}
      summaryHidden={single}
      // The name joins the failed part with the separator its two spans cannot carry.
      ariaLabel={failed === null ? undefined : `${label} · ${failed}`}
      statusLabel={
        <>
          {unfinished && (
            <span
              className={cn(
                'inline-flex size-4 shrink-0 items-center justify-center',
                look.tone,
              )}
            >
              <StatusGlyph Icon={look.Icon} spinning={running} />
            </span>
          )}
          {/* When the row truncates, a thought loses its end and any other label its start. */}
          <span
            className={cn(
              'min-w-0 truncate',
              !thinking && '[direction:rtl] [text-align:left]',
              running && 'shimmer',
            )}
          >
            <bdi>{label}</bdi>
          </span>
        </>
      }
      trailingLabel={
        failed === null ? undefined : (
          <span
            data-slot="chain-trigger-failed"
            className="text-destructive inline-flex shrink-0 items-center gap-1"
          >
            <span aria-hidden className="text-muted-foreground">
              ·
            </span>
            <CircleXIcon aria-hidden className="size-3.5 shrink-0" />
            {failed}
          </span>
        )
      }
    >
      {children}
    </RunActivity>
  );
}

/** The steps the collapsed chain hides (`group-steps`). */
export const ChainSteps: FC<{ children: ReactNode }> = ({ children }) => (
  <RunActivitySteps>{children}</RunActivitySteps>
);

/** A launch call of the group as the block reads it; any other part of the group — a step's document — is none. */
function launchCallOf(part: PartState): LaunchCall | null {
  if (part.type !== 'tool-call') return null;
  const launch = launchOf(part);
  return launch === null
    ? null
    : {
        callId: part.toolCallId,
        toolName: part.toolName,
        args: part.args,
        ...launch,
      };
}

/**
 * The subagent block of one step (`group-launch-{stepSeq}`; KD-3, TL-04 – TL-06): the list of the agents its launch
 * calls started, then the documents their reports named. The launch calls' own views draw nothing.
 */
export const LaunchGroup: FC<{
  group: ThreadGroupPart;
  children: ReactNode;
}> = ({ group, children }) => {
  const parts = useGroupParts(group);
  const calls = useMemo(
    () => parts.flatMap((part) => launchCallOf(part) ?? []),
    [parts],
  );
  return <SubagentBlock calls={calls}>{children}</SubagentBlock>;
};
