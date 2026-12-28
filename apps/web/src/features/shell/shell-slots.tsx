'use client';

import {
  AGENTS_ACTION_PLAN_CONFIRMATION,
  AGENTS_BRIEF_CONFIRMATION,
  AGENTS_CONNECT_CONFIRMATION,
  AGENTS_ELICITATION_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  AGENTS_TOOL_CONFIRMATION,
  ASK_USER_TOOL,
  CREATE_APP_TOOL,
  EDIT_APP_TOOL,
  FormSchema,
  IDENTITY_INSTRUCTIONS_CONFIRMATION,
  LIBRARY_RECORD_CONFIRMATION,
  MANAGE_SCHEDULE_TOOL,
  MANAGE_TASK_TOOL,
  NOTEPAD_CREATE_TOOL,
  PRESENT_TOOL,
  START_AGENT_TOOL,
  START_DEEP_AGENT_TOOL,
  START_TRAINER_TOOL,
  TASK_CREATE_TOOL,
  TASK_GET_TOOL,
  TASK_LIST_TOOL,
  TASK_TOOL,
  TASK_UPDATE_TOOL,
  TRAINER_OFFER_CONFIRMATION,
  TRAINER_PLAN_CONFIRMATION,
} from '@overture-os/contracts';
import { AppCard } from '@/features/apps/app-card';
import { ConnectCard } from '@/features/chat/cards/connect-card';
import { DecisionCard } from '@/features/chat/cards/decision/decision-card';
import {
  AnswerRefusedLine,
  EventLine,
  QueuedLine,
} from '@/features/chat/cards/event-line';
import { InstructionsCard } from '@/features/chat/cards/instructions-card';
import { DocumentCompact } from '@/features/chat/cards/notepad-document';
import { PlanCard } from '@/features/chat/cards/plan-card';
import { QuestionCard } from '@/features/chat/cards/question-card';
import { ElicitationCard } from '@overture-os/ui';
import { QuestionReceipt } from '@/features/chat/cards/question-receipt';
import {
  feedPartComponents,
  feedToolkit,
  type FeedWidgets,
} from '@/features/chat/feed/feed-widgets';
import {
  appBuildOf,
  documentCardOf,
  FEED_PART,
  launchOf,
  planCardOf,
  PROCEDURE_TOOL,
  procedureOf,
  scheduleCardOf,
  taskCardOf,
  type DocumentPartData,
  type NewDocumentData,
} from '@/features/chat/feed/to-feed';
import { presentationSpec } from '@/features/chat/presentation/presentation-spec';
import { PresentationView } from '@/features/chat/presentation/presentation-view';
import { ProcedureRow } from '@/features/chat/thread/tool-fallback.aui';
import { ScheduleCard } from '@/features/schedules/schedule-card';
import { TaskCard } from '@/features/tracker/task-card';
import { OfferCard } from '@/features/training/offer-card';
import { TrainerPlanCard } from '@/features/training/plan-card';
import { SelfLearningField } from '@/features/training/self-learning-field';
import { TestRunCompact } from '@/features/training/test-run-card';
import { TrainerFooter } from '@/features/training/trainer-footer';
import { TrainingBlock } from '@/features/training/training-block';
import { TrainingLine } from '@/features/training/training-line';
import {
  TrainingCompact,
  TrainingRoundLine,
} from '@/features/training/training-card';
import type { PanelTab } from '@/lib/shell/panel-store';
import type { ShellSlots } from '@/lib/shell/shell-slots';

/** A document card's tab; none for a document without a number yet and for an inherited one, which stays with the source conversation. */
const documentTab = (
  data: DocumentPartData | NewDocumentData,
  name: string,
  { threadId }: { threadId: string | null },
): PanelTab | null =>
  data.documentId === null || data.inherited || threadId === null
    ? null
    : { kind: 'document', threadId, documentId: data.documentId, name };

/**
 * Each of the four tools that start agents (chat-aui-model KD-3): the step's subagent block draws its calls, so the call
 * with `agentIds` draws nothing of its own; without the record the general call row would draw it inside the block.
 */
const LAUNCH_ROW = {
  class: 'row',
  dataOf: launchOf,
  Row: () => null,
} satisfies FeedWidgets['tools'][typeof START_AGENT_TOOL];

/**
 * The plan card under each of the four task-list tools (chat-elements KD-2): the turn's first call in a conversation's
 * feed; «Открыть» selects the conversation's one tab «Plan».
 */
const PLAN_CARD = {
  class: 'card',
  dataOf: planCardOf,
  Compact: PlanCard,
  tab: () => ({ kind: 'tasks' }),
} satisfies FeedWidgets['tools'][typeof TASK_LIST_TOOL];

/**
 * The app card under both build tools: on the first call of an app's build group of a turn; the
 * group's other calls stay rows. «Открыть» opens the app's one tab once the app has an id.
 */
