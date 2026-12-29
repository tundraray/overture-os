import {
  RecordDetailSchema,
  type RecordAudience,
  type RecordSummary,
} from '@overture-os/contracts';
import { describe, expect, it } from 'vitest';
import { testTranslator } from '../../test-support';
import {
  initialRecordForm,
  recordFormReducer,
  recordFormView,
  type RecordFormAction,
  type RecordFormInit,
  type RecordFormStatus,
} from './use-record-form';
import {
  fixtureId,
  agentContent,
  recordSummary,
} from '@overture-os/contracts/testing';
import { type LibraryErrorText } from './library-errors';
import {
  changedFieldLabel,
  type AgentDefinition,
  type AgentRecord,
} from './record-rules';

const t = testTranslator('library');
const RECORD_ID = fixtureId(11);
const DESCRIPTION = 'Looks for the causes of errors in the logs';

const agent = (name: string, description = DESCRIPTION): AgentDefinition => ({
  name,
  description,
  kind: 'agent',
  content: { ...agentContent(), skills: [] },
});

/** A saved agent record: the only kind the editor's form holds. */
function agentRecord(overrides: Partial<RecordSummary>): AgentRecord {
  const record = RecordDetailSchema.parse({
    ...recordSummary({ id: RECORD_ID, ...overrides }),
    connectedSkills: [],
    content: agentContent(),
  });
  if (record.kind !== 'agent') throw new Error('the fixture is not an agent');
  return record;
}

/** Version 3 — the edit starts from it; version 4 — saved elsewhere with another description. */
const startV3 = agentRecord({ version: 3 });
const theirsV4 = agentRecord({
  version: 4,
  description: 'Reviews logs and metrics',
});
const savedV4 = agentRecord({ version: 4, name: 'Log and metrics review' });

const START = agent('Log review');
const TYPED = agent('Log and metrics review');
const THEIRS = agent('Log review', 'Reviews logs and metrics');

const NAME_TAKEN: LibraryErrorText = {
  place: { at: 'field', field: 'name' },
  text: 'You already have an agent “Log and metrics review”',
  open: false,
};

const SHARED: RecordAudience = { everyone: true, roles: [], users: [] };

const edited: RecordFormInit = { saved: startV3 };
const input = (values: AgentDefinition): RecordFormAction => ({
  type: 'input',
  values,
});
const conflictWith = (saved: AgentRecord | null): RecordFormAction => ({
  type: 'conflict',
  saved,
});

type Row = {
  name: string;
  init: RecordFormInit;
  actions: RecordFormAction[];
  status: RecordFormStatus;
  values: AgentDefinition;
  version: number | null;
  /** MC-10: the saved version and the changed fields' labels; `null` — no conflict block. */
  conflict?: { saved: number | null; fields: string[] } | null;
  error?: LibraryErrorText | null;
  /** Who sees the record, as the header shows it. */
  audience?: RecordAudience;
};

