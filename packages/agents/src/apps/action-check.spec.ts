import type { PluginAction } from '@overture-os/contracts';

import type { RecordHeader } from '../start/record-library';
import type { OutsideToolInput } from '../tools/tool';
import {
  type ActionCheckFacts,
  type ActionVerdict,
  checkAction,
  type ComputerFacts,
  namedAction,
  NO_COMPUTER,
} from './action-check';
import type { LocalAvailability } from './local-actions';
import { PluginActionTools } from './plugin-action-tools';

const READ: PluginAction = {
  name: 'list_notes',
  title: 'List notes',
  description: 'Reads the notes.',
  inputs: [],
  changes: false,
  executor: 'server',
};
const CHANGE: PluginAction = {
  name: 'add_note',
  title: 'Add note',
  description: 'Adds a note.',
  inputs: [{ name: 'text', description: 'The text', type: 'string' }],
  changes: true,
  executor: 'server',
};
/** An action the conversation allows by one command only. */
const COMMAND: PluginAction = {
  ...CHANGE,
  name: 'run_command',
  inputs: [{ name: 'command', description: 'The command', type: 'string' }],
  grantBy: 'command',
};
const LOCAL: PluginAction = {
  ...READ,
  name: 'open_folder',
  executor: 'local',
  timeoutSeconds: 30,
};
const PLUGIN: NonNullable<RecordHeader['pluginActions']> = {
  key: 'project_folder',
  pluginName: 'Project folder',
  actions: [READ, CHANGE, COMMAND, LOCAL],
};
const PAIR = { server: 'plugin:project_folder', tool: 'add_note' };
const NOTE = { text: 'Buy paper' };

/** The tools of the plugin's actions; the app is gone for the user when one of them is launched. */
function actionTools() {
  let runs = 0;
  const run = () => {
    runs += 1;
    return Promise.resolve({ kind: 'value' as const, value: 'done' });
  };
  const tools = new PluginActionTools(
    {
      launch: () => Promise.reject(new Error('not run by these tests')),
      read: () => Promise.reject(new Error('not run by these tests')),
    },
    { resolve: () => Promise.resolve(null) },
    { change: run, read: run },
    { lastMessage: () => Promise.resolve(undefined) },
    { find: () => Promise.reject(new Error('not read by these tests')) },
    { read: () => Promise.reject(new Error('not read by these tests')) },
    (text) => text,
  ).toolsOf('app-1', PLUGIN);
  return { tools, runs: () => runs };
}

interface Call {
  readonly action: PluginAction;
  readonly args?: unknown;
  readonly pluginOn?: boolean;
  readonly projectOpen?: boolean;
  readonly computer?: ComputerFacts;
  readonly planMode?: boolean;
  readonly repeat?: Extract<
    ActionCheckFacts['source'],
    { kind: 'model' }
  >['repeat'];
  readonly source?: ActionCheckFacts['source'];
  readonly consent?:
    'approved' | Partial<Exclude<ActionCheckFacts['consent'], 'approved'>>;
}

function verdictOf({
  action,
  args = {},
  pluginOn = true,
  projectOpen = true,
  computer = NO_COMPUTER,
  planMode = false,
  repeat = { kind: 'run' },
  source = { kind: 'model', repeat, planMode },
  consent = {},
}: Call): ActionVerdict {
  const named = namedAction(
    `plugin__project_folder__${action.name}`,
    pluginOn ? actionTools().tools : [],
    pluginOn ? [{ pluginActions: PLUGIN }] : [],
  );
  if (named === undefined) throw new Error('the name spells no action');
  return checkAction({
    tool: named.tool,
    projectOpen,
    computer,
    args,
    source,
    consent:
      consent === 'approved'
        ? consent
        : {
            pair: named.pair,
            scheduleId: null,
            scheduleAccess: 'read',
            conversationPairs: [],
            ...consent,
          },
  });
}

const refused = (reason: string) => ({ kind: 'refuse', reason });

/** The user's computer as it answers about the local action. */
const onComputer = (
  answer: LocalAvailability,
  projectId: string | null = 'project-1',
): ComputerFacts => ({
  address: { kind: 'computer', installationId: 'computer-1' },
  projectId,
  answers: new Map([[LOCAL.name, answer]]),
});

