import { HttpException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import type { AppFunctions, McpApps } from '@overture-os/agents';
import type { AppContent, RecordBody } from '@overture-os/contracts';
import type { AppConsentKey, AppConsentsRepository } from '@overture-os/db';

import type { AuditEntry, AuditLog } from '../audit/audit-log';
import type { IdentityDirectory } from '../identity/identity-directory';
import type { LibraryService } from '../library/library.service';
import type { LibraryRecord } from '../library/library.types';
import type { LibraryRecords } from '../library/records/library-records';

import { AppsService } from './apps.service';
import type { PluginActionsService } from './plugin-actions.service';

// An open app's route serves only an app the viewer sees. A record he does not see and a record of
// another kind answer as a missing record, and each such answer writes access_denied with the app's id.
// Catches: another kind's record served as an app, a refusal left out of the audit.

const VIEWER = 'user-boris';
const OWNER = 'user-anna';
const APP_ID = '11111111-1111-4111-8111-111111111111';
const ACTIVE_VERSION = 4;

const CONTENT: AppContent = {
  program: 'root = App("Errors", [])',
  functions: [
    { name: 'countErrors', description: 'Counts errors', code: 'return 1;' },
  ],
  actions: [],
};

interface Seen {
  readonly body?: RecordBody;
  readonly ownerId?: string;
  /** The versions the viewer consented to. */
  readonly consents?: readonly number[];
}

function serviceSeeing({ body, ownerId = OWNER, consents = [] }: Seen = {}) {
  const audit: AuditEntry[] = [];

  const stored: AppConsentKey[] = consents.map((version) => ({
    viewerId: VIEWER,
    appId: APP_ID,
    version,
  }));

  const records = {
    visibleOne: () =>
      Promise.resolve(
        body === undefined
          ? undefined
          : ({
              id: APP_ID,
              ownerId,
              version: ACTIVE_VERSION,
              body,
            } as unknown as LibraryRecord),
      ),
  } as unknown as LibraryRecords;

  const identity = {
    viewerOf: (id: string) =>
      Promise.resolve({ id, active: true, roleIds: [] }),
  } as unknown as IdentityDirectory;

  const auditLog = {
    record: vi.fn((entry: AuditEntry) => {
      audit.push(entry);
      return Promise.resolve();
    }),
  } as unknown as AuditLog;

  const run = vi.fn(() => Promise.resolve({ kind: 'value', value: 7 }));

  const callTool = vi.fn(() =>
    Promise.resolve({ kind: 'result', result: { content: [] } }),
  );

  const consentRows = {
    exists: (key: AppConsentKey) =>
      Promise.resolve(
        stored.some(
          (row) =>
            row.viewerId === key.viewerId &&
            row.appId === key.appId &&
            row.version === key.version,
        ),
      ),
    insert: (key: AppConsentKey) => {
      stored.push(key);
      return Promise.resolve();
    },
  } as unknown as AppConsentsRepository;

  return {
    service: new AppsService(
      records,
      identity,
      auditLog,
      { run } as unknown as AppFunctions,
      { callTool } as unknown as McpApps,
      consentRows,
      {
        shippedPlugins: () => Promise.resolve([]),
      } as unknown as LibraryService,
      {} as PluginActionsService,
    ),
    audit,
    stored,
    sources: { run, callTool },
  };
}

function errorOf(refusal: unknown): unknown {
  expect(refusal).toBeInstanceOf(HttpException);
  return (refusal as HttpException).getResponse();
}

const APP: RecordBody = { kind: 'app', content: CONTENT };

const DENIED: AuditEntry = {
  kind: 'access_denied',
  actor: VIEWER,
  objectType: 'app',
  objectId: APP_ID,
  outcome: 'rejected',
  reason: 'not_found',
};

describe('an open app is served only when the viewer sees it', () => {
  it.each<[string, RecordBody | undefined]>([
    ['a record the viewer does not see', undefined],
    [
      'a record of another kind',
      { kind: 'agent', content: { prompt: 'Sort' } } as RecordBody,
    ],
  ])('%s answers 404 RECORD_NOT_FOUND and is audited', async (_, body) => {
    const { service, audit } = serviceSeeing({ body });

    const refusal = await service
      .visibleApp(VIEWER, APP_ID)
      .catch((error: unknown) => error);

    expect(errorOf(refusal)).toMatchObject({
      statusCode: 404,
      errorCode: 'RECORD_NOT_FOUND',
    });

    expect(audit).toEqual([DENIED]);
  });

  it('a visible app goes on with its active version', async () => {
    const { service, audit } = serviceSeeing({ body: APP });

    expect(await service.visibleApp(VIEWER, APP_ID)).toEqual({
      id: APP_ID,
      ownerId: OWNER,
      shipped: false,
      version: ACTIVE_VERSION,
      content: CONTENT,
    });

    expect(audit).toEqual([]);
  });
});

// Another's app runs its function and its MCP tool with the viewer's rights only after he consented to the
// active version; the owner needs no consent. Catches: another's app run without consent, a consent to an older
// version taken for the new one, the owner refused, a refusal left out of the audit or reaching the source.
describe("a call of another's app waits for the viewer's consent to the active version", () => {
  const CALLS = {
    function: (service: AppsService, viewerId: string) =>
      service.callFunction({
        viewerId,
        appId: APP_ID,
        functionName: 'countErrors',
        args: {},
        installationId: null,
        signal: new AbortController().signal,
      }),
    tool: (service: AppsService, viewerId: string) =>
      service.callTool({
        viewerId,
        appId: APP_ID,
        tool: 'mcp__logs__search',
        args: {},
      }),
  };

  it.each<[string, keyof typeof CALLS, readonly number[]]>([
    ['no consent: the function', 'function', []],
    ['no consent: the tool', 'tool', []],
    ['consent to version 3 of 4: the function', 'function', [3]],
    ['consent to version 3 of 4: the tool', 'tool', [3]],
  ])('%s answers 403 APP_CONSENT_REQUIRED', async (_, call, consents) => {
    const { service, audit, sources } = serviceSeeing({ body: APP, consents });

    const refusal = await CALLS[call](service, VIEWER).catch(
      (error: unknown) => error,
    );

    expect(errorOf(refusal)).toMatchObject({
      statusCode: 403,
      errorCode: 'APP_CONSENT_REQUIRED',
    });

    expect(sources.run).not.toHaveBeenCalled();
    expect(sources.callTool).not.toHaveBeenCalled();
    expect(audit).toEqual([{ ...DENIED, reason: 'no_consent' }]);
  });

  it.each<[string, keyof typeof CALLS, string, readonly number[]]>([
    ['consent to the active version: the function', 'function', VIEWER, [4]],
    ['consent to the active version: the tool', 'tool', VIEWER, [4]],
    ['the owner without consent: the function', 'function', OWNER, []],
    ['the owner without consent: the tool', 'tool', OWNER, []],
  ])('%s runs', async (_, call, viewerId, consents) => {
    const { service, audit, sources } = serviceSeeing({ body: APP, consents });

    await CALLS[call](service, viewerId);

    if (call === 'function') {
      expect(sources.run).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          scope: { appId: APP_ID, viewerId },
          fn: expect.objectContaining({ name: 'countErrors' }),
        }),
      );

      expect(sources.callTool).not.toHaveBeenCalled();
    } else {
      expect(sources.callTool).toHaveBeenCalledExactlyOnceWith(
        {
          ownerId: viewerId,
          server: 'logs',
          source: { kind: 'app', appId: APP_ID },
        },
        { tool: 'search', args: {} },
      );

      expect(sources.run).not.toHaveBeenCalled();
    }

    expect(audit).toEqual([]);
  });
});

// The viewer consents only to the version he saw while it is the active one; the owner stores no consent.
// Catches: a consent to an inactive version stored, a row written for the owner.
describe('a consent is given to the active version only', () => {
  it.each<[string, string, number, unknown, readonly number[]]>([
    [
      'the active version is stored',
      VIEWER,
      4,
      { version: 4, consented: true },
      [4],
    ],
    [
      'another version answers 409 RECORD_VERSION_CONFLICT',
      VIEWER,
      3,
      { statusCode: 409, errorCode: 'RECORD_VERSION_CONFLICT' },
      [],
    ],
    [
      'the owner is answered consented without a row',
      OWNER,
      4,
      { version: 4, consented: true },
      [],
    ],
  ])('%s', async (_, viewerId, version, expected, storedVersions) => {
    const { service, stored } = serviceSeeing({ body: APP });

    const answer = await service
      .consent(viewerId, APP_ID, version)
      .catch((error: unknown) => errorOf(error));

    expect(answer).toMatchObject(expected as object);
    expect(stored.map((row) => row.version)).toEqual(storedVersions);
  });
});
