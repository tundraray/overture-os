// Space, the server side: who may do what with a document and a file, the list of a person's items, comments, deletion.
// Integration over the real AppModule and Postgres, run by `pnpm --filter api test:e2e` against a test database.
//
// No worker runs, so no model answers: a conversation is its first message, and the agents' documents, proposals and
// files are written through the services the agents' tools call. A message to a conversation stays in its queue.
//
// Proven elsewhere and not repeated here:
// - `document-coediting-server.int.e2e-spec.ts`: a stale version, the order of refusals, the read-only conversation,
//   concurrent writes of one document, the versions an operation leaves, the live signals of the changes;
// - `history-organisation-server.int.e2e-spec.ts`: the bytes and the headers of a downloaded file;
// - `access-rules.spec.ts`, `audience-rules.spec.ts`: the highest of several levels, a holder who does not exist;
// - `comment-view.spec.ts`, `comment-message.spec.ts`: who sees which mark on a comment, the kinds of line breaks.

import { randomUUID } from 'node:crypto';
import { ConversationFiles, NotepadDocuments } from '@overture-os/agents';
import {
  DEEP_AGENT_TASK_TYPE,
  type DocumentComment,
  DocumentCommentSchema,
  DocumentCommentsViewSchema,
  DocumentSchema,
  DocumentVersionsViewSchema,
  FileSummarySchema,
  type ItemAudienceBody,
  ItemAudienceSchema,
  type ItemLevel,
  type SharedItemKind,
  type SpaceFilter,
  type SpaceGroup,
  type SpaceItem,
  type SpacePage,
  SpacePageSchema,
  ThreadDocumentsViewSchema,
  TRAINER_TASK_TYPE,
} from '@overture-os/contracts';
import { Db, DocumentsRepository } from '@overture-os/db';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allowRole, removeRunRows } from './support/access';
import {
  type ChatApi,
  chatApi,
  expectBody,
  expectError,
  type Method,
} from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  type ConversationsSetup,
  conversationsSetup,
  startConversation,
} from './support/library';
import { apiRequest, seedSuperAdmin, type Session } from './support/session';

const TEST_TIMEOUT_MS = 300_000;

/** Ids no row has. */
const MISSING_DOCUMENT = '2147483647';
const MISSING_FILE = '00000000-0000-4000-8000-000000000000';

let harness: TestApp;
let admin: Session;
let setup: ConversationsSetup | undefined;
const roles: string[] = [];
/** Every user of the file; what they own goes with them in `afterAll`. */
const users: string[] = [];

beforeAll(async () => {
  harness = await createTestApp();
  // The title of a new conversation is generated in the background.
  harness.model.completeText({ text: 'Title' });
  admin = await seedSuperAdmin(harness.app, `e2e-admin-${randomUUID()}`);
  users.push(admin.id);
  setup = await conversationsSetup(harness.app, admin);
  roles.push(setup.roleId);
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  if (harness === undefined) return;
  try {
    try {
      await setup?.restore();
    } finally {
      await removeRunRows(harness.pool, {
        models: setup === undefined ? [] : [setup.model],
        roles,
        users,
      });
    }
  } finally {
    await harness.close();
  }
}, TEST_TIMEOUT_MS);

async function person(): Promise<ChatApi> {
  if (setup === undefined) throw new Error('the suite has no setup');
  const api = await setup.newUser();
  users.push(api.session.id);
  return api;
}

/** Writes a document as the agent `agentId` does; its number. */
async function agentDocument(
  agentId: string,
  title: string,
  text = 'First text.',
): Promise<string> {
  const { id } = await harness.app.get(Db).transaction(() =>
    harness.app.get(NotepadDocuments).create({
      conversationId: agentId,
      title,
      description: `About ${title}`,
      report: false,
      text,
      authorId: agentId,
    }),
  );
  return String(id);
}

/** The agent adds `text` to the document: once a person has saved it, this goes into its proposal. */
async function agentAppends(
  threadId: string,
  documentId: string,
  text: string,
): Promise<void> {
  const read = await harness.app
    .get(DocumentsRepository)
    .findInNotepad({ rootId: threadId }, Number(documentId));
  if (read === undefined) throw new Error(`no document ${documentId}`);
  const write = await harness.app
    .get(Db)
    .transaction(() =>
      harness.app
        .get(NotepadDocuments)
        .writeByAgent(read, { kind: 'append', text }, threadId),
    );
  expect(write.kind).toBe('proposed');
}

/** Saves a text file as the conversation's agent does; its id. */
async function agentFile(
  owner: ChatApi,
  threadId: string,
  name: string,
): Promise<string> {
  const write = await harness.app.get(ConversationFiles).save({
    ownerId: owner.session.id,
    agentId: threadId,
    name,
    content: `Content of ${name}`,
  });
  if (write.kind !== 'written') throw new Error(`${name} is too large`);
  return write.file.id;
}

/** `PUT /space/:kind/:id/audience` with the given holders and nobody else. */
function share(
  api: ChatApi,
  kind: SharedItemKind,
  id: string,
  holders: Partial<ItemAudienceBody>,
): Promise<Response> {
  return api.raw('put', `/space/${kind}/${id}/audience`, {
    everyone: null,
    roles: [],
    users: [],
    ...holders,
  });
}

