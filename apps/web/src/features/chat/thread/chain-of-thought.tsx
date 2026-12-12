'use client';

import { useEffect, useMemo, useRef, type FC, type ReactNode } from 'react';
import { useMessages, useTranslations } from 'next-intl';
import {
  ChainOfThoughtByIndicesProvider,
  ChainOfThoughtPrimitive,
  MessagePrimitive,
  useAui,
  useAuiState,
  useScrollLock,
  type PartState,
} from '@assistant-ui/react';
import { LoaderCircleIcon } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { StatusGlyph } from '@/components/agent-status';
import {
  CollapsibleContent,
  CollapsibleRoot,
} from '@/components/collapsible-root';
import { standsAlone } from '@/features/chat/feed/feed-widgets';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import { useOpenOnMark } from '@/features/chat/feed/search-target';
import { formatDuration } from '@/i18n/formats';
import { useShellServices } from '@/lib/shell/shell-services';
import { cn } from '@/lib/utils';
import { ANIMATION_DURATION } from './reasoning';
import { TIMELINE_ROW_CLASS, TimelineChevron } from './timeline-row';
import { outcomeOf, toolCallNaming } from './tool-call-outcome';

type ThreadGroupPart = MessagePrimitive.GroupedParts.GroupPart;

/**
 * The answer's parts by place (run-activity.md): reasoning and call rows that follow each other are one chain of
 * thought; a call drawn as a card or an answer stands on its own and breaks the chain, and the answer's text stands
 * between chains. Placement follows what a call draws, so a refused card call is a call row in the chain.
 */
export function useChainGroupBy() {
  const { tools } = useShellServices().slots.feedWidgets;
  const feedKind = useFeedSelector((state) => state.view?.kind ?? null, null);
  return useMemo(
    () =>
      (part: PartState): readonly `group-${string}`[] => {
        if (part.type === 'reasoning')
          return ['group-chainOfThought', 'group-reasoning'];
        if (part.type === 'tool-call')
          return standsAlone(tools, part, feedKind)
            ? []
            : ['group-chainOfThought'];
        return [];
      },
    [tools, feedKind],
  );
}

export const reasoningDuration = (timing: ThreadGroupPart['timing']) =>
  timing?.completedAt === undefined
    ? undefined
    : Math.round((timing.completedAt - timing.startedAt) / 1000);

/**
 * The calls of a chain with their outcomes. The feed's messages are complete for the library, so a call's own outcome
 * tells that it runs or waits on the user; its id lets a search target among them open the chain (KD-7).
 */
function useChainCalls(group: ThreadGroupPart) {
  const { tools } = useMessages();
  // The parts keep their identity while they do not change, so the shallow compare re-renders only on a change.
  const parts = useAuiState(
    useShallow((s) =>
      group.indices.flatMap((index) => {
        const part = s.message.parts[index];
        return part?.type === 'tool-call' ? [part] : [];
      }),
    ),
  );
  const rows = parts.map((part) => ({
    id: part.toolCallId,
    outcome: outcomeOf(part.artifact, part.toolName),
    name: toolCallNaming(tools, part.toolName, part.artifact).name,
  }));
  return {
    ids: rows.map(({ id }) => id),
    // While the chain runs, its row names the call that runs, as that call's own row does.
    running:
      rows.findLast(({ outcome }) => outcome === 'running')?.name ?? null,
    awaiting: rows.some(({ outcome }) => outcome === 'awaiting_confirmation'),
  };
}

type ChainCalls = ReturnType<typeof useChainCalls>;

/**
 * A series of reasoning and call rows (run-activity.md). A series of one step — one call or one reasoning row — is
 * that row itself; a longer one is the library's chain of thought under one collapsed row.
 */
export const ChainOfThought: FC<{
  group: ThreadGroupPart;
  children: ReactNode;
}> = ({ group, children }) => {
  const calls = useChainCalls(group);
  const first = group.indices[0];
  const last = group.indices.at(-1);
  // Reasoning parts next to each other are one reasoning row: without a call the series is one step.
  if (
    calls.ids.length === 0 ||
    group.indices.length === 1 ||
    first === undefined ||
    last === undefined
  )
    return children;
  return (
    <ChainOfThoughtByIndicesProvider startIndex={first} endIndex={last}>
      <ChainRow group={group} calls={calls}>
        {children}
      </ChainRow>
    </ChainOfThoughtByIndicesProvider>
  );
};

/**
 * The chain's collapsed row: «Working · {the call that runs}» while it runs; once done, how long its steps took and how
 * many calls it made. Opens for a search target inside it and while a call in it waits on the user.
 */
function ChainRow({
  group,
  calls,
  children,
}: {
  group: ThreadGroupPart;
  calls: ChainCalls;
  children: ReactNode;
}) {
  const t = useTranslations('chat.activity');
  const tFormats = useTranslations('formats');
  const aui = useAui();
  const collapsed = useAuiState((s) => s.chainOfThought.collapsed);
  const rootRef = useRef<HTMLDivElement>(null);
  const lockScroll = useScrollLock(rootRef, ANIMATION_DURATION);
  const [marked, setMarked] = useOpenOnMark(
    (mark) => mark.callId !== null && calls.ids.includes(mark.callId),
  );
  useEffect(() => {
    if (!marked) return;
    aui.chainOfThought.setCollapsed(false);
    setMarked(false);
  }, [marked, aui, setMarked]);

  const open = !collapsed || calls.awaiting;
  const running = calls.running !== null;
  const count = tFormats('toolCallCount', { count: calls.ids.length });
  const { timing } = group;
  const label = running
    ? `${t('working')} · ${calls.running}`
    : timing?.completedAt === undefined
      ? count
      : `${t('worked', {
          duration: formatDuration(
            tFormats,
            timing.completedAt - timing.startedAt,
          ),
        })} · ${count}`;

  return (
    <ChainOfThoughtPrimitive.Root asChild>
      <CollapsibleRoot
        ref={rootRef}
        open={open}
        data-slot="run-activity"
        className="w-full"
      >
        <ChainOfThoughtPrimitive.AccordionTrigger
          data-slot="chain-trigger"
          // The chevron and the text read the open state as the feed's other rows do.
          data-panel-open={open ? '' : undefined}
          onClick={lockScroll}
          className={TIMELINE_ROW_CLASS}
        >
          {running && (
            <span className="text-info inline-flex size-4 shrink-0 items-center justify-center">
              <StatusGlyph Icon={LoaderCircleIcon} spinning />
            </span>
          )}
          <span
            data-slot="chain-trigger-label"
            className={cn('min-w-0 truncate', running && 'shimmer')}
          >
            {label}
          </span>
          <TimelineChevron />
        </ChainOfThoughtPrimitive.AccordionTrigger>
        <CollapsibleContent className="data-open:animate-collapsible-down data-closed:animate-collapsible-up overflow-hidden ease-(--ease-out) [--tw-duration:var(--duration-normal)] data-closed:pointer-events-none">
          {/* The steps along the answer's guide line, 0 px apart (tool-call.md). */}
          <div className="guide-line flex flex-col">{children}</div>
        </CollapsibleContent>
      </CollapsibleRoot>
    </ChainOfThoughtPrimitive.Root>
  );
}
