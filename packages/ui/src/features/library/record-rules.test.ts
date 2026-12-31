import { describe, expect, it } from 'vitest';

import { canUseInChat } from '@overture-os/client';
import type {
  AgentBodyContent,
  MissingRight,
  RecordSummary,
} from '@overture-os/contracts';
import { fixtureId, recordSummary } from '@overture-os/contracts/testing';

import { changedFields } from '../../lib/record-changes';
import { testTranslator } from '../../test-support';

import {
  changedAfterRun,
  changedFieldLabel,
  recordNamed,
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

// Catches: a rule shows an action where it is forbidden or hides it where it is allowed.
describe('web rules', () => {
  it.each<[string, () => unknown, unknown]>([
    [
      'in chat: a record only the platform starts → no',
      () => inChat({ builtinKey: 'assistant', mine: true, offerInChat: true }),
      false,
    ],
    [
      "in chat: colleague's record offered in chat → yes",
      () => inChat({ offerInChat: true }),
      true,
    ],
    [
      "in chat: colleague's record not offered in chat → no",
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
      'record by name: the winner of the name among the records of the kind, whatever the case',
      () => namedId('deep_agent', 'REPORT'),
      fixtureId(62),
    ],
    [
      'record by name: the main chat is never named',
      () => namedId('agent', 'Main chat'),
      null,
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
