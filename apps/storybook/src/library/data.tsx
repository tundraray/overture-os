import { http, HttpResponse, type RequestHandler } from 'msw';
import { type ReactNode } from 'react';
import { screen } from 'storybook/test';

import type {
  PluginActions,
  RecordDetail,
  RecordSummary,
  Script,
  SkillContent,
} from '@overture-os/contracts';
import {
  agentContent,
  deepAgentContent,
  fixtureId,
  recordSummary,
} from '@overture-os/contracts/testing';

import { recordDetail } from '@/test/fixtures';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { LibraryRead, SignedIn, WebShell } from '../environments';
import { uses } from '../handlers';
import { choicesHandler } from '../testing/library-choices';
import { BORIS } from '../testing/people';
import { SLOW } from '../testing/play';

const PLUGIN = { id: fixtureId(20), name: 'sre-tools', key: null };

export const SCRIPTS: Script[] = [
  {
    name: 'count_errors_by_service',
    description: 'Counts the payment errors of each service over a period',
    inputFields: [
      { name: 'period', description: 'Such as "24h"', type: 'string' },
      { name: 'services', description: 'Names of services', type: 'json' },
    ],
    outputFields: [
      { name: 'counts', description: 'Errors by service', type: 'json' },
    ],
    code: 'const rows = await tools.logs.search({ query: "status:5xx", period: input.period });\nreturn { counts: countBy(rows, "service") };',
    class: 'read',
    owner: 'Analyst',
  },
  {
    name: 'open_ticket_over_error_budget',
    description: 'Opens a ticket for each service that spent its error budget',
    inputFields: [],
    outputFields: null,
    code: 'await tools.jira.createIssue({ project: "OPS", summary: "Error budget spent" });',
    class: 'write',
    owner: null,
  },
];

export const SKILL_CONTENT: SkillContent = {
  text: '1. Find the first alert of the incident.\n2. Read the logs of the service around that minute.\n3. Compare with the last release.\n4. Write down the cause, what users saw and the fix.\n5. Name the alert that should have fired earlier.\n6. Ask the team before closing the incident.\n7. Link the ticket.\n8. Add the review to the weekly report.',
  parts: [
    {
      name: 'Report template',
      description: 'When you write the report',
      text: 'What happened, why, what we do.',
    },
  ],
  scripts: SCRIPTS.slice(0, 1).map(({ owner: _owner, ...script }) => script),
};

export const AGENT = recordSummary({
  id: fixtureId(10),
  name: 'Log review',
  canShare: true,
});

export const SKILL = recordSummary({
  id: fixtureId(11),
  kind: 'skill',
  name: 'Incident review',
  description: 'When you work through an incident by its logs and alerts',
  offerInChat: true,
  canShare: true,
});

export const DEEP_AGENT = recordSummary({
  id: fixtureId(12),
  kind: 'deep_agent',
  name: 'Payment research',
  description: 'Answers questions about the payment documentation',
  canShare: true,
});

export const SHARED_AGENT = recordSummary({
  id: fixtureId(13),
  name: 'Shift digest',
  description:
    'Gathers the alerts of the night into a digest for the new shift',
  mine: false,
  author: BORIS,
  offerInChat: true,
  canEdit: false,
  canDelete: false,
  missingRights: [{ subagent: null, servers: ['jira'], model: null }],
});

export const NO_MODEL_AGENT = recordSummary({
  id: fixtureId(14),
  name: 'Contract reader with a very long name that does not fit in one line of a card',
  description:
    'Reads a supplier contract, lists the obligations of both sides, the dates when they fall due, the penalties and the clauses that differ from the template the legal team keeps, and writes a short summary for the manager who signs it.',
  mine: false,
  author: BORIS,
  canEdit: false,
  canDelete: false,
  missingRights: [
    {
      subagent: null,
      servers: ['drive', 'jira', 'gmail', 'sentry'],
      model: 'anthropic/claude-opus-4-5',
    },
  ],
});

export const PLUGIN_AGENT = recordSummary({
  id: fixtureId(15),
  name: 'sre-tools:On-call helper',
  description: 'Answers what to do with a firing alert',
  mine: false,
  author: BORIS,
  plugin: PLUGIN,
  offerInChat: true,
  canEdit: false,
  canDelete: false,
});

export const SYSTEM_AGENT = recordSummary({
  id: fixtureId(16),
  name: 'Release notes',
  description: 'Writes release notes from the merged changes',
  mine: false,
  author: null,
  offerInChat: true,
  canEdit: false,
  canDelete: false,
});

