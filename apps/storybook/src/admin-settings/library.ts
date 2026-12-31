import { http, HttpResponse } from 'msw';

import {
  agentContent,
  deepAgentContent,
  fixtureId,
  recordSummary,
} from '@overture-os/contracts/testing';

import { mcpServerView, recordDetail } from '@/test/fixtures';
import { choicesHandler } from '../testing/library-choices';
import { BORIS } from '../testing/people';

import { catalogHandler, providersHandler } from './data';

/** A record of the company: no owner, so the administrator edits it. */
const company = {
  mine: false,
  author: null,
  canEdit: true,
  canDelete: true,
};

export const AGENT = fixtureId(301);
export const DEEP_AGENT = fixtureId(302);
const SKILL = fixtureId(303);

export const SYSTEM_RECORDS = [
  recordSummary({
    ...company,
    id: AGENT,
    name: 'Incident triage',
    version: 4,
  }),
  recordSummary({
    ...company,
    id: DEEP_AGENT,
    kind: 'deep_agent',
    name: 'Research',
    builtinKey: 'research',
    canDelete: false,
  }),
  recordSummary({
    ...company,
    id: SKILL,
    kind: 'skill',
    name: 'Release notes',
    version: 2,
  }),
  recordSummary({
    ...company,
    id: fixtureId(304),
    kind: 'plugin',
    name: 'On call',
    author: BORIS,
    audience: { roles: [{ id: fixtureId(100), name: 'SRE', member: false }] },
  }),
];

const RECORDS = {
  [AGENT]: recordDetail({
    ...company,
    id: AGENT,
    name: 'Incident triage',
    version: 4,
    content: agentContent(),
  }),
  [DEEP_AGENT]: recordDetail({
    ...company,
    id: DEEP_AGENT,
    kind: 'deep_agent',
    name: 'Research',
    builtinKey: 'research',
    canDelete: false,
    content: deepAgentContent(),
  }),
};

const librarySettingsHandler = http.get('/api/admin/library/settings', () =>
  HttpResponse.json({ defaultMaxTurns: 20, updatedAt: null }),
);

/** The reads of the "Library" section and of its record pages. */
export const libraryHandlers = [
  http.get('/api/admin/library/system', () =>
    HttpResponse.json(SYSTEM_RECORDS),
  ),
  librarySettingsHandler,
  http.get('/api/admin/library/:id', ({ params }) =>
    HttpResponse.json(RECORDS[String(params['id'])]),
  ),
  choicesHandler,
  http.get('/api/admin/mcp-servers', () =>
    HttpResponse.json([
      mcpServerView({ name: 'jira' }),
      mcpServerView({ name: 'logs' }),
    ]),
  ),
  catalogHandler,
  providersHandler,
];
