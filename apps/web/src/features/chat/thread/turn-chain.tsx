'use client';

import {
  field,
  awaits,
  eventOf,
  STEP_LINES,
  turnEndOf,
  ActivitySummary,
  RunActivitySteps,
} from '@overture-os/ui';
export {
  chainCountsOf,
  chainDurationOf,
  goingStepOf,
  turnEndOf,
} from '@overture-os/ui';
import { useMemo, type FC, type ReactNode } from 'react';
import {
  MessagePrimitive,
  useAuiState,
  useMessageTiming,
  type PartState,
} from '@assistant-ui/react';
import { useShallow } from 'zustand/react/shallow';
import { endsTurn } from '@overture-os/contracts';
import {
  SubagentBlock,
  type LaunchCall,
} from '@/features/chat/cards/subagent-block';
import { standsAlone } from '@/features/chat/feed/feed-widgets';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import { useOpenOnMark } from '@/features/chat/feed/search-target';
import { FEED_PART, feedSeqOf, launchOf } from '@/features/chat/feed/to-feed';
import { useShellServices } from '@/lib/shell/shell-services';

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
  const end = useAuiState((s) => turnEndOf(s.message));
  const turnTiming = useMessageTiming();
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

  return (
    <ActivitySummary
      parts={parts}
      end={end}
      turnTiming={turnTiming}
      thought={thought}
      open={open}
      setOpen={setOpen}
    >
      {children}
    </ActivitySummary>
  );
};

/** The steps the collapsed chain hides (group-steps). */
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
