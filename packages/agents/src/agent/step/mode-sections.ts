import {
  ASK_USER_TOOL,
  CONNECT_SERVER_TOOL,
  PROPOSE_STEPS_TOOL,
  RUN_CODE_TOOL,
  type ScheduleAccess,
  START_TRAINER_TOOL,
} from '@overture-os/contracts';

import { actionAvailability } from '../../apps/action-check';
import type { StateSection } from '../../session/history-entries';
import type { Attendance } from '../../tools/tool';
import { isLocalAction } from '../../tools/tool-registry';
import type { MessageMarks } from './offered-tools';
import type { StepTools } from './turn-tools';

/** The first line of each mode: it names the mode, so the line that ends it says which one is over. */
export const MODE_HEADINGS = {
  plan: 'Plan mode is on: the user wants to agree on the steps before anything is changed.',
  schedule:
    'This run was started by a schedule: the user is not here to answer.',
  trainer:
    'The user chose to create and test a new agent with the trainer for their latest message.',
} as const;

const PLAN_TEXT = [
  MODE_HEADINGS.plan,
  `Only calls that read run now, ${RUN_CODE_TOOL} with class \`read\` among them; any other call is refused until the user approves the steps.`,
  `If the request needs changes, read what you need, then propose the order of steps with ${PROPOSE_STEPS_TOOL}; once the user approves it, act. If no change is needed, answer in text.`,
].join('\n');

const ACCESS_TEXT: Record<ScheduleAccess, string> = {
  read: `The schedule may only read: a call that changes something on a server or in the library is refused, and ${RUN_CODE_TOOL} runs only with class \`read\`. Finish without such calls and describe in your answer the change you would have made.`,
  full: 'The schedule has full access: calls that change something on a server or in the library run without a confirmation.',
};

function scheduleText(access: ScheduleAccess): string {
  return [
    MODE_HEADINGS.schedule,
    ACCESS_TEXT[access],
    `What only the user can answer or do is refused or stays without an answer: ${ASK_USER_TOOL}, ${CONNECT_SERVER_TOOL}, changes to their schedules, tasks and personal instructions. Do not call these; say in your answer what needs the user.`,
  ].join('\n');
}

// The line on plan mode stands here always: were it here only in plan mode, an approval would change this section too.
const TRAINER_TEXT = [
  MODE_HEADINGS.trainer,
  `Start the trainer with ${START_TRAINER_TOOL} instead of doing the task yourself.`,
  `When plan mode is on too, ${START_TRAINER_TOOL} is refused until the steps are approved: propose them with ${PROPOSE_STEPS_TOOL} first, then start the trainer.`,
].join('\n');

/** The modes of the turn, a section each, in the platform's own words; an ordinary turn has none. */
export function modeSections({
  planMode,
  awaitsTrainer,
  attendance,
}: Pick<MessageMarks, 'planMode' | 'awaitsTrainer'> & {
  readonly attendance: Attendance;
}): StateSection[] {
  return [
    ...(planMode ? [{ key: 'mode:plan', text: PLAN_TEXT }] : []),
    ...(attendance.kind === 'schedule'
      ? [{ key: 'mode:schedule', text: scheduleText(attendance.access) }]
      : []),
    ...(awaitsTrainer ? [{ key: 'mode:trainer', text: TRAINER_TEXT }] : []),
  ];
}

/**
 * Tells the agent of the plugins' actions it lacks only because the user writes from another client than the desktop
 * app; nothing in any other case.
 */
export function desktopSection({
  tools,
  projectOpen,
  computer,
}: Pick<StepTools, 'tools' | 'projectOpen' | 'computer'>): StateSection[] {
  const plugins = new Set(
    tools.filter(isLocalAction).flatMap(({ action }) => {
      const now = actionAvailability(action.declared, {
        projectOpen,
        computer,
      });
      return !now.available && now.reason === 'desktop_required'
        ? [JSON.stringify(action.called.plugin.name)]
        : [];
    }),
  );
  return plugins.size === 0
    ? []
    : [
        {
          key: 'desktop',
          text: `Actions of the plugin ${[...plugins].join(', ')} with the files and programs of the user's computer are available when the user writes from the desktop app; the last message came from elsewhere, so you have none of them now.`,
        },
      ];
}