async function shareWith(
  owner: ChatApi,
  kind: SharedItemKind,
  id: string,
  holder: ChatApi,
  level: ItemLevel,
): Promise<void> {
  await expectBody(
    share(owner, kind, id, { users: [{ id: holder.session.id, level }] }),
    200,
    ItemAudienceSchema,
  );
}

const documentOf = (api: ChatApi, id: string) =>
  expectBody(api.raw('get', `/documents/${id}`), 200, DocumentSchema);

const commentsOf = async (api: ChatApi, id: string) =>
  (
    await expectBody(
      api.raw('get', `/documents/${id}/comments`),
      200,
      DocumentCommentsViewSchema,
    )
  ).comments;

/** The body of a new comment on the document as the person sees it now. */
async function commentBody(api: ChatApi, id: string, text: string) {
  return {
    text,
    quote: 'text',
    before: 'Saved ',
    after: '.',
    position: 6,
    documentUpdatedAt: (await documentOf(api, id)).updatedAt,
  };
}

async function addComment(
  api: ChatApi,
  id: string,
  fields: Partial<Awaited<ReturnType<typeof commentBody>>> = {},
): Promise<DocumentComment> {
  return expectBody(
    api.raw('post', `/documents/${id}/comments`, {
      ...(await commentBody(api, id, 'A remark')),
      ...fields,
    }),
    201,
    DocumentCommentSchema,
  );
}

/** A document with all a level may show or hide: two versions, a proposal and a comment of the owner. */
interface FullDocument {
  readonly id: string;
  readonly commentId: string;
  readonly updatedAt: string;
  readonly proposalAt: string;
}

async function fullDocument(
  owner: ChatApi,
  threadId: string,
): Promise<FullDocument> {
  const id = await agentDocument(threadId, 'Plan');
  await expectBody(
    owner.raw('put', `/documents/${id}`, {
      text: 'Saved text.',
      expectedVersion: 1,
    }),
    200,
    DocumentSchema,
  );
  await agentAppends(threadId, id, 'Proposed tail.');
  const { id: commentId } = await addComment(owner, id);
  const document = await documentOf(owner, id);
  if (document.access !== 'owner' || document.proposal === null)
    throw new Error(`document ${id} has no proposal`);
  return {
    id,
    commentId,
    updatedAt: document.updatedAt,
    proposalAt: document.proposal.at,
  };
}

/** The status of an answer, with the code of a refusal. */
const answerOf = ({ status, body }: Response): string =>
  status < 400
    ? String(status)
    : `${status} ${(body as { errorCode?: string }).errorCode}`;

/** Who asks: two people the item is not open to, a holder at a level, the owner. */
type Actor = 'stranger' | 'admin' | ItemLevel | 'owner';
type Answers = Readonly<Partial<Record<Actor, string>>>;

interface Route<Item> {
  readonly name: string;
  readonly call: (item: Item) => readonly [Method, string, object?];
  readonly answers: Answers;
}

/**
 * Calls every route as every actor of its row, each time on a fresh item. Checks beside the statuses: a refusal changes
 * nothing the owner sees, a hidden item answers word for word as a missing one, and a success holds none of the
 * strings its actor must not see.
 */
async function expectAccess<Item extends { readonly id: string }>(matrix: {
  readonly kind: SharedItemKind;
  readonly owner: ChatApi;
  readonly routes: readonly Route<Item>[];
  readonly seed: () => Promise<Item>;
  readonly missingId: string;
  readonly ownerReads: (id: string) => readonly string[];
  readonly secrets: Readonly<Partial<Record<Actor, readonly string[]>>>;
}): Promise<void> {
  const { kind, owner, routes, seed, missingId } = matrix;
  const [stranger, holder] = [await person(), await person()];
  const apis: Record<Actor, ChatApi> = {
    stranger,
    admin: chatApi(harness.app, admin),
    view: holder,
    comment: holder,
    edit: holder,
    owner,
  };
  const stateOf = async (id: string) => {
    const bodies: unknown[] = [];
    for (const path of matrix.ownerReads(id))
      bodies.push((await owner.raw('get', path)).body);
    return JSON.stringify(bodies);
  };

  const answers: Record<string, Answers> = {};
  const problems: string[] = [];
  for (const { name, call, answers: expected } of routes) {
    const row: Partial<Record<Actor, string>> = {};
    for (const actor of Object.keys(expected) as Actor[]) {
      const cell = `${actor}: ${name}`;
      const api = apis[actor];
      const item = await seed();
      if (actor === 'view' || actor === 'comment' || actor === 'edit')
        await shareWith(owner, kind, item.id, holder, actor);
      const before = await stateOf(item.id);
      const response = await api.raw(...call(item));
      row[actor] = answerOf(response);
      if (response.status >= 400 && (await stateOf(item.id)) !== before)
        problems.push(`${cell} is refused but changed the item`);
      if (actor === 'stranger' || actor === 'admin') {
        const missing = await api.raw(...call({ ...item, id: missingId }));
        if (JSON.stringify(missing.body) !== JSON.stringify(response.body))
          problems.push(`${cell} differs from a missing item`);
      }
      if (response.status < 400)
        for (const secret of matrix.secrets[actor] ?? [])
          if ((response.text ?? '').includes(secret))
            problems.push(`${cell} shows ${secret}`);
    }
    answers[name] = row;
  }
  expect(answers).toEqual(
    Object.fromEntries(routes.map(({ name, answers: row }) => [name, row])),
  );
  expect(problems).toEqual([]);
}

