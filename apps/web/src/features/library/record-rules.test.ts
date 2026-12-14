import type {
  AgentBodyContent,
  MissingRight,
  RecordSummary,
} from '@overture-os/contracts';
import { describe, expect, it } from 'vitest';
import { fixtureId, recordSummary } from '@/test/fixtures';
import { testTranslator } from '@/test/intl';
import {
  canUseInChat,
  changedAfterRun,
  changedFieldLabel,
  changedFields,
  recipientNote,
  recordNamed,
  shownInLibrary,
  type AgentDefinition,
} from './record-rules';

const t = testTranslator('library');
/** Changed fields as the form names them, from the English catalogue. */
const labelsOf = (before: AgentDefinition, after: AgentDefinition): string[] =>
  changedFields(before, after).map((field) => changedFieldLabel(t, field));

const MODEL = 'anthropic/claude-haiku-4-5';

const inChat = (fields: {
  kind?: RecordSummary['kind'];
  builtinKey?: string | null;
  mine?: boolean;
  offerInChat?: boolean;
  missingRights?: MissingRight[];
}) =>
  canUseInChat({
    kind: 'agent',
    builtinKey: null,
    mine: false,
    offerInChat: false,
    missingRights: [],
    ...fields,
  });

/** A record of the plugin «sre-tools» that Anna leads. */
const colleague = {
  kind: 'agent',
  name: 'Log review',
  canEdit: false,
  author: {
    id: '0b8f6d2e-1c3a-4e5f-8a7b-9c0d1e2f3a4b',
    name: 'Anna',
    disabled: false,
  },
  plugin: { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', name: 'sre-tools' },
} satisfies Pick<
  RecordSummary,
  'kind' | 'name' | 'canEdit' | 'author' | 'plugin'
>;

const agentContent: AgentBodyContent = {
  prompt: 'Collect the gateway errors',
  servers: ['sentry', 'jira'],
  model: MODEL,
  maxTurns: 40,
  agents: [],
  tools: [],
  skills: [],
};

const agent = (
  content: Partial<AgentBodyContent> = {},
  name = 'Log collection',
): AgentDefinition => ({
  name,
  description: 'Errors over a period',
  kind: 'agent',
  content: { ...agentContent, ...content },
});

/**
 * The library list of the name rows, in the order of the list: a colleague's deep agent «Report», the viewer's own
 * «report», an agent «Summary», and the main chat.
 */
const NAMED: ReadonlyMap<string, RecordSummary> = new Map(
  [
    recordSummary({
      id: fixtureId(61),
      kind: 'deep_agent',
      name: 'Report',
      mine: false,
    }),
    recordSummary({ id: fixtureId(62), kind: 'deep_agent', name: 'report' }),
    recordSummary({ id: fixtureId(63), name: 'Summary', mine: false }),
    recordSummary({
      id: fixtureId(64),
      name: 'Main chat',
      builtinKey: 'chat',
      author: null,
      mine: false,
    }),
  ].map((record) => [record.id, record]),
);
const namedId = (kind: RecordSummary['kind'], name: string) =>
  recordNamed(NAMED, kind, name)?.id ?? null;

// Catches: a rule shows an action where it is forbidden or hides it where it is allowed (AC-26.2, AC-28.1, AC-29.1).
describe('web rules (design-web.md)', () => {
  it.each<[string, () => unknown, unknown]>([
    // «Use in chat» — AC-26.2, RV-01
    [
      'in chat: the main chat record → no',
      () => inChat({ builtinKey: 'chat', mine: true, offerInChat: true }),
      false,
    ],
    ['in chat: own record → yes', () => inChat({ mine: true }), true],
    [
      "in chat: a colleague's skill not offered in chat → yes (plugins AC-06.1)",
      () => inChat({ kind: 'skill' }),
      true,
    ],
    [
      "in chat: colleague's record offered in chat → yes",
      () => inChat({ offerInChat: true }),
      true,
    ],
    [
      "in chat: colleague's record not offered in chat → no (AC-26.2)",
      () => inChat({}),
      false,
    ],
    [
      'in chat: the record itself needs a model the viewer lacks → no',
      () =>
        inChat({
          mine: true,
          missingRights: [{ subagent: null, servers: [], model: MODEL }],
        }),
      false,
    ],
    [
      'in chat: an own app → no: an app is opened, never used in chat',
      () => inChat({ kind: 'app', mine: true }),
      false,
    ],
    [
      'in chat: only missing servers or a subagent model → yes',
      () =>
        inChat({
          mine: true,
          missingRights: [
            { subagent: null, servers: ['sentry'], model: null },
            { subagent: 'Log collection', servers: [], model: MODEL },
          ],
        }),
      true,
    ],

    // The library, a plugin's own records and the panel's library list no app: apps live in "My apps"
    [
      'library lists: an app → left out',
      () => shownInLibrary({ kind: 'app' }),
      false,
    ],
    [
      'library lists: an agent → shown',
      () => shownInLibrary({ kind: 'agent' }),
      true,
    ],

    // «Changed after the run» — AC-28.1
    [
      'changed after run: newer version → yes',
      () => changedAfterRun({ version: 1 }, { version: 2 }),
      true,
    ],
    [
      'changed after run: same version → no',
      () => changedAfterRun({ version: 2 }, { version: 2 }),
      false,
    ],
    [
      'changed after run: record not in the list → no',
      () => changedAfterRun({ version: 1 }, null),
      false,
    ],
    [
      'changed after run: list not read → no',
      () => changedAfterRun({ version: 1 }, undefined),
      false,
    ],

    // «Note for the recipient» — plugins AC-25.2, MC-22
    [
      "recipient note: a plugin's record → the plugin and its lead",
      () => recipientNote(colleague),
      { plugin: 'sre-tools', lead: 'Anna' },
    ],
    [
      'recipient note: the viewer leads it (`canEdit`) → none',
      () => recipientNote({ ...colleague, canEdit: true }),
      null,
    ],
    [
      'recipient note: a company record → none',
      () => recipientNote({ ...colleague, author: null }),
      null,
    ],
    [
      'recipient note: record not in the live list → none',
      () => recipientNote(null),
      null,
    ],

    // Record by its call name — data-model KD-5: the card finds the record by name, never by an id; who wins a
    // name is the backend's rule (its row in `packages/contracts/src/agents/library.spec.ts`)
    [
      'record by name: the winner of the name among the records of the kind, whatever the case',
      () => namedId('deep_agent', 'REPORT'),
      fixtureId(62),
    ],
    [
      'record by name: an agent’s name asked as a deep agent → none (a temporary deep agent)',
      () => namedId('deep_agent', 'Summary'),
      null,
    ],
    [
      'record by name: the main chat is never named',
      () => namedId('agent', 'Main chat'),
      null,
    ],
    [
      'record by name: list not read → unknown',
      () => recordNamed(null, 'agent', 'Summary'),
      undefined,
    ],

    // Changed fields — MC-7, MC-10
    [
      'changed fields: equal definitions, or servers ticked in another order → none',
      () => [
        changedFields(agent(), agent()),
        changedFields(agent(), agent({ servers: ['jira', 'sentry'] })),
      ],
      [[], []],
    ],
    [
      'changed fields: agent name and instruction',
      () =>
        labelsOf(
          agent(),
          agent(
            { prompt: 'Collect the errors and tickets' },
            'Log and ticket collection',
          ),
        ),
      ['Name', 'Instructions'],
    ],
  ])('%s', (_, decide, expected) => {
    expect(decide()).toEqual(expected);
  });
});
