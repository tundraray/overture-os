import { describe, expect, it } from 'vitest';

import {
  RecordDetailSchema,
  type RecordDetail,
  type RecordSummary,
} from '@overture-os/contracts';
import {
  agentContent,
  fixtureId,
  recordSummary,
} from '@overture-os/contracts/testing';

import { act, renderHook, testTranslator } from '../../test-support';

import { type LibraryErrorText } from './library-errors';
import { changedFieldLabel, type AgentDefinition } from './record-rules';
import {
  useRecordForm,
  type RecordFormAction,
  type RecordFormInit,
  type RecordFormStatus,
} from './use-record-form';

/** A saved agent record. */
type AgentRecord = Extract<RecordDetail, { kind: 'agent' }>;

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

const TYPED = agent('Log and metrics review');
const THEIRS = agent('Log review', 'Reviews logs and metrics');

const NAME_TAKEN: LibraryErrorText = {
  place: { at: 'field', field: 'name' },
  text: 'You already have an agent “Log and metrics review”',
};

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
  /** the saved version and the changed fields' labels; `null` — no conflict block. */
  conflict?: { saved: number | null; fields: string[] } | null;
  error?: LibraryErrorText | null;
};

// Transitions of the editor's form («State Transitions and Invariants»; Invariants 1, 2).
const rows: Row[] = [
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
    name: '«Take the saved version» puts version 4 into the form',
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
    name: '«Undo» puts the typed values back over version 4',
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
    name: '«Undo» after «Discard changes» brings the typed values back',
    init: edited,
    actions: [input(TYPED), { type: 'discard' }, { type: 'restore' }],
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

describe('useRecordForm', () => {
  it.each(rows)(
    '$name',
    ({ init, actions, status, values, version, conflict, error }) => {
      const { result } = renderHook(() => useRecordForm(init));

      act(() => {
        for (const action of actions) result.current.dispatch(action);
      });

      const { state, view } = result.current;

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
    },
  );
});
