import type { PluginAction } from '@overture-os/contracts';

import type { RecordHeader } from '../start/record-library';
import type { OutsideToolInput } from '../tools/tool';
import {
  type ActionCheckFacts,
  checkAction,
  namedAction,
} from './action-check';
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
const PLUGIN: NonNullable<RecordHeader['pluginActions']> = {
  key: 'project_folder',
  pluginName: 'Project folder',
  actions: [READ, CHANGE],
};
const NOTE = { text: 'Buy paper' };

/** The tools of the plugin's actions; the app is gone for the user when one of them is launched. */
function actionTools() {
  let runs = 0;
  const run = () => {
    runs += 1;
    return Promise.resolve({ kind: 'value' as const, value: 'done' });
  };
  const notRun = () => Promise.reject(new Error('not run by these tests'));
  const tools = new PluginActionTools(
    { launch: notRun, runInTab: notRun },
    { resolve: () => Promise.resolve(null) },
    { change: run, read: run },
    { lastMessage: () => Promise.resolve(undefined) },
    { find: notRun },
    { read: notRun },
    (text) => text,
  ).toolsOf('app-1', PLUGIN);
  return { tools, runs: () => runs };
}

type Source = ActionCheckFacts['source'];

const model = (
  facts: Partial<Extract<Source, { kind: 'model' }>> = {},
): Source => ({
  kind: 'model',
  readOnlyRun: false,
  repeat: { kind: 'run' },
  planMode: false,
  ...facts,
});
const refused = (reason: string) => ({ kind: 'refuse', reason });

// Red if an action runs after its plugin is off or in a closed project, a schedule that may only read changes data, or
// the user's own press meets a rule written for the model.
it.each<
  [
    string,
    {
      readonly action?: PluginAction;
      readonly args?: unknown;
      readonly pluginOn?: boolean;
      readonly projectOpen?: boolean;
      readonly source?: Source;
    },
    object,
  ]
>([
  ['a changing action of an agent runs at once', {}, { kind: 'run' }],
  [
    'the third same call is refused',
    { source: model({ repeat: { kind: 'refuse', callIds: ['a', 'b'] } }) },
    refused('repeated_call'),
  ],
  [
    'a changing action waits for the approved steps',
    { source: model({ planMode: true }) },
    refused('plan_not_approved'),
  ],
  [
    'a reading action runs before the steps are approved',
    { action: READ, args: {}, source: model({ planMode: true }) },
    { kind: 'run' },
  ],
  [
    "a reading schedule's run refuses a changing action of an agent",
    { source: model({ readOnlyRun: true }) },
    refused('unattended'),
  ],
  [
    "a reading schedule's run refuses a changing action of a CLI",
    { source: { kind: 'cli', readOnlyRun: true } },
    refused('unattended'),
  ],
  [
    "a reading schedule's run runs a reading action",
    { action: READ, args: {}, source: { kind: 'cli', readOnlyRun: true } },
    { kind: 'run' },
  ],
  [
    'a changing action runs by a button',
    { source: { kind: 'button' } },
    { kind: 'run' },
  ],
  [
    'wrong arguments are refused',
    { args: { text: 5 } },
    refused('invalid_arguments'),
  ],
  [
    'an action in a closed project is refused',
    { projectOpen: false },
    refused('no_access'),
  ],
  [
    'an action of a plugin that is off is refused for it, whatever else is wrong',
    { pluginOn: false, projectOpen: false, source: { kind: 'button' } },
    refused('plugin_off'),
  ],
])(
  'the check of an action: %s',
  (
    _,
    {
      action = CHANGE,
      args = NOTE,
      pluginOn = true,
      projectOpen = true,
      source = model(),
    },
    expected,
  ) => {
    const named = namedAction(
      `plugin__project_folder__${action.name}`,
      pluginOn ? actionTools().tools : [],
      pluginOn ? [{ pluginActions: PLUGIN }] : [],
    );
    if (named === undefined) throw new Error('the name spells no action');
    expect(
      checkAction({ tool: named.tool, projectOpen, args, source }),
    ).toMatchObject(expected);
  },
);

// Red if an action runs by the list of plugins read earlier in the step.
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