export const COMPOSITION: NonNullable<RecordSummary['composition']> = {
  records: [
    { id: PLUGIN_AGENT.id, kind: 'agent', name: 'On-call helper', draft: null },
    {
      id: fixtureId(21),
      kind: 'skill',
      name: 'Read the logs',
      draft: 'changed',
    },
    {
      id: fixtureId(22),
      kind: 'skill',
      name: 'Write a postmortem',
      draft: 'new',
    },
    {
      id: fixtureId(23),
      kind: 'deep_agent',
      name: 'Root cause search',
      draft: 'removed',
    },
  ],
  servers: [
    { name: 'sentry', records: ['On-call helper'] },
    { name: 'jira', records: [] },
  ],
  versions: [3, 2, 1].map((version) => ({
    version,
    createdAt: `2026-11-2${version + 5}T14:32:00.000Z`,
    author: BORIS,
    active: version === 3,
  })),
};

export const MY_PLUGIN = recordSummary({
  id: PLUGIN.id,
  kind: 'plugin',
  name: PLUGIN.name,
  description: 'The set of the on-call engineer',
  version: 3,
  enabled: true,
  composition: COMPOSITION,
  canShare: true,
});

export const OTHER_PLUGIN = recordSummary({
  ...MY_PLUGIN,
  id: fixtureId(30),
  name: 'support-desk',
  description: 'Answers to typical requests of customers',
  mine: false,
  author: BORIS,
  enabled: false,
  composition: { ...COMPOSITION, versions: null },
  missingRights: [{ subagent: null, servers: ['jira'], model: null }],
  canEdit: false,
  canShare: false,
  canDelete: false,
});

const shipped = (n: number, key: 'project_folder' | 'claude_code') =>
  recordSummary({
    id: fixtureId(n),
    kind: 'plugin',
    builtinKey: key,
    name: key,
    description: key,
    mine: false,
    author: null,
    enabled: true,
    composition: { records: [], servers: [], versions: null },
    canEdit: false,
    canDelete: false,
  });

export const FOLDER_PLUGIN = shipped(31, 'project_folder');
export const CLI_PLUGIN = shipped(32, 'claude_code');

export const LIBRARY = [
  AGENT,
  SKILL,
  DEEP_AGENT,
  SHARED_AGENT,
  NO_MODEL_AGENT,
  MY_PLUGIN,
  OTHER_PLUGIN,
  FOLDER_PLUGIN,
  PLUGIN_AGENT,
  SYSTEM_AGENT,
];

/** The record as its page reads it: the row with the content of its kind. */
export function detailOf(
  row: RecordSummary,
  overrides: Omit<Partial<Parameters<typeof recordDetail>[0]>, 'id'> = {},
): RecordDetail {
  const content = () => {
    switch (row.kind) {
      case 'skill':
        return SKILL_CONTENT;
      case 'deep_agent':
        return deepAgentContent({ scripts: SCRIPTS, servers: ['docs'] });
      case 'plugin':
        return { records: [], servers: ['jira'] };
      default:
        return agentContent({ servers: ['logs', 'jira'] });
    }
  };

  return recordDetail({ ...row, content: content(), ...overrides });
}

export const libraryHandler = (records: RecordSummary[] = LIBRARY) =>
  http.get('/api/library', () => HttpResponse.json(records));

/** The reads of a record's page: the list, the author's choices and the record itself. */
export const recordHandlers = (
  record: RecordDetail,
  records: RecordSummary[] = LIBRARY,
) => [
  libraryHandler(records),
  choicesHandler,
  http.get(`/api/library/${record.id}`, () => HttpResponse.json(record)),
];

/** A story with the reads of a record's page; `more` answers first. */
export const recordReads = (record: RecordDetail, ...more: RequestHandler[]) =>
  uses(...more, ...recordHandlers(record));

/** The page of one record. */
export const at = (record: RecordDetail) => () => (
  <WebShell path={`/library/${record.id}`} />
);

/** A button of a screen that still reads its data. */
export const button = (name: string) =>
  screen.findByRole('button', { name }, SLOW);

/** The shell's services with the signed-in user and the library list read, for a part of a library screen. */
export function LibraryParts({
  width = 'max-w-160',
  children,
}: {
  width?: string;
  children: ReactNode;
}) {
  return (
    <ShellServicesProvider>
      <LibraryRead />
      <SignedIn>
        <div className={`flex w-full flex-col gap-4 ${width}`}>{children}</div>
      </SignedIn>
    </ShellServicesProvider>
  );
}

/** What the shipped project folder plugin does. */
export const FOLDER_ACTIONS: PluginActions = {
  pluginId: FOLDER_PLUGIN.id,
  key: 'project_folder',
  name: FOLDER_PLUGIN.name,
  enabled: true,
  appId: FOLDER_PLUGIN.id,
  tab: false,
  actions: [
    {
      name: 'list_files',
      title: 'List the files of the folder',
      description: 'Reads the names of the files',
      changes: false,
      inputs: [],
    },
    {
      name: 'write_file',
      title:
        'Write a file of the folder, replacing what a file with this name holds',
      description: 'Changes a file on the computer',
      changes: true,
      inputs: [],
    },
  ],
};