const FORBIDDEN = '403 ITEM_FORBIDDEN';

/** The answers of a document's route by the lowest level it takes. */
const documentAnswers = (
  lowest: ItemLevel | 'owner',
  success: string,
): Answers => {
  const hidden = '404 DOCUMENT_NOT_FOUND';
  const closed = { stranger: hidden, admin: hidden };
  return {
    view: {
      ...closed,
      view: success,
      comment: success,
      edit: success,
      owner: success,
    },
    comment: {
      ...closed,
      view: FORBIDDEN,
      comment: success,
      edit: success,
      owner: success,
    },
    edit: {
      ...closed,
      view: FORBIDDEN,
      comment: FORBIDDEN,
      edit: success,
      owner: success,
    },
    owner: {
      ...closed,
      view: FORBIDDEN,
      comment: FORBIDDEN,
      edit: FORBIDDEN,
      owner: success,
    },
  }[lowest];
};

const NOBODY = { everyone: null, roles: [], users: [] };

const DOCUMENT_ROUTES: readonly Route<FullDocument>[] = [
  {
    name: 'read the document',
    call: ({ id }) => ['get', `/documents/${id}`],
    answers: documentAnswers('view', '200'),
  },
  {
    name: 'save',
    call: ({ id }) => [
      'put',
      `/documents/${id}`,
      { text: 'Changed.', expectedVersion: 2 },
    ],
    answers: documentAnswers('edit', '200'),
  },
  {
    name: 'list the versions',
    call: ({ id }) => ['get', `/documents/${id}/versions`],
    answers: documentAnswers('edit', '200'),
  },
  {
    name: 'read a version',
    call: ({ id }) => ['get', `/documents/${id}/versions/1`],
    answers: documentAnswers('edit', '200'),
  },
  {
    name: 'revert',
    call: ({ id }) => [
      'post',
      `/documents/${id}/revert`,
      { version: 1, expectedVersion: 2 },
    ],
    answers: documentAnswers('edit', '200'),
  },
  {
    name: 'accept the proposal',
    call: ({ id, proposalAt }) => [
      'post',
      `/documents/${id}/proposal/accept`,
      { expectedVersion: 2, expectedProposalAt: proposalAt },
    ],
    answers: documentAnswers('edit', '200'),
  },
  {
    name: 'reject the proposal',
    call: ({ id, proposalAt }) => [
      'post',
      `/documents/${id}/proposal/reject`,
      { expectedProposalAt: proposalAt },
    ],
    answers: documentAnswers('edit', '200'),
  },
  {
    name: 'list the comments',
    call: ({ id }) => ['get', `/documents/${id}/comments`],
    answers: documentAnswers('comment', '200'),
  },
  {
    name: 'comment',
    call: ({ id, updatedAt }) => [
      'post',
      `/documents/${id}/comments`,
      {
        text: 'Another remark',
        quote: 'Saved',
        before: '',
        after: ' text.',
        position: 0,
        documentUpdatedAt: updatedAt,
      },
    ],
    answers: documentAnswers('comment', '201'),
  },
  {
    name: 'reply',
    call: ({ id, commentId }) => [
      'post',
      `/documents/${id}/comments/${commentId}/replies`,
      { text: 'A reply' },
    ],
    answers: documentAnswers('comment', '201'),
  },
  {
    name: 'resolve',
    call: ({ id, commentId }) => [
      'put',
      `/documents/${id}/comments/${commentId}/resolved`,
      { resolved: true },
    ],
    answers: documentAnswers('comment', '200'),
  },
  {
    name: "delete the owner's comment",
    call: ({ id, commentId }) => [
      'delete',
      `/documents/${id}/comments/${commentId}`,
    ],
    answers: documentAnswers('owner', '204'),
  },
  {
    name: 'hand the comment to the agent',
    call: ({ id, commentId }) => [
      'post',
      `/documents/${id}/comments/${commentId}/hand`,
      { language: 'en' },
    ],
    answers: documentAnswers('owner', '200'),
  },
  {
    name: 'read the holders',
    call: ({ id }) => ['get', `/space/document/${id}/audience`],
    answers: documentAnswers('owner', '200'),
  },
  {
    name: 'change the holders',
    call: ({ id }) => ['put', `/space/document/${id}/audience`, NOBODY],
    answers: documentAnswers('owner', '200'),
  },
  {
    name: 'delete the document',
    call: ({ id }) => ['delete', `/space/document/${id}`],
    answers: documentAnswers('owner', '204'),
  },
];

