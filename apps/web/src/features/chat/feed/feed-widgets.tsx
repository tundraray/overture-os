'use client';

import type { ComponentType, FC } from 'react';
import type { DataMessagePartComponent } from '@assistant-ui/react';
import {
  AGENTS_ACTION_PLAN_CONFIRMATION,
  AGENTS_BRIEF_CONFIRMATION,
  AGENTS_CONNECT_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  AGENTS_TOOL_CONFIRMATION,
  IDENTITY_INSTRUCTIONS_CONFIRMATION,
  LIBRARY_RECORD_CONFIRMATION,
  type ConfirmationKind,
} from '@overture-os/contracts';
import { ReportCompact } from '@/features/chat/cards/agent-report';
import type { WaitingCardProps } from '@/features/chat/cards/card-parts';
import type { OpenCard } from '@/features/chat/cards/compact-card';
import { FileCompact } from '@/features/chat/file-compact';
import {
  DecisionCard,
  OfferCompact,
  PlanCompact,
} from '@/features/chat/cards/decision-card';
import {
  AnswerRefusedLine,
  EventLine,
  QueuedLine,
  TrainingRoundLine,
} from '@/features/chat/cards/event-line';
import { ConnectCard } from '@/features/chat/cards/connect-card';
import { InstructionsCard } from '@/features/chat/cards/instructions-card';
import { DocumentCompact } from '@/features/chat/cards/notepad-document';
import { QuestionCard } from '@/features/chat/cards/question-card';
import { RunCard, TestRunCompact } from '@/features/chat/cards/run-card';
import { TrainingCompact } from '@/features/chat/cards/training-card';
import { ScheduleCard } from '@/features/schedules/schedule-card';
import { TaskCard } from '@/features/tracker/task-card';
import type { PanelTab } from '@/features/shell/workspace/panel-store';
import { useFeedSelector, useOpenTab } from './feed-context';
import { sourceOfKey, viewSourceKeyOf, type FeedSource } from './feed-store';
import {
  FEED_PART,
  feedThreadIdOf,
  type FeedPartData,
  type FeedPartName,
} from './to-feed';

/** Where a card stands: its feed's source and the conversation the feed stands in. */
type CardFeed = { source: FeedSource; threadId: string | null };

/**
 * The registry of feed widget kinds (feed-widgets design-web.md, KD-1; code-system feed-widget.md). A part of the
 * feed is a light row, which expands in place and leaves the panel alone, or a content card: its compact view and the
 * tab «Открыть» opens. A decision kind names its card in the waiting stack. A part or a kind without its entry, or an
 * entry without every view of its class, fails the typecheck.
 */
