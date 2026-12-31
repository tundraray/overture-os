import type {
  AppBodyContent,
  AppFunction,
  RecordBody,
} from '@overture-os/contracts';

import { appEditTarget, mergeAppEdit } from './app-build-rules';

// edit_app takes only the user's own app: a hidden app and a record of another kind read alike as
// record_unavailable, a colleague's shared app is refused read_only.
// Catches: an agent edited as an app, a hidden app's existence revealed, a colleague's functions run by a trial.

const ANYA = 'user-anya';
const BORIS = 'user-boris';

const CONTENT: AppBodyContent = {
  program: 'root = App("Errors", [])',
  functions: [],
  actions: [],
};

/** A record open to every colleague. */
function record(ownerId: string, body: RecordBody) {
  return {
    id: 'app-1',
    ownerId,
    plugin: null,
    holders: { everyone: true, roles: [], users: [] },
    body,
  };
}

const APP: RecordBody = { kind: 'app', content: CONTENT };

const AGENT = {
  kind: 'agent',
  content: { prompt: 'Sort the incidents' },
} as RecordBody;

describe('edit_app changes only an app its user sees', () => {
  it.each<[string, ReturnType<typeof record> | undefined, string]>([
    ['an app the user does not see', undefined, 'record_unavailable'],
    ['a record of another kind', record(ANYA, AGENT), 'record_unavailable'],
    ["a colleague's shared app", record(BORIS, APP), 'read_only'],
    ['his own app', record(ANYA, APP), 'allowed'],
  ])('%s', (_, candidate, expected) => {
    const target = appEditTarget(candidate, ANYA);

    expect(
      target.kind === 'refused' ? target.refusal.reason : target.kind,
    ).toBe(expected);
  });
});

const fn = (name: string, code: string): AppFunction => ({
  name,
  description: 'Counts errors',
  code,
});

const CURRENT: AppBodyContent = {
  program: [
    'root = App("Tasks", [title, list])',
    'title = Text("All tasks")',
    'rows = Query("store_list", {collection: "tasks"})',
    'list = RecordList("tasks", rows, ["title"])',
  ].join('\n'),
  functions: [fn('countErrors', 'return 1'), fn('listOwners', 'return []')],
  actions: [],
};

describe('mergeAppEdit: an edit keeps every block it does not name', () => {
  it.each([
    {
      case: 'a changed statement replaces the old one, the rest stay',
      edit: { patch: 'title = Text("Open tasks")' },
      program: [
        'root = App("Tasks", [title, list])',
        'title = Text("Open tasks")',
        'rows = Query("store_list", {collection: "tasks"})',
        'list = RecordList("tasks", rows, ["title"])',
      ].join('\n'),
    },
    {
      case: '`name = null` removes the statement',
      edit: { patch: 'root = App("Tasks", [list])\ntitle = null' },
      program: [
        'root = App("Tasks", [list])',
        'rows = Query("store_list", {collection: "tasks"})',
        'list = RecordList("tasks", rows, ["title"])',
      ].join('\n'),
    },
    {
      case: 'a statement the root no longer reaches is dropped',
      edit: { patch: 'root = App("Tasks", [title])' },
      program: [
        'root = App("Tasks", [title])',
        'title = Text("All tasks")',
      ].join('\n'),
    },
  ])('$case', ({ edit, program }) => {
    const merged = mergeAppEdit({
      current: CURRENT,
      edit: { functions: [], removeFunctions: [], ...edit },
    });

    expect(merged.program).toBe(program);
    expect(merged.functions).toEqual(CURRENT.functions);
  });

  it('replaces a function by name, adds a new one and removes the named ones', () => {
    const merged = mergeAppEdit({
      current: CURRENT,
      edit: {
        patch: '',
        functions: [
          fn('countErrors', 'return 2'),
          fn('topServices', 'return []'),
        ],
        removeFunctions: ['listOwners'],
      },
    });

    expect(merged.program).toBe(CURRENT.program);

    expect(merged.functions).toEqual([
      fn('countErrors', 'return 2'),
      fn('topServices', 'return []'),
    ]);
  });
});