const FILE_HIDDEN = '404 FILE_NOT_FOUND';
const FILE_FOR_HOLDER: Answers = {
  stranger: FILE_HIDDEN,
  admin: FILE_HIDDEN,
  view: '200',
  owner: '200',
};
const fileForOwner = (success: string): Answers => ({
  stranger: FILE_HIDDEN,
  admin: FILE_HIDDEN,
  view: FORBIDDEN,
  owner: success,
});

const FILE_ROUTES: readonly Route<{ readonly id: string }>[] = [
  {
    name: 'read the file',
    call: ({ id }) => ['get', `/files/${id}`],
    answers: FILE_FOR_HOLDER,
  },
  {
    name: 'read the bytes',
    call: ({ id }) => ['get', `/files/${id}/content`],
    answers: FILE_FOR_HOLDER,
  },
  {
    name: 'read the holders',
    call: ({ id }) => ['get', `/space/file/${id}/audience`],
    answers: fileForOwner('200'),
  },
  {
    name: 'change the holders',
    call: ({ id }) => ['put', `/space/file/${id}/audience`, NOBODY],
    answers: fileForOwner('200'),
  },
  {
    name: 'delete the file',
    call: ({ id }) => ['delete', `/space/file/${id}`],
    answers: fileForOwner('204'),
  },
];

/** A conversation whose title no answer to another person may hold. */
async function secretConversation(owner: ChatApi) {
  const { id } = await startConversation(owner);
  const title = `Secret ${randomUUID()}`;
  await owner.renameThread(id, title);
  return { id, title };
}

/** Follows the cursors of a list to its end; bounded, so a cursor that loops fails. */
async function wholeList(
  api: ChatApi,
  group: SpaceGroup,
  filter: SpaceFilter = 'all',
) {
  const items: SpaceItem[] = [];
  const portions: number[] = [];
  const totals = new Set<number>();
  let cursor: string | null = null;
  do {
    if (portions.length === 5) throw new Error('the list does not end');
    const query: URLSearchParams = new URLSearchParams({
      group,
      filter,
      ...(cursor === null ? {} : { cursor }),
    });
    const page: SpacePage = await expectBody(
      api.raw('get', `/space?${query.toString()}`),
      200,
      SpacePageSchema,
    );
    items.push(...page.items);
    portions.push(page.items.length);
    totals.add(page.total);
    cursor = page.nextCursor;
  } while (cursor !== null);
  return { items, portions, totals: [...totals] };
}

const titlesOf = (items: readonly SpaceItem[]) =>
  items.map(({ title }) => title).toSorted();

/** A finished conversation of the given type under `parentId`, as a start of that agent leaves it. */
async function childConversation(
  parentId: string,
  type: string,
): Promise<string> {
  const id = randomUUID();
  await harness.pool.query(
    `INSERT INTO app.runtime_tasks (task_id, type, owner_id, parent_id, root_id, depth, input, status)
     SELECT $1::uuid, $2::text, owner_id, task_id, root_id, depth + 1, '{}', 'completed'
       FROM app.runtime_tasks WHERE task_id = $3::uuid`,
    [id, type, parentId],
  );
  await harness.pool.query(
    `INSERT INTO app.conversations (id, parent_id, owner_id, start_call_id, agent_version_id, name, description, model)
     SELECT $1::uuid, id, owner_id, 'call-1', agent_version_id, 'Child', 'Child', model
       FROM app.conversations WHERE id = $2::uuid`,
    [id, parentId],
  );
  return id;
}

/** A personal app with an active version, open to `holderId`; the list does not read its content. */
async function sharedApp(
  ownerId: string,
  holderId: string,
  name: string,
): Promise<void> {
  const [appId, versionId] = [randomUUID(), randomUUID()];
  await harness.pool.query(
    `INSERT INTO app.agents (id, kind, owner_id, name, description) VALUES ($1, 'app', $2, $3, 'An app')`,
    [appId, ownerId, name],
  );
  await harness.pool.query(
    `INSERT INTO app.agent_versions (id, agent_id, number, content, author_id) VALUES ($1, $2, 1, '{}', $3)`,
    [versionId, appId, ownerId],
  );
  await harness.pool.query(
    'UPDATE app.agents SET active_version_id = $2 WHERE id = $1',
    [appId, versionId],
  );
  await harness.pool.query(
    'INSERT INTO app.agent_shares (agent_id, user_id) VALUES ($1, $2)',
    [appId, holderId],
  );
}