export const FEED_WIDGETS = {
  [FEED_PART.runCard]: { class: 'row', Row: RunCard },
  [FEED_PART.event]: { class: 'row', Row: EventLine },
  [FEED_PART.answerRefused]: { class: 'row', Row: AnswerRefusedLine },
  [FEED_PART.queued]: { class: 'row', Row: QueuedLine },
  [FEED_PART.trainingRound]: { class: 'row', Row: TrainingRoundLine },
  [FEED_PART.report]: {
    class: 'card',
    Compact: ReportCompact,
    tab: (data, name, { source }) => ({
      kind: 'report',
      source,
      seq: data.seq,
      name,
    }),
  },
  [FEED_PART.document]: {
    class: 'card',
    Compact: DocumentCompact,
    // An inherited document stays with the source conversation: no «Открыть» (compact-card.md, «В ветке»).
    tab: (data, name, { threadId }) =>
      data.inherited || threadId === null
        ? null
        : { kind: 'document', threadId, documentId: data.documentId, name },
  },
  [FEED_PART.offer]: {
    class: 'card',
    Compact: OfferCompact,
    tab: (data, name) => ({
      kind: 'offer',
      seq: data.seq,
      callId: data.offer.callId,
      name,
    }),
  },
  [FEED_PART.plan]: {
    class: 'card',
    Compact: PlanCompact,
    tab: (data, name) => ({
      kind: 'plan',
      seq: data.seq,
      callId: data.plan.callId,
      name,
    }),
  },
  // The conversation's one tab «Test»: every test run card selects it.
  [FEED_PART.testRunCard]: {
    class: 'card',
    Compact: TestRunCompact,
    tab: () => ({ kind: 'run' }),
  },
  // The conversation's one tab «Training»: every training card selects it, and it shows the latest training.
  [FEED_PART.trainingCard]: {
    class: 'card',
    Compact: TrainingCompact,
    tab: () => ({ kind: 'run' }),
  },
  [FEED_PART.scheduleCard]: {
    class: 'card',
    Compact: ScheduleCard,
    tab: (data, name) => ({
      kind: 'schedule',
      scheduleId: data.scheduleId,
      name,
    }),
  },
  [FEED_PART.taskCard]: {
    class: 'card',
    Compact: TaskCard,
    tab: (data, name) => ({ kind: 'task', taskId: data.taskId, name }),
  },
  // A file's card opens it by its kind itself — a panel tab, a new browser tab or the download — so the registry builds
  // no tab for it (file-preview KD-5).
  [FEED_PART.file]: { class: 'card', Compact: FileCompact, tab: () => null },
  [AGENTS_TOOL_CONFIRMATION]: { waiting: DecisionCard },
  [AGENTS_BRIEF_CONFIRMATION]: { waiting: DecisionCard },
  [LIBRARY_RECORD_CONFIRMATION]: { waiting: DecisionCard },
  [AGENTS_QUESTION_CONFIRMATION]: { waiting: QuestionCard },
  [IDENTITY_INSTRUCTIONS_CONFIRMATION]: { waiting: InstructionsCard },
  // The order of steps (turn-context KD-3): DecisionCard picks its «Proposed steps» variant by the kind.
  [AGENTS_ACTION_PLAN_CONFIRMATION]: { waiting: DecisionCard },
  // A server the agent needs connected (personal-token KD-3, CC-01).
  [AGENTS_CONNECT_CONFIRMATION]: { waiting: ConnectCard },
} satisfies {
  [K in FeedPartName]:
    | { class: 'row'; Row: FC<{ data: FeedPartData[K] }> }
    | {
        class: 'card';
        Compact: FC<{ data: FeedPartData[K]; onOpen: OpenCard }>;
        /** The tab of the part's item: its kind and params from the part, the card's name and the card's feed. */
        tab: (
          data: FeedPartData[K],
          name: string,
          feed: CardFeed,
        ) => PanelTab | null;
      };
} & { [K in ConfirmationKind]: { waiting: ComponentType<WaitingCardProps> } };

/** Any card entry: TypeScript does not pair a part's name with its entry inside a loop; the registry's type does. */
type AnyCardEntry = {
  class: 'card';
  Compact: FC<{ data: unknown; onOpen: OpenCard }>;
  tab: (data: unknown, name: string, feed: CardFeed) => PanelTab | null;
};

/** A content card's part: its compact view, with «Открыть» opening the tab its entry names. */
function cardPart(entry: AnyCardEntry): DataMessagePartComponent {
  const { Compact } = entry;
  return function CardPart({ data }: { data: unknown }) {
    const openTab = useOpenTab();
    const sourceKey = useFeedSelector(
      (state) => viewSourceKeyOf(state.view),
      null,
    );
    const threadId = useFeedSelector(
      (state) => feedThreadIdOf(state.view),
      null,
    );
    const feed: CardFeed | null =
      sourceKey === null ? null : { source: sourceOfKey(sourceKey), threadId };
    // A card without a tab (an inherited document) has no «Открыть»; the name is only known on the press.
    const opens = feed !== null && entry.tab(data, '', feed) !== null;
    return (
      <Compact
        data={data}
        onOpen={
          feed === null || openTab === null || !opens
            ? null
            : (button, name) => {
                const tab = entry.tab(data, name, feed);
                if (tab !== null) openTab(tab, button);
              }
        }
      />
    );
  };
}

/** The feed's `data-*` parts by name for assistant-ui, derived from the registry (KD-1). */
export const FEED_PART_COMPONENTS = {
  data: {
    by_name: Object.fromEntries(
      Object.values(FEED_PART).map((name) => {
        const entry = FEED_WIDGETS[name];
        return [
          name,
          entry.class === 'row'
            ? (entry.Row as DataMessagePartComponent)
            : cardPart(entry as AnyCardEntry),
        ];
      }),
    ),
  },
};