const APP_CARD = {
  class: 'card',
  dataOf: appBuildOf,
  Compact: AppCard,
  tab: ({ appId }, name) =>
    appId === null ? null : { kind: 'app', appId, name },
} satisfies FeedWidgets['tools'][typeof CREATE_APP_TOOL];

/**
 * The registry of feed widget kinds (feed-widgets design-web.md, KD-1; code-system feed-widget.md): each part and
 * decision kind to the views of the area that owns it. Its shape is chat's `FeedWidgets`.
 */
const FEED_WIDGETS = {
  [FEED_PART.event]: { class: 'row', Row: EventLine },
  [FEED_PART.answerRefused]: { class: 'row', Row: AnswerRefusedLine },
  [FEED_PART.queued]: { class: 'row', Row: QueuedLine },
  [FEED_PART.trainingRound]: { class: 'row', Row: TrainingRoundLine },
  [FEED_PART.document]: {
    class: 'card',
    Compact: DocumentCompact,
    tab: documentTab,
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
  [AGENTS_TOOL_CONFIRMATION]: { waiting: DecisionCard },
  [AGENTS_BRIEF_CONFIRMATION]: { waiting: DecisionCard },
  [LIBRARY_RECORD_CONFIRMATION]: { waiting: DecisionCard },
  [AGENTS_QUESTION_CONFIRMATION]: { waiting: QuestionCard },
  // A server's request in the middle of its tool's call: the question card's body (chat-forms KD-4).
  [AGENTS_ELICITATION_CONFIRMATION]: { waiting: ElicitationCard },
  [IDENTITY_INSTRUCTIONS_CONFIRMATION]: { waiting: InstructionsCard },
  // The order of steps (turn-context KD-3): DecisionCard picks its «Proposed steps» variant by the kind.
  [AGENTS_ACTION_PLAN_CONFIRMATION]: { waiting: DecisionCard },
  // A server the agent needs connected (personal-token KD-3, CC-01).
  [AGENTS_CONNECT_CONFIRMATION]: { waiting: ConnectCard },
  // The test-run trainer's cards (create-and-test KD-3): its plan, and a library agent that already fits the task.
  [TRAINER_PLAN_CONFIRMATION]: { waiting: TrainerPlanCard },
  [TRAINER_OFFER_CONFIRMATION]: { waiting: OfferCard },
  // The tools whose calls have their own view, by the exact name the call carries.
  tools: {
    [MANAGE_SCHEDULE_TOOL]: {
      class: 'card',
      dataOf: scheduleCardOf,
      Compact: ScheduleCard,
      tab: (data, name) => ({
        kind: 'schedule',
        scheduleId: data.scheduleId,
        name,
      }),
    },
    [MANAGE_TASK_TOOL]: {
      class: 'card',
      dataOf: taskCardOf,
      Compact: TaskCard,
      tab: (data, name) => ({ kind: 'task', taskId: data.taskId, name }),
    },
    // Only the chat agent's document is a card: a subagent's comes in its launch's subagent block (document-coediting KD-7; chat-aui-model KD-5).
    [NOTEPAD_CREATE_TOOL]: {
      class: 'card',
      dataOf: documentCardOf,
      Compact: DocumentCompact,
      tab: documentTab,
    },
    [PRESENT_TOOL]: {
      class: 'answer',
      dataOf: ({ args, artifact }) => presentationSpec(args, artifact),
      Answer: PresentationView,
    },
    [PROCEDURE_TOOL]: { class: 'row', dataOf: procedureOf, Row: ProcedureRow },
    [CREATE_APP_TOOL]: APP_CARD,
    [EDIT_APP_TOOL]: APP_CARD,
    [TASK_CREATE_TOOL]: PLAN_CARD,
    [TASK_UPDATE_TOOL]: PLAN_CARD,
    [TASK_GET_TOOL]: PLAN_CARD,
    [TASK_LIST_TOOL]: PLAN_CARD,
    [START_AGENT_TOOL]: LAUNCH_ROW,
    [START_DEEP_AGENT_TOOL]: LAUNCH_ROW,
    [START_TRAINER_TOOL]: LAUNCH_ROW,
    [TASK_TOOL]: LAUNCH_ROW,
    // The receipt of a closed question (chat-forms C3 web): its form from the call's arguments.
    [ASK_USER_TOOL]: {
      class: 'row',
      dataOf: ({ args }) => FormSchema.safeParse(args).data ?? null,
      Row: QuestionReceipt,
    },
  },
} satisfies FeedWidgets;

/** The shell's slots (`ShellSlots`): one value for every shell, as the areas' components are. */
export const SHELL_SLOTS: ShellSlots = {
  feedWidgets: FEED_WIDGETS,
  feedParts: feedPartComponents(FEED_WIDGETS),
  feedTools: feedToolkit(FEED_WIDGETS),
  TrainerFooter,
  TrainingLine,
  TrainingBlock,
  SelfLearningField,
};
