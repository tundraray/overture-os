'use client';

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
  type PanelTab,
} from '@overture-os/client';
import {
  AGENTS_ACTION_PLAN_CONFIRMATION,
  AGENTS_BRIEF_CONFIRMATION,
  AGENTS_CLI_PERMISSION_CONFIRMATION,
  AGENTS_CLI_PLAN_CONFIRMATION,
  AGENTS_CONNECT_CONFIRMATION,
  AGENTS_ELICITATION_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  AGENTS_TOOL_CONFIRMATION,
  ASK_USER_TOOL,
  CliToolSchema,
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
  type CliTool,
} from '@overture-os/contracts';

import type { ShellSections, ShellSlots } from '../../lib/shell/shell-slots';
import { AppCard } from '../apps/app-card';
import { ConnectCard } from '../chat/cards/connect-card';
import { ActionCard } from '../chat/cards/decision/action-card';
import { BriefCard } from '../chat/cards/decision/brief-card';
import { RecordCard } from '../chat/cards/decision/record-card';
import { StepsCard } from '../chat/cards/decision/steps-card';
import {
  AnswerRefusedLine,
  EventLine,
  NewsLine,
  QueuedLine,
} from '../chat/cards/event-line';
import { InstructionsCard } from '../chat/cards/instructions-card';
import { DocumentCompact } from '../chat/cards/notepad-document';
import { PlanCard } from '../chat/cards/plan-card';
import { ElicitationCard, QuestionCard } from '../chat/cards/question-card';
import { QuestionReceipt } from '../chat/cards/question-receipt';
import { cliCallOf } from '../chat/cli/cli-call';
import { CliPermissionCard, CliPlanCard } from '../chat/cli/cli-cards';
import { CliOfflineLine } from '../chat/cli/cli-lines';
import { CliRow } from '../chat/cli/cli-row';
import {
  feedPartComponents,
  feedToolkit,
  type FeedWidgets,
} from '../chat/feed/feed-widgets';
import { presentationSpec } from '../chat/presentation/presentation-spec';
import { PresentationView } from '../chat/presentation/presentation-view';
import { ProcedureRow } from '../chat/thread/tool-fallback.aui';
import { ScheduleCard } from '../schedules/schedule-card';
import { TaskCard } from '../tracker/task-card';
import { OfferCard } from '../training/offer-card';
import { TrainerPlanCard } from '../training/plan-card';
import { SelfLearningField } from '../training/self-learning-field';
import { TestRunCompact } from '../training/test-run-card';
import { TrainerFooter } from '../training/trainer-footer';
import { TrainingBlock } from '../training/training-block';
import { TrainingCompact, TrainingRoundLine } from '../training/training-card';
import { TrainingLine } from '../training/training-line';

import { DOCUMENT_PARTS } from './shell-document';

/** A document card's tab; none for a document without a number yet and for an inherited one, which stays with the source conversation. */
const documentTab = (
  data: DocumentPartData | NewDocumentData,
  name: string,
): PanelTab | null =>
  data.documentId === null || data.inherited
    ? null
    : { kind: 'document', documentId: data.documentId, name };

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

/** One row for every call a CLI reports: the kind of the call picks its words and details. */
const CLI_ROW = {
  class: 'row',
  dataOf: cliCallOf,
  Row: CliRow,
} satisfies FeedWidgets['tools'][CliTool];

/**
 * The registry of feed widget kinds (feed-widgets design-web.md, KD-1; code-system feed-widget.md): each part and
 * decision kind to the views of the area that owns it. Its shape is chat's `FeedWidgets`.
 */
const FEED_WIDGETS = {
  [FEED_PART.event]: { class: 'row', Row: EventLine },
  [FEED_PART.answerRefused]: { class: 'row', Row: AnswerRefusedLine },
  [FEED_PART.news]: { class: 'row', Row: NewsLine },
  [FEED_PART.queued]: { class: 'row', Row: QueuedLine },
  [FEED_PART.cliOffline]: { class: 'row', Row: CliOfflineLine },
  [FEED_PART.document]: {
    class: 'card',
    Compact: DocumentCompact,
    tab: documentTab,
  },
  [FEED_PART.trainingRound]: { class: 'row', Row: TrainingRoundLine },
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
  [AGENTS_TOOL_CONFIRMATION]: { waiting: ActionCard },
  [AGENTS_BRIEF_CONFIRMATION]: { waiting: BriefCard },
  [AGENTS_CLI_PERMISSION_CONFIRMATION]: { waiting: CliPermissionCard },
  [AGENTS_CLI_PLAN_CONFIRMATION]: { waiting: CliPlanCard },
  [LIBRARY_RECORD_CONFIRMATION]: { waiting: RecordCard },
  [AGENTS_QUESTION_CONFIRMATION]: { waiting: QuestionCard },
  // A server's request in the middle of its tool's call: the question card's body (chat-forms KD-4).
  [AGENTS_ELICITATION_CONFIRMATION]: { waiting: ElicitationCard },
  [IDENTITY_INSTRUCTIONS_CONFIRMATION]: { waiting: InstructionsCard },
  [AGENTS_ACTION_PLAN_CONFIRMATION]: { waiting: StepsCard },
  // A server the agent needs connected (personal-token KD-3, CC-01).
  [AGENTS_CONNECT_CONFIRMATION]: { waiting: ConnectCard },
  // The test-run trainer's cards (create-and-test KD-3): its plan, and a library agent that already fits the task.
  [TRAINER_PLAN_CONFIRMATION]: { waiting: TrainerPlanCard },
  [TRAINER_OFFER_CONFIRMATION]: { waiting: OfferCard },
  // The tools whose calls have their own view, by the exact name the call carries.
  tools: {
    [CliToolSchema.enum.cli_command]: CLI_ROW,
    [CliToolSchema.enum.cli_read]: CLI_ROW,
    [CliToolSchema.enum.cli_search]: CLI_ROW,
    [CliToolSchema.enum.cli_web]: CLI_ROW,
    [CliToolSchema.enum.cli_edit]: CLI_ROW,
    [CliToolSchema.enum.cli_tasks]: CLI_ROW,
    [CliToolSchema.enum.cli_mcp]: CLI_ROW,
    [CliToolSchema.enum.cli_plan]: CLI_ROW,
    [CliToolSchema.enum.cli_question]: CLI_ROW,
    [CliToolSchema.enum.cli_agent]: CLI_ROW,
    [CliToolSchema.enum.cli_notice]: CLI_ROW,
    [CliToolSchema.enum.cli_other]: CLI_ROW,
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

/** The shell's slots with what the app gives. */
export const createShellSlots = (sections: ShellSections): ShellSlots => ({
  ...sections,
  TrainerFooter,
  TrainingLine,
  TrainingBlock,
  SelfLearningField,
  document: DOCUMENT_PARTS,
  feedWidgets: FEED_WIDGETS,
  feedParts: feedPartComponents(FEED_WIDGETS),
  feedTools: feedToolkit(FEED_WIDGETS),
});
