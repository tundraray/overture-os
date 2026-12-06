'use client';

import {
  AGENTS_ACTION_PLAN_CONFIRMATION,
  AGENTS_BRIEF_CONFIRMATION,
  AGENTS_CONNECT_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  AGENTS_TOOL_CONFIRMATION,
  IDENTITY_INSTRUCTIONS_CONFIRMATION,
  LIBRARY_RECORD_CONFIRMATION,
} from '@overture-os/contracts';
import { ReportCompact } from '@/features/chat/cards/agent-report';
import { ConnectCard } from '@/features/chat/cards/connect-card';
import { DecisionCard } from '@/features/chat/cards/decision/decision-card';
import {
  AnswerRefusedLine,
  EventLine,
  QueuedLine,
} from '@/features/chat/cards/event-line';
import { InstructionsCard } from '@/features/chat/cards/instructions-card';
import { DocumentCompact } from '@/features/chat/cards/notepad-document';
import { QuestionCard } from '@/features/chat/cards/question-card';
import { RunCard } from '@/features/chat/cards/run-card';
import {
  feedPartComponents,
  type FeedWidgets,
} from '@/features/chat/feed/feed-widgets';
import { FEED_PART } from '@/features/chat/feed/to-feed';
import { FileCompact } from '@/features/chat/file-compact';
import { ScheduleCard } from '@/features/schedules/schedule-card';
import { TaskCard } from '@/features/tracker/task-card';
import { OfferCompact } from '@/features/training/offer-card';
import { PlanCompact } from '@/features/training/plan-card';
import { SelfLearningField } from '@/features/training/self-learning-field';
import { TestRunCompact } from '@/features/training/test-run-card';
import {
  TestRunNote,
  TestRunSubmit,
  useTestRunStart,
} from '@/features/training/test-run-start';
import { TrainerFooter } from '@/features/training/trainer-footer';
import { TrainingBlock } from '@/features/training/training-block';
import { TrainingLine } from '@/features/training/training-line';
import {
  TrainingCompact,
  TrainingRoundLine,
} from '@/features/training/training-card';
import type { ShellSlots } from '@/lib/shell/shell-slots';

/**
 * The registry of feed widget kinds (feed-widgets design-web.md, KD-1; code-system feed-widget.md): each part and
 * decision kind to the views of the area that owns it. Its shape is chat's `FeedWidgets`.
 */
const FEED_WIDGETS = {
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
} satisfies FeedWidgets;

/** The shell's slots (`ShellSlots`): one value for every shell, as the areas' components are. */
export const SHELL_SLOTS: ShellSlots = {
  feedWidgets: FEED_WIDGETS,
  feedParts: feedPartComponents(FEED_WIDGETS),
  TrainerFooter,
  TrainingLine,
  testRun: {
    useStart: useTestRunStart,
    Note: TestRunNote,
    Submit: TestRunSubmit,
  },
  TrainingBlock,
  SelfLearningField,
};