// Red if a changing action starts without a decision, or an action runs after its plugin is off.
describe('the check of an action the agent calls', () => {
  it.each<[string, Call, object]>([
    ['a reading action runs', { action: READ }, { kind: 'run' }],
    [
      'a changing action asks the user',
      { action: CHANGE, args: NOTE },
      { kind: 'ask' },
    ],
    [
      'a changing action the user approved runs',
      { action: CHANGE, args: NOTE, consent: 'approved' },
      { kind: 'run' },
    ],
    [
      'a changing action the conversation allows runs by its permission',
      { action: CHANGE, args: NOTE, consent: { conversationPairs: [PAIR] } },
      { kind: 'run', grant: { kind: 'conversation' } },
    ],
    [
      'a permission of another action allows nothing',
      {
        action: CHANGE,
        args: NOTE,
        consent: { conversationPairs: [{ ...PAIR, tool: 'delete_note' }] },
      },
      { kind: 'ask' },
    ],
    [
      "a full schedule's run sends a changing action",
      {
        action: CHANGE,
        args: NOTE,
        consent: { scheduleId: 'schedule-1', scheduleAccess: 'full' },
      },
      { kind: 'run', grant: { kind: 'schedule', scheduleId: 'schedule-1' } },
    ],
    [
      "a reading schedule's run refuses a changing action",
      { action: CHANGE, args: NOTE, consent: { scheduleId: 'schedule-1' } },
      refused('unattended'),
    ],
    [
      'the third same call is refused',
      { action: READ, repeat: { kind: 'refuse', callIds: ['a', 'b'] } },
      refused('repeated_call'),
    ],
    [
      'a changing action waits for the approved steps',
      { action: CHANGE, args: NOTE, planMode: true },
      refused('plan_not_approved'),
    ],
    [
      'a reading action runs before the steps are approved',
      { action: READ, planMode: true },
      { kind: 'run' },
    ],
    [
      'wrong arguments are refused before the card',
      { action: CHANGE, args: { text: 5 } },
      refused('invalid_arguments'),
    ],
    [
      'an action in a closed project is refused',
      { action: LOCAL, projectOpen: false },
      refused('no_access'),
    ],
    [
      'a local action needs the desktop app',
      { action: LOCAL },
      refused('desktop_required'),
    ],
    [
      'a local action in a conversation that moved to another computer is refused for it',
      {
        action: LOCAL,
        computer: {
          ...NO_COMPUTER,
          address: { kind: 'none', reason: 'other_desktop' },
        },
      },
      refused('other_desktop'),
    ],
    [
      'no connection is named before a project without a folder',
      {
        action: LOCAL,
        computer: onComputer(
          { available: false, reason: 'desktop_offline' },
          null,
        ),
      },
      refused('desktop_offline'),
    ],
    [
      'an old desktop app is named before a project without a folder',
      {
        action: LOCAL,
        computer: onComputer(
          { available: false, reason: 'desktop_outdated' },
          null,
        ),
      },
      refused('desktop_outdated'),
    ],
    [
      'a conversation outside projects is named before a missing program',
      {
        action: LOCAL,
        computer: onComputer(
          { available: false, reason: 'program_missing', detail: 'git' },
          null,
        ),
      },
      refused('folder_not_chosen'),
    ],
    [
      'a missing program is named',
      {
        action: LOCAL,
        computer: onComputer({
          available: false,
          reason: 'program_missing',
          detail: 'git',
        }),
      },
      { ...refused('program_missing'), refusalDetail: { program: 'git' } },
    ],
    [
      'a local action its computer can run runs',
      { action: LOCAL, computer: onComputer({ available: true }) },
      { kind: 'run' },
    ],
    [
      'an action of a plugin that is off is refused for it, whatever else is wrong',
      { action: LOCAL, pluginOn: false, projectOpen: false },
      refused('plugin_off'),
    ],
    [
      'an approved action whose plugin was turned off under the card is refused',
      { action: CHANGE, args: NOTE, pluginOn: false, consent: 'approved' },
      refused('plugin_off'),
    ],
  ])('%s', (_, call, expected) => {
    expect(verdictOf(call)).toMatchObject(expected);
  });

  // Red if a press runs without the user's decision, or meets a rule written for the model.
  it.each<[string, Omit<Call, 'source'>, object]>([
    ['a reading action runs', { action: READ }, { kind: 'run' }],
    [
      'a changing action asks the user in the run of a full schedule',
      {
        action: CHANGE,
        args: NOTE,
        consent: { scheduleId: 'schedule-1', scheduleAccess: 'full' },
      },
      { kind: 'ask' },
    ],
    [
      'a changing action asks the user in the run of a reading schedule',
      { action: CHANGE, args: NOTE, consent: { scheduleId: 'schedule-1' } },
      { kind: 'ask' },
    ],
    [
      "a changing action goes by the conversation's permission in a schedule's run too",
      {
        action: CHANGE,
        args: NOTE,
        consent: { scheduleId: 'schedule-1', conversationPairs: [PAIR] },
      },
      { kind: 'run', grant: { kind: 'conversation' } },
    ],
    [
      'an action of a plugin that is off is refused',
      { action: CHANGE, args: NOTE, pluginOn: false, consent: 'approved' },
      refused('plugin_off'),
    ],
    [
      'wrong arguments are refused before the card',
      { action: CHANGE, args: { text: 5 } },
      refused('invalid_arguments'),
    ],
  ])('pressed with a button: %s', (_, call, expected) => {
    expect(verdictOf({ ...call, source: { kind: 'button' } })).toMatchObject(
      expected,
    );
  });

  // Red if a changing action a CLI calls runs without a decision, or meets a rule written for the model.
  it.each<[string, Omit<Call, 'source'>, object]>([
    [
      'a changing action asks the user',
      { action: CHANGE, args: NOTE },
      { kind: 'ask' },
    ],
    [
      'a changing action the conversation allows runs by its permission',
      { action: CHANGE, args: NOTE, consent: { conversationPairs: [PAIR] } },
      { kind: 'run', grant: { kind: 'conversation' } },
    ],
    [
      "a reading schedule's run refuses a changing action",
      { action: CHANGE, args: NOTE, consent: { scheduleId: 'schedule-1' } },
      refused('unattended'),
    ],
    [
      'an approved action whose plugin was turned off under the card is refused',
      { action: CHANGE, args: NOTE, pluginOn: false, consent: 'approved' },
      refused('plugin_off'),
    ],
    [
      'a local action outside projects runs by the answer about its own folder',
      {
        action: LOCAL,
        computer: { ...onComputer({ available: true }), projectId: undefined },
      },
      { kind: 'run' },
    ],
  ])('called by a CLI: %s', (_, call, expected) => {
    expect(verdictOf({ ...call, source: { kind: 'cli' } })).toMatchObject(
      expected,
    );
  });

  // Red if a command the user has not allowed runs without a card.
  it.each<[string, string, PluginAction, 'run' | 'ask']>([
    ['the allowed command runs', 'pnpm test', COMMAND, 'run'],
    ['one more space asks again', 'pnpm  test', COMMAND, 'ask'],
    ['another command asks', 'pnpm build', COMMAND, 'ask'],
    ['another action asks', 'pnpm test', CHANGE, 'ask'],
  ])('a permission for one command: %s', (_, command, action, expected) => {
    const verdict = verdictOf({
      action,
      args: action === COMMAND ? { command } : { text: command },
      consent: {
        conversationPairs: [
          { ...PAIR, tool: 'run_command', command: 'pnpm test' },
        ],
      },
    });
    expect(verdict.kind).toBe(expected);
  });

  it('an action whose plugin was turned off right before the launch runs nothing and is refused', async () => {
    const { tools, runs } = actionTools();
    const tool = tools.find(({ action }) => action.declared === CHANGE)?.tool;
    if (tool?.mode !== 'outside') throw new Error('the action has no tool');

    const result = await tool.execute({
      args: NOTE as unknown,
      caller: { ownerId: 'user-1', rootId: 'root-1' },
      callId: 'call-1',
      signal: new AbortController().signal,
    } as OutsideToolInput<unknown>);

    expect(result).toMatchObject({ kind: 'refused', reason: 'plugin_off' });
    expect(runs()).toBe(0);
  });
});