// Transitions of the editor's form (design-web.md, «State Transitions and Invariants»; Invariants 1, 2; DC-3, DC-4).
const rows: Row[] = [
  {
    name: 'typing the saved value back is no change',
    init: edited,
    actions: [input(TYPED), input(START)],
    status: 'clean',
    values: START,
    version: 3,
  },
  {
    name: 'save carries the version the edit started from',
    init: edited,
    actions: [input(TYPED), { type: 'save' }],
    status: 'saving',
    values: TYPED,
    version: 3,
  },
  {
    name: 'typing a new value is a change, and a field error keeps the typed values (Invariant 1)',
    init: edited,
    actions: [
      input(TYPED),
      { type: 'save' },
      { type: 'failed', error: NAME_TAKEN },
    ],
    status: 'changed',
    values: TYPED,
    version: 3,
    error: NAME_TAKEN,
  },
  {
    name: 'a conflict keeps the typed values and names the fields version 4 changed against version 3 (Flow 1)',
    init: edited,
    actions: [input(TYPED), { type: 'save' }, conflictWith(theirsV4)],
    status: 'conflict',
    values: TYPED,
    version: 3,
    conflict: { saved: 4, fields: ['Description'] },
  },
  {
    name: 'a conflict whose saved record was not read has no fields',
    init: edited,
    actions: [input(TYPED), { type: 'save' }, conflictWith(null)],
    status: 'conflict',
    values: TYPED,
    version: 3,
    conflict: { saved: null, fields: [] },
  },
  {
    name: '«Save my changes» saves the typed values with the version accepted in the conflict (Invariant 2)',
    init: edited,
    actions: [
      input(TYPED),
      { type: 'save' },
      conflictWith(theirsV4),
      { type: 'saveMine' },
    ],
    status: 'saving',
    values: TYPED,
    version: 4,
    conflict: null,
  },
  {
    name: "«Save my changes» without the saved record sends the edit's own version again",
    init: edited,
    actions: [
      input(TYPED),
      { type: 'save' },
      conflictWith(null),
      { type: 'saveMine' },
    ],
    status: 'saving',
    values: TYPED,
    version: 3,
  },
  {
    name: '«Take the saved version» puts version 4 into the form (DC-3)',
    init: edited,
    actions: [
      input(TYPED),
      { type: 'save' },
      conflictWith(theirsV4),
      { type: 'takeSaved' },
    ],
    status: 'clean',
    values: THEIRS,
    version: 4,
    conflict: null,
  },
  {
    name: '«Undo» puts the typed values back over version 4 (DC-3)',
    init: edited,
    actions: [
      input(TYPED),
      { type: 'save' },
      conflictWith(theirsV4),
      { type: 'takeSaved' },
      { type: 'restore' },
    ],
    status: 'changed',
    values: TYPED,
    version: 4,
  },
  {
    name: 'a saved answer makes its version the saved one',
    init: edited,
    actions: [
      input(TYPED),
      { type: 'save' },
      { type: 'saved', record: savedV4 },
    ],
    status: 'saved',
    values: TYPED,
    version: 4,
  },
  {
    name: 'a save after a change of who sees the record still carries the version the edit started from',
    init: edited,
    actions: [
      input(TYPED),
      { type: 'shared', audience: SHARED },
      { type: 'save' },
    ],
    status: 'saving',
    values: TYPED,
    version: 3,
    audience: SHARED,
  },
  {
    name: 'typing after «Saved» is a change again',
    init: edited,
    actions: [
      input(TYPED),
      { type: 'save' },
      { type: 'saved', record: savedV4 },
      input(START),
    ],
    status: 'changed',
    values: START,
    version: 4,
  },
  {
    name: '«Discard changes» returns the saved values',
    init: edited,
    actions: [input(TYPED), { type: 'discard' }],
    status: 'clean',
    values: START,
    version: 3,
  },
  {
    name: '«Undo» after «Discard changes» brings the typed values back',
    init: edited,
    actions: [input(TYPED), { type: 'discard' }, { type: 'restore' }],
    status: 'changed',
    values: TYPED,
    version: 3,
  },
  {
    name: 'a record read again under an edit leaves the typed values and the version the edit started from',
    init: edited,
    actions: [input(TYPED), { type: 'reread', record: theirsV4 }],
    status: 'changed',
    values: TYPED,
    version: 3,
  },
  {
    name: 'a record read again without an edit fills the form with the version saved elsewhere',
    init: edited,
    actions: [{ type: 'reread', record: theirsV4 }],
    status: 'clean',
    values: THEIRS,
    version: 4,
  },
  {
    name: 'an answer older than the last save does not bring the previous version back',
    init: edited,
    actions: [
      input(TYPED),
      { type: 'save' },
      { type: 'saved', record: savedV4 },
      { type: 'reread', record: startV3 },
    ],
    status: 'saved',
    values: TYPED,
    version: 4,
  },
];

describe('recordFormReducer', () => {
  it.each(rows)(
    '$name',
    ({ init, actions, status, values, version, conflict, error, audience }) => {
      const state = actions.reduce(recordFormReducer, initialRecordForm(init));
      const view = recordFormView(state);

      expect(view.status).toBe(status);
      expect(state.values).toEqual(values);
      expect(view.version).toBe(version);
      if (conflict !== undefined) {
        const shown = view.conflict && {
          saved: view.conflict.saved?.version ?? null,
          fields: view.conflict.fields.map((field) =>
            changedFieldLabel(t, field),
          ),
        };
        expect(shown).toEqual(conflict);
      }
      if (error !== undefined) expect(state.error).toEqual(error);
      if (audience !== undefined)
        expect(state.saved?.audience).toEqual(audience);
    },
  );
});