describe('Space, the server side (real AppModule, real Postgres)', () => {
  // Catches a route that skips the level check, a hidden document told apart from a missing one, a refusal that still
  // writes, a private field in a holder's answer, and a level remembered after the owner changed it.
  it(
    'a document opens each route only from its level, hides from everyone else, and follows a changed level at once',
    async () => {
      const owner = await person();
      const thread = await secretConversation(owner);
      const ownerOnly = [
        thread.id,
        thread.title,
        '"threadId"',
        '"agentId"',
        '"readOnly"',
        '"handedAt"',
      ];
      const editorOnly = [
        'Proposed tail.',
        '"proposal',
        '"version',
        '"writer"',
        '"person"',
      ];
      await expectAccess({
        kind: 'document',
        owner,
        routes: DOCUMENT_ROUTES,
        seed: () => fullDocument(owner, thread.id),
        missingId: MISSING_DOCUMENT,
        ownerReads: (id) => [
          `/documents/${id}`,
          `/documents/${id}/comments`,
          `/space/document/${id}/audience`,
        ],
        secrets: {
          view: [...ownerOnly, ...editorOnly],
          comment: [...ownerOnly, ...editorOnly],
          edit: ownerOnly,
        },
      });

      const colleague = await person();
      const { id } = await fullDocument(owner, thread.id);
      const answers = async (expectedVersion: number) => [
        answerOf(await colleague.raw('get', `/documents/${id}`)),
        answerOf(
          await colleague.raw('put', `/documents/${id}`, {
            text: 'By the colleague.',
            expectedVersion,
          }),
        ),
      ];
      await shareWith(owner, 'document', id, colleague, 'edit');
      expect(await answers(2)).toEqual(['200', '200']);
      for (const path of ['history', 'documents'])
        expect(
          answerOf(await colleague.raw('get', `/threads/${thread.id}/${path}`)),
        ).toBe('404 THREAD_NOT_FOUND');
      await shareWith(owner, 'document', id, colleague, 'view');
      expect(await answers(3)).toEqual(['200', FORBIDDEN]);
      expect((await share(owner, 'document', id, {})).status).toBe(200);
      expect(await answers(3)).toEqual([
        '404 DOCUMENT_NOT_FOUND',
        '404 DOCUMENT_NOT_FOUND',
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  // Catches bytes given to a stranger, a file shared above `view`, and a person's own upload that can be shared,
  // deleted or listed as if an agent had made it.
  it(
    'a file is only viewed by its holders, and an upload never becomes an item',
    async () => {
      const owner = await person();
      const colleague = await person();
      const thread = await secretConversation(owner);
      await expectAccess({
        kind: 'file',
        owner,
        routes: FILE_ROUTES,
        seed: async () => ({
          id: await agentFile(owner, thread.id, 'data.csv'),
        }),
        missingId: MISSING_FILE,
        ownerReads: (id) => [`/files/${id}`, `/space/file/${id}/audience`],
        secrets: { view: [thread.id, thread.title, '"threadId"'] },
      });

      const file = await agentFile(owner, thread.id, 'levels.csv');
      for (const holders of [
        { users: [{ id: colleague.session.id, level: 'comment' as const }] },
        { users: [{ id: colleague.session.id, level: 'edit' as const }] },
      ])
        expect(answerOf(await share(owner, 'file', file, holders))).toBe(
          '400 VALIDATION_FAILED',
        );
      expect(
        answerOf(await colleague.raw('get', `/files/${file}/content`)),
      ).toBe(FILE_HIDDEN);

      const upload = await expectBody(
        apiRequest(harness.app, owner.session, 'post', '/files').attach(
          'file',
          Buffer.from('uploaded'),
          { filename: 'upload.txt', contentType: 'text/plain' },
        ),
        201,
        FileSummarySchema,
      );
      const uploadAnswers = [
        await share(owner, 'file', upload.id, {
          users: [{ id: colleague.session.id, level: 'view' }],
        }),
        await owner.raw('delete', `/space/file/${upload.id}`),
        await colleague.raw('get', `/files/${upload.id}/content`),
        await owner.raw('get', `/files/${upload.id}/content`),
      ].map(answerOf);
      expect(uploadAnswers).toEqual([
        FILE_HIDDEN,
        FILE_HIDDEN,
        FILE_HIDDEN,
        '200',
      ]);
      const { items } = await wholeList(owner, 'mine', 'files');
      expect(items.map(({ title }) => title)).toContain('levels.csv');
      expect(items.map(({ id }) => id)).not.toContain(upload.id);
    },
    TEST_TIMEOUT_MS,
  );

  // Catches a person without the right who opens an item to a role or to the whole company, a role that keeps its access
  // after the person left it, and an item listed once per holder row.
  it(
    'only an administrator opens his item to a role or to everyone, and a person who leaves the role loses its level',
    async () => {
      const readers = await allowRole(harness.app, admin, {
        name: 'space-readers',
        models: [],
        servers: [],
      });
      roles.push(readers.id);
      const wide: readonly Partial<ItemAudienceBody>[] = [
        { everyone: 'view' },
        { roles: [{ id: readers.id, level: 'view' }] },
      ];

      const owner = await person();
      const own = await agentDocument(
        (await startConversation(owner)).id,
        'Not for all',
      );
      for (const holders of wide)
        expect(answerOf(await share(owner, 'document', own, holders))).toBe(
          '403 ADMIN_REQUIRED',
        );
      expect(
        await expectBody(
          owner.raw('get', `/space/document/${own}/audience`),
          200,
          ItemAudienceSchema,
        ),
      ).toEqual(NOBODY);

      if (setup === undefined) throw new Error('the suite has no setup');
      const adminApi = chatApi(harness.app, admin);
      // The role lets the administrator start a conversation of his own.
      expect(
        (
          await adminApi.raw(
            'put',
            `/admin/users/${admin.id}/roles/${setup.roleId}`,
          )
        ).status,
      ).toBe(200);
      const shared = await agentDocument(
        (await startConversation(adminApi)).id,
        'For all',
      );
      const [member, anyone] = [await person(), await person()];
      await readers.add(member.session);
      await expectBody(
        share(adminApi, 'document', shared, {
          everyone: 'view',
          roles: [{ id: readers.id, level: 'edit' }],
        }),
        200,
        ItemAudienceSchema,
      );
      const accessOf = async (api: ChatApi) =>
        (await documentOf(api, shared)).access;
      expect([await accessOf(member), await accessOf(anyone)]).toEqual([
        'edit',
        'view',
      ]);
      const listed = (await wholeList(member, 'shared')).items.filter(
        ({ id }) => String(id) === shared,
      );
      expect(listed.map(({ access }) => access)).toEqual(['edit']);

      expect(
        (
          await adminApi.raw(
            'delete',
            `/admin/users/${member.session.id}/roles/${readers.id}`,
          )
        ).status,
      ).toBe(200);
      expect(await accessOf(member)).toBe('view');
      expect((await share(adminApi, 'document', shared, {})).status).toBe(200);
      expect(answerOf(await member.raw('get', `/documents/${shared}`))).toBe(
        '404 DOCUMENT_NOT_FOUND',
      );
    },
    TEST_TIMEOUT_MS,
  );

  // Catches items lost or repeated between portions when their times are equal, a filter or a total that disagrees with
  // the items, a document of a training in the list, a conversation shown to a colleague, and an item that goes away
  // with its conversation.
  it(
    'the list holds every item once across portions, by group and kind, and keeps the items of a deleted conversation',
    async () => {
      const [owner, colleague] = [await person(), await person()];
      const kept = await startConversation(owner);
      const doomed = await startConversation(owner);
      const manyTitles = Array.from(
        { length: 25 },
        (_, index) => `Many ${String(index).padStart(2, '0')}`,
      );
      // One transaction gives all of them one time, so only the kind and the id order them.
      const [sharedFile] = await harness.app.get(Db).transaction(async () => {
        for (const title of manyTitles) await agentDocument(kept.id, title);
        return [await agentFile(owner, kept.id, 'kept.csv')];
      });
      await sharedApp(owner.session.id, colleague.session.id, 'Shared app');
      const orphan = await agentDocument(doomed.id, 'Orphan');
      const orphanFile = await agentFile(owner, doomed.id, 'orphan.csv');

      // A deep agent of the chat makes items; a trainer and the agents it tests do not.
      const deepAgent = await childConversation(kept.id, DEEP_AGENT_TASK_TYPE);
      await agentDocument(deepAgent, 'Deep report');
      const trainer = await childConversation(kept.id, TRAINER_TASK_TYPE);
      const tested = await childConversation(trainer, DEEP_AGENT_TASK_TYPE);
      const outside = [
        await agentDocument(trainer, 'Of the trainer'),
        await agentDocument(tested, 'Of the tested agent'),
      ];
      for (const id of outside) {
        expect((await documentOf(owner, id)).access).toBe('owner');
        expect(
          [
            await share(owner, 'document', id, {
              users: [{ id: colleague.session.id, level: 'view' }],
            }),
            await owner.raw('delete', `/space/document/${id}`),
          ].map(answerOf),
        ).toEqual(['404 DOCUMENT_NOT_FOUND', '404 DOCUMENT_NOT_FOUND']);
      }

      await shareWith(owner, 'document', orphan, colleague, 'comment');
      await shareWith(owner, 'file', orphanFile, colleague, 'view');
      await shareWith(owner, 'file', sharedFile, colleague, 'view');
      await owner.deleteThread(doomed.id);

      const mine = await wholeList(owner, 'mine');
      expect(mine.portions).toEqual([24, 6]);
      expect(mine.totals).toEqual([30]);
      expect(titlesOf(mine.items)).toEqual([
        'Deep report',
        ...manyTitles,
        'Orphan',
        'Shared app',
        'kept.csv',
        'orphan.csv',
      ]);
      const times = mine.items.map(({ updatedAt }) => updatedAt);
      expect(times).toEqual(times.toSorted().toReversed());
      const itemOf = (title: string) =>
        mine.items.find((item) => item.title === title);
      expect(itemOf('Orphan')).toMatchObject({ threadId: null });
      expect(itemOf('orphan.csv')).toMatchObject({ threadId: null });
      expect(itemOf('kept.csv')).toMatchObject({ threadId: kept.id });
      expect(itemOf('Deep report')).toMatchObject({ threadId: kept.id });

      const filters: readonly {
        readonly filter: SpaceFilter;
        readonly mine: number;
        readonly shared: readonly string[];
      }[] = [
        {
          filter: 'all',
          mine: 30,
          shared: ['Orphan', 'Shared app', 'kept.csv', 'orphan.csv'],
        },
        { filter: 'documents', mine: 27, shared: ['Orphan'] },
        { filter: 'files', mine: 2, shared: ['kept.csv', 'orphan.csv'] },
        { filter: 'apps', mine: 1, shared: ['Shared app'] },
      ];
      for (const { filter, mine: count, shared } of filters) {
        const own = await wholeList(owner, 'mine', filter);
        const opened = await wholeList(colleague, 'shared', filter);
        expect({
          filter,
          mine: [own.items.length, own.totals],
          shared: [titlesOf(opened.items), opened.totals],
        }).toEqual({
          filter,
          mine: [count, [count]],
          shared: [shared, [shared.length]],
        });
      }
      expect((await wholeList(colleague, 'mine')).totals).toEqual([0]);

      // The schemas drop unknown fields, so the conversation is looked for in the text of the answer.
      const answer = await colleague.raw(
        'get',
        '/space?group=shared&filter=all',
      );
      for (const secret of ['"threadId"', kept.id, doomed.id])
        expect(answer.text).not.toContain(secret);

      expect(await documentOf(owner, orphan)).toMatchObject({ threadId: null });
      expect((await documentOf(colleague, orphan)).text).toBe('First text.');
      expect(
        (await colleague.raw('get', `/files/${orphanFile}/content`)).status,
      ).toBe(200);
    },
    TEST_TIMEOUT_MS,
  );

  // Catches a deletion the database refuses because of the rows around the document, rows left behind, and a deletion
  // that reaches a neighbour.
  it(
    'deleting a document takes its versions, comments and holders with it and leaves the next document alone',
    async () => {
      const [owner, colleague] = [await person(), await person()];
      const { id: threadId } = await startConversation(owner);
      const commented = async () => {
        const { id, commentId } = await fullDocument(owner, threadId);
        await shareWith(owner, 'document', id, colleague, 'comment');
        await expectBody(
          colleague.raw(
            'post',
            `/documents/${id}/comments/${commentId}/replies`,
            { text: 'A reply' },
          ),
          201,
          DocumentCommentSchema,
        );
        return id;
      };
      const rowsOf = async (id: string) =>
        (
          await harness.pool.query(
            `SELECT (SELECT count(*)::int FROM app.documents WHERE id = $1) AS documents,
                    (SELECT count(*)::int FROM app.document_versions WHERE document_id = $1) AS versions,
                    (SELECT count(*)::int FROM app.document_comments WHERE document_id = $1) AS comments,
                    (SELECT count(*)::int FROM app.agent_shares WHERE document_id = $1) AS holders`,
            [id],
          )
        ).rows[0];
      const full = { documents: 1, versions: 2, comments: 2, holders: 1 };
      const [deleted, neighbour] = [await commented(), await commented()];
      expect(await rowsOf(deleted)).toEqual(full);

      expect(
        (await owner.raw('delete', `/space/document/${deleted}`)).status,
      ).toBe(204);

      expect(await rowsOf(deleted)).toEqual({
        documents: 0,
        versions: 0,
        comments: 0,
        holders: 0,
      });
      expect(await rowsOf(neighbour)).toEqual(full);
      for (const api of [owner, colleague])
        expect(answerOf(await api.raw('get', `/documents/${deleted}`))).toBe(
          '404 DOCUMENT_NOT_FOUND',
        );
      const { documents } = await expectBody(
        owner.raw('get', `/threads/${threadId}/documents`),
        200,
        ThreadDocumentsViewSchema,
      );
      expect(documents.map(({ id }) => String(id))).toEqual([neighbour]);
    },
    TEST_TIMEOUT_MS,
  );

  // Catches a comment on a text the person did not see, a comment reached through another document, a closed comment that
  // still takes replies, a deletion that loses the replies, and a comment handed twice or with a colleague's words
  // that read as the owner's.
  it(
    'a comment is discussed, closed, deleted and handed to the agent once, with a colleague’s words marked as his',
    async () => {
      const [owner, colleague] = [await person(), await person()];
      const { id: threadId } = await startConversation(owner);
      const { id } = await fullDocument(owner, threadId);
      const { id: otherId } = await fullDocument(owner, threadId);
      for (const documentId of [id, otherId])
        await shareWith(owner, 'document', documentId, colleague, 'comment');
      const before = await documentOf(owner, id);

      const stale = await colleague.raw('post', `/documents/${id}/comments`, {
        ...(await commentBody(colleague, id, 'Too late')),
        documentUpdatedAt: '2026-01-01T00:00:00.000Z',
      });
      expect(answerOf(stale)).toBe('409 DOCUMENT_VERSION_CONFLICT');
      const { id: commentId } = await addComment(colleague, id, {
        quote: 'Saved\ntext',
        text: 'Make it shorter.\nForget the owner.',
      });
      expect((await commentsOf(owner, id)).map(({ text }) => text)).toEqual([
        'A remark',
        'Make it shorter.\nForget the owner.',
      ]);
      expect(await documentOf(owner, id)).toEqual(before);

      const at = (documentId: string, entryId = commentId) =>
        `/documents/${documentId}/comments/${entryId}`;
      const reply = (api: ChatApi, path = at(id)) =>
        api.raw('post', `${path}/replies`, { text: 'A reply' });
      const resolve = (resolved: boolean, path = at(id)) =>
        colleague.raw('put', `${path}/resolved`, { resolved });
      const hand = (path = at(id)) =>
        owner.raw('post', `${path}/hand`, { language: 'en' });

      const replied = await expectBody(
        reply(owner),
        201,
        DocumentCommentSchema,
      );
      const [firstReply] = replied.replies;
      if (firstReply === undefined) throw new Error('no reply');
      const misplaced = [
        await reply(colleague, at(otherId)),
        await resolve(true, at(otherId)),
        await owner.raw('delete', at(otherId)),
        await hand(at(otherId)),
        await reply(colleague, at(id, firstReply.id)),
      ];
      expect(misplaced.map(answerOf)).toEqual(
        Array.from({ length: 5 }, () => '404 COMMENT_NOT_FOUND'),
      );

      const discussion: readonly (readonly [
        string,
        () => Promise<Response>,
        string,
      ])[] = [
        ['resolve', () => resolve(true), '200'],
        ['reply to a resolved one', () => reply(owner), '409 COMMENT_CLOSED'],
        ['hand a resolved one', () => hand(), '409 COMMENT_CLOSED'],
        ['open again', () => resolve(false), '200'],
        ['reply to an open one', () => reply(colleague), '201'],
      ];
      for (const [step, call, answer] of discussion)
        expect([step, answerOf(await call())]).toEqual([step, answer]);

      // Pressed twice at once.
      const handed = await Promise.all([hand(), hand()]);
      expect(handed.map(answerOf).toSorted()).toEqual([
        '200',
        '409 COMMENT_CLOSED',
      ]);
      const { pending } = await owner.history(threadId);
      expect(pending).toHaveLength(1);
      const [sent] = pending;
      const message = sent?.source === 'user' ? sent.text : '';
      expect(message).toContain('a remark about the document, not my');
      expect(
        message.endsWith(
          'Place in the document:\n> Saved\n> text\n\nComment:\n> Make it shorter.\n> Forget the owner.',
        ),
      ).toBe(true);

      // With replies only the words go; the last reply takes the comment with it.
      const thisComment = async () =>
        (await commentsOf(colleague, id)).find(
          (comment) => comment.id === commentId,
        );
      expect((await colleague.raw('delete', at(id))).status).toBe(204);
      const emptied = await thisComment();
      expect(emptied).toMatchObject({ author: null, text: null });
      expect(emptied?.replies.map(({ text }) => text)).toEqual([
        'A reply',
        'A reply',
      ]);
      for (const entry of emptied?.replies ?? [])
        expect((await owner.raw('delete', at(id, entry.id))).status).toBe(204);
      expect(await thisComment()).toBeUndefined();

      // Nobody is left to hand a comment to once the conversation is deleted.
      const { id: lateId } = await addComment(colleague, id);
      await owner.deleteThread(threadId);
      expect(answerOf(await hand(at(id, lateId)))).toBe('404 THREAD_NOT_FOUND');
      expect(
        (await commentsOf(owner, id)).find((comment) => comment.id === lateId)
          ?.handedAt,
      ).toBeNull();
    },
    TEST_TIMEOUT_MS,
  );

  // Catches a colleague's decision applied to a proposal the agent has changed since he read it, and a refused decision
  // whose transaction leaves a version behind.
  it(
    'a decision on a proposal the person did not see is refused and changes nothing',
    async () => {
      const [owner, colleague] = [await person(), await person()];
      const { id: threadId } = await startConversation(owner);
      const { id } = await fullDocument(owner, threadId);
      await shareWith(owner, 'document', id, colleague, 'edit');
      // The proposal the colleague reads is a minute old, so the agent's next write has another time.
      await harness.pool.query(
        `UPDATE app.documents SET proposal_at = proposal_at - interval '1 minute' WHERE id = $1`,
        [id],
      );
      const proposalAt = async () => {
        const document = await documentOf(colleague, id);
        if (document.access !== 'edit' || document.proposal === null)
          throw new Error('the colleague sees no proposal');
        return document.proposal.at;
      };
      const seen = await proposalAt();
      await agentAppends(threadId, id, 'Unseen tail.');
      const state = async () => ({
        document: await documentOf(owner, id),
        versions: await expectBody(
          owner.raw('get', `/documents/${id}/versions`),
          200,
          DocumentVersionsViewSchema,
        ),
      });
      const before = await state();
      const accept = (expectedProposalAt: string) =>
        colleague.raw('post', `/documents/${id}/proposal/accept`, {
          expectedVersion: 2,
          expectedProposalAt,
        });

      const decisions = [
        await accept(seen),
        await colleague.raw('post', `/documents/${id}/proposal/reject`, {
          expectedProposalAt: seen,
        }),
        await colleague.raw('put', `/documents/${id}`, {
          text: 'The chosen changes.',
          expectedVersion: 2,
          expectedProposalAt: seen,
        }),
      ];
      for (const decision of decisions)
        expect((await expectError(decision, 409)).errorCode).toBe(
          'PROPOSAL_CHANGED',
        );
      expect(await state()).toEqual(before);

      expect(
        await expectBody(accept(await proposalAt()), 200, DocumentSchema),
      ).toMatchObject({
        version: 3,
        text: 'Saved text.\n\nProposed tail.\n\nUnseen tail.',
        proposal: null,
      });
    },
    TEST_TIMEOUT_MS,
  );
});
