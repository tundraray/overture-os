'use client';

import { CircleXIcon } from 'lucide-react';
import { type ReactNode } from 'react';
import { useMessages, useTranslations } from 'use-intl';
import { z } from 'zod';

import { FEED_PART, STOP_EVENTS } from '@overture-os/client';
import {
  CliToolSchema,
  HistoryEventSchema,
  type HistoryEvent,
} from '@overture-os/contracts';

import {
  cn,
  FAILED_OUTCOMES,
  formatDuration,
  OUTCOME_LOOK,
  outcomeOf,
  toolCallNaming,
  type CallOutcome,
} from '../lib';

import { RunActivity } from './run-activity';
import { StatusGlyph } from './status-glyph';

type TurnPart = { readonly type: string };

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

/** A call that waits for the user: it stands under the chain. */
export const awaits = (part: TurnPart): boolean =>
  part.type === 'tool-call' && partOutcomeOf(part) === 'awaiting_confirmation';

/** The event an event line carries; null for any other part. */
export function eventOf(part: TurnPart): HistoryEvent | null {
  if (part.type !== 'data' || Reflect.get(part, 'name') !== FEED_PART.event) {
    return null;
  }

  const data: unknown = Reflect.get(part, 'data');
  return (
    HistoryEventSchema.safeParse(
      typeof data === 'object' && data !== null
        ? Reflect.get(data, 'event')
        : undefined,
    ).data ?? null
  );
}

/** The lines of a turn that are steps; every other `data-*` part of a turn is a result. */
export const STEP_LINES: ReadonlySet<unknown> = new Set([
  FEED_PART.event,
  FEED_PART.answerRefused,
]);

/** What the chain's summary counts over its parts. */
export type ChainCounts = {
  /** Tool calls; a launch call stands in the subagent block, outside the chain. */
  calls: number;
  /** Calls that ended in a tool error, a lost server or an unknown outcome (run-activity.md, «С ошибками»). */
  failed: number;
  /**
   * Steps as the chain shows them: reasoning, text, calls and lines; reasoning parts next to each other are one row.
   * A result — a source, a file, a card, a document — is no step.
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

/** The calls, failures and steps of the chain, as its summary tells them. @internal */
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
    if (part.type !== 'reasoning' || previous !== 'reasoning') {
      counts.steps += 1;
    }
    if (part.type !== 'reasoning') counts.thoughtOnly = false;

    previous = part.type;
    if (part.type !== 'tool-call') continue;
    // A line about the program itself, not a call it made.
    if (Reflect.get(part, 'toolName') === CliToolSchema.enum.cli_notice) {
      continue;
    }

    counts.calls += 1;
    if (FAILED_OUTCOMES.has(partOutcomeOf(part))) counts.failed += 1;
  }

  return counts;
}

/** The time the turn's message carries. */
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
 * The chain's «Worked» time in ms: from the turn's start, else its first call's, to its last call's end, else
 * the turn's end. Only what a reload reads again counts — calls and the turn — never a reasoning part's live time, so
 * the label is the same live and after a reload. Null when nothing gives both ends.
 * @internal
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

    if (timing.completedAt !== undefined) {
      lastEnd = Math.max(lastEnd ?? timing.completedAt, timing.completedAt);
    }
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

/** How the turn ended, for the summary's first part: going, waiting for the user, failed, stopped by the user, or done. */
export type TurnEnd = 'running' | 'waiting' | 'failed' | 'stopped' | 'done';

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

/** What the going turn is on: a call by its name. */
type GoingStep = { toolName: string; artifact: unknown } | null;

/**
 * The step the going turn is on: the chain's latest running call. Agents are no
 * step of the summary: the subagent block shows them.
 * @internal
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

const RUN_STATUS = {
  running: 'running',
  waiting: 'running',
  done: 'complete',
  failed: 'incomplete',
  stopped: 'incomplete',
} as const satisfies Record<TurnEnd, string>;

/** The line of a turn that is over, by how it ended. */
function durationKey(end: TurnEnd, thoughtOnly: boolean) {
  if (end === 'failed') return 'failedAfter';
  if (end === 'stopped') return 'stoppedAfter';

  return thoughtOnly ? 'thought' : 'worked';
}

export function ActivitySummary({
  parts,
  end,
  turnTiming,
  thought,
  open,
  setOpen,
  children,
}: {
  parts: readonly TurnPart[];
  end: TurnEnd;
  turnTiming?: TurnTiming;
  thought: string | null;
  open: boolean;
  setOpen: (open: boolean) => void;
  children: ReactNode;
}) {
  const t = useTranslations('chat.activity');
  const tFormats = useTranslations('formats');
  const { tools } = useMessages();
  const counts = chainCountsOf(parts);
  const going = goingStepOf(parts);
  const single = counts.steps <= 1;
  const worked = chainDurationOf(parts, turnTiming);
  const duration = worked === null ? null : formatDuration(tFormats, worked);
  const running = end === 'running';
  // The turn is not over yet: it works or waits for the user.
  const unfinished = running || end === 'waiting';
  const thinking = running && going === null && thought !== null;

  const leadText = (): string | null => {
    if (thinking) return thought;
    if (end === 'waiting') return t('waiting');

    if (running) {
      // «Working» or «Working · {step}», the call the turn is on.
      if (going === null) return t('working');

      return t('workingStep', {
        step: toolCallNaming(tools, going.toolName, going.artifact).name,
      });
    }

    if (duration === null) return null;

    return t(durationKey(end, counts.thoughtOnly), { duration });
  };

  const lead = leadText();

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
      status={RUN_STATUS[end]}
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
