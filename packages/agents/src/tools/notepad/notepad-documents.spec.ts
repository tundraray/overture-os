import { describe, expect, it } from 'vitest';

import type { Logger } from '@overture-os/common';
import { DOCUMENT_MAX_CHARS } from '@overture-os/contracts';
import type {
  DocumentsRepository,
  NewDocumentVersionRow,
  NotepadDocumentRow,
  ShareRow,
  SharesRepository,
} from '@overture-os/db';

import type { DocumentEdit } from './edit-document';
import { NotepadDocuments } from './notepad-documents';

// document-coediting / server - UNIT. Design Doc: docs/features/document-coediting/design-server.md KD-1, KD-2, KD-4,
// KD-5, Flows 1, 2 and 3, Invariants 1 - 4; plan Phases 1, 2 and 3 Proof Obligations (the version and proposal rule).
// Catches: a write that changes the text without a new version, a version with the wrong author or kind, a refusal
// (stale read or version, edit over the limit, revert of the current or a missing version) that leaves a version or
// moves the pointer, a revert that brings back the wrong text or number, a user's version with an author or without the user (it
// would not count as the user's first edit, KD-2), an agent's write after the first edit that changes the saved
// text, a second write that loses the first or moves the base, an accept that loses the agent or the person or goes from a stale
// version, a reject that adds a version, a save that drops the proposal.

const RUN = 'run-conversation';
const CREATOR = 'deep-agent-conversation';
const WRITER = 'subagent-conversation';
const SECOND_WRITER = 'second-subagent-conversation';
const USER = 'user';

type Version = Required<
  Pick<
    NewDocumentVersionRow,
    'version' | 'kind' | 'text' | 'authorId' | 'userId'
  >
> & { revertedFrom?: number };

type Proposal = { text: string; authorId: string; base: number };

/** The times of the first agent's write into the proposal and of the second one's. */
const PROPOSED_AT = '2026-01-01T00:00:01.000Z';
const PROPOSED_AGAIN_AT = '2026-01-01T00:00:02.000Z';

/** Rows of one document in memory: the row's pointer and `updated_at`, and its versions. */
function documentStore() {
  let clock = 1_000;
  const row = {
    id: 7,
    currentVersion: null as number | null,
    updatedAt: new Date(0),
    proposal: null as Proposal | null,
    proposalAt: null as Date | null,
  };
  const versions: Version[] = [];
  const rows = {
    async insert() {
      row.updatedAt = new Date(clock++);
      return { id: row.id, title: 'Report' };
    },
    async insertVersion(version: NewDocumentVersionRow) {
      if (versions.some((taken) => taken.version === version.version))
        throw new Error(`version ${version.version} is taken`);
      versions.push({
        version: version.version,
        kind: version.kind,
        text: version.text,
        authorId: version.authorId ?? null,
        userId: version.userId ?? null,
        ...(version.revertedFrom == null
          ? {}
          : { revertedFrom: version.revertedFrom }),
      });
    },
    async version(_id: number, number: number) {
      return versions.find((version) => version.version === number);
    },
    async touchAtVersion(_id: number, version: number) {
      if (row.currentVersion !== version) return false;
      row.updatedAt = new Date(clock++);
      return true;
    },
    async userEdited() {
      return versions.some((version) => version.authorId === null);
    },
    async propose(change: { text: string; authorId: string; base: number }) {
      row.proposal = {
        text: change.text,
        authorId: change.authorId,
        base: row.proposal?.base ?? change.base,
      };
      row.proposalAt = new Date(
        row.proposalAt === null ? PROPOSED_AT : PROPOSED_AGAIN_AT,
      );
    },
    async proposal() {
      return row.proposal === null
        ? undefined
        : {
            text: row.proposal.text,
            authorId: row.proposal.authorId,
            at: row.proposalAt,
          };
    },
    async clearProposal(_id: number, at: Date) {
      if (row.proposalAt?.getTime() !== at.getTime()) return false;
      row.proposal = null;
      row.proposalAt = null;
      row.updatedAt = new Date(clock++);
      return true;
    },
    async movePointer(change: { expected: number | null; next: number }) {
      if (row.currentVersion !== change.expected) return false;
      row.currentVersion = change.next;
      return true;
    },
    async touch(_id: number, readUpdatedAt: Date) {
      if (row.updatedAt.getTime() !== readUpdatedAt.getTime()) return false;
      row.updatedAt = new Date(clock++);
      return true;
    },
  };
  /** What a tool reads before it writes: the row and the saved text of its current version. */
  const read = (): NotepadDocumentRow & { userId: string } => {
    const current = versions.find(
      (version) => version.version === row.currentVersion,
    )!;
    return {
      id: row.id,
      conversationId: RUN,
      title: 'Report',
      description: 'The result',
      report: true,
      updatedAt: row.updatedAt,
      version: current.version,
      text: current.text,
      proposalText: row.proposal?.text ?? null,
      userId: USER,
    };
  };
  /** The holders the document is open to. */
  const holders: ShareRow[] = [];
  const shares: Pick<SharesRepository, 'holders'> = {
    holders: async () => holders,
  };
  return {
    rows: rows as unknown as DocumentsRepository,
    row,
    versions,
    read,
    shares,
    holders,
  };
}

function loggerDouble(): Logger {
  const logger: Logger = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    child: () => logger,
  };
  return logger;
}

/** A document created by the deep agent with the text `Intro.` and the service over it. */
async function createdDocument() {
  const store = documentStore();
  const documents = new NotepadDocuments(
    store.rows,
    store.shares,
    loggerDouble(),
  );
  await documents.create({
    conversationId: RUN,
    title: 'Report',
    description: 'The result',
    report: true,
    text: 'Intro.',
    authorId: CREATOR,
  });
  return { ...store, documents };
}

const append = (text: string): DocumentEdit => ({ kind: 'append', text });

type CreatedDocument = Awaited<ReturnType<typeof createdDocument>>;

/** The agent's write `Intro.\n\nBody.` as version 2. */
const agentWrote = ({ documents, read }: CreatedDocument) =>
  documents.writeByAgent(read(), append('Body.'), WRITER);

const AGENT_VERSIONS = [
  {
    version: 1,
    kind: 'created',
    text: 'Intro.',
    authorId: CREATOR,
    userId: null,
  },
  {
    version: 2,
    kind: 'changed',
    text: 'Intro.\n\nBody.',
    authorId: WRITER,
    userId: null,
  },
];

/** The user's first edit `Edited.` as version 2, then the agent's write `Body.` as a proposal on base 2. */
async function proposedOverEdit(document: CreatedDocument) {
  await document.documents.saveByUser(document.read(), {
    text: 'Edited.',
    expectedVersion: 1,
  });
  return agentWrote(document);
}

const EDITED_VERSIONS = [
  {
    version: 1,
    kind: 'created',
    text: 'Intro.',
    authorId: CREATOR,
    userId: null,
  },
  {
    version: 2,
    kind: 'changed',
    text: 'Edited.',
    authorId: null,
    userId: USER,
  },
];

/** The document is opened to a colleague who may only view it, then the agent's write `Body.` is a proposal on base 1. */
async function proposedOverShared(document: CreatedDocument) {
  document.holders.push({
    everyone: false,
    roleId: null,
    userId: 'colleague',
    level: 'view',
  });
  return agentWrote(document);
}

const PROPOSAL = { text: 'Edited.\n\nBody.', authorId: WRITER, base: 2 };

describe('NotepadDocuments: versions of a write (KD-1, KD-2, KD-4, Flows 1 and 2)', () => {
  it.each([
    {
      case: 'a write — version 2 changed, its author the writing agent',
      act: async ({
        documents,
        read,
      }: Awaited<ReturnType<typeof createdDocument>>) =>
        documents.writeByAgent(read(), append('Body.'), WRITER),
      outcome: { kind: 'written', text: 'Intro.\n\nBody.' },
      versions: [
        {
          version: 1,
          kind: 'created',
          text: 'Intro.',
          authorId: CREATOR,
          userId: null,
        },
        {
          version: 2,
          kind: 'changed',
          text: 'Intro.\n\nBody.',
          authorId: WRITER,
          userId: null,
        },
      ],
      pointer: 2,
    },
    {
      case: 'a write over a stale read — refused, nothing written',
      act: async ({
        documents,
        read,
      }: Awaited<ReturnType<typeof createdDocument>>) => {
        const stale = read();
        await documents.writeByAgent(read(), append('First.'), CREATOR);
        return documents.writeByAgent(stale, append('Second.'), WRITER);
      },
      outcome: { kind: 'stale' },
      versions: [
        {
          version: 1,
          kind: 'created',
          text: 'Intro.',
          authorId: CREATOR,
          userId: null,
        },
        {
          version: 2,
          kind: 'changed',
          text: 'Intro.\n\nFirst.',
          authorId: CREATOR,
          userId: null,
        },
      ],
      pointer: 2,
    },
    {
      case: 'an edit over the limit — refused, nothing written',
      act: async ({
        documents,
        read,
      }: Awaited<ReturnType<typeof createdDocument>>) =>
        documents.writeByAgent(
          read(),
          append('x'.repeat(DOCUMENT_MAX_CHARS)),
          WRITER,
        ),
      outcome: { kind: 'refused' },
      versions: [
        {
          version: 1,
          kind: 'created',
          text: 'Intro.',
          authorId: CREATOR,
          userId: null,
        },
      ],
      pointer: 1,
    },
    {
      case: 'the user saves from the current version — version 2 changed without an author',
      act: async ({ documents, read }: CreatedDocument) =>
        documents.saveByUser(read(), {
          text: 'Edited.',
          expectedVersion: 1,
        }),
      outcome: { kind: 'written', version: 2 },
      versions: [
        {
          version: 1,
          kind: 'created',
          text: 'Intro.',
          authorId: CREATOR,
          userId: null,
        },
        {
          version: 2,
          kind: 'changed',
          text: 'Edited.',
          authorId: null,
          userId: USER,
        },
      ],
      pointer: 2,
    },
    {
      case: 'the user saves from a version that is no longer current — changed, nothing written',
      act: async (document: CreatedDocument) => {
        const seen = document.read();
        await agentWrote(document);
        return document.documents.saveByUser(seen, {
          text: 'Edited.',
          expectedVersion: 1,
        });
      },
      outcome: { kind: 'changed' },
      versions: AGENT_VERSIONS,
      pointer: 2,
    },
    {
      case: 'the user reverts version 1 — version 3 reverted with its text and number, without an author',
      act: async (document: CreatedDocument) => {
        await agentWrote(document);
        return document.documents.revertByUser(document.read(), {
          version: 1,
          expectedVersion: 2,
        });
      },
      outcome: { kind: 'written', version: 3 },
      versions: [
        ...AGENT_VERSIONS,
        {
          version: 3,
          kind: 'reverted',
          text: 'Intro.',
          authorId: null,
          userId: USER,
          revertedFrom: 1,
        },
      ],
      pointer: 3,
    },
    {
      case: 'the user reverts from a version that is no longer current — changed, nothing written',
      act: async (document: CreatedDocument) => {
        await agentWrote(document);
        return document.documents.revertByUser(document.read(), {
          version: 1,
          expectedVersion: 1,
        });
      },
      outcome: { kind: 'changed' },
      versions: AGENT_VERSIONS,
      pointer: 2,
    },
    ...[
      { which: 'the current version', version: 2 },
      { which: 'a version the document never had', version: 9 },
    ].map(({ which, version }) => ({
      case: `the user reverts ${which} — refused, nothing written`,
      act: async (document: CreatedDocument) => {
        await agentWrote(document);
        return document.documents.revertByUser(document.read(), {
          version,
          expectedVersion: 2,
        });
      },
      outcome: { kind: 'invalid_source' },
      versions: AGENT_VERSIONS,
      pointer: 2,
    })),
    {
      case: 'an agent writes after the user edited — a proposal on base 2, the saved text and pointer stay',
      act: proposedOverEdit,
      outcome: { kind: 'proposed', text: 'Edited.\n\nBody.' },
      versions: EDITED_VERSIONS,
      pointer: 2,
      proposal: PROPOSAL,
    },
    {
      case: 'an agent writes into a document open to a colleague — a proposal, the saved text and pointer stay',
      act: proposedOverShared,
      outcome: { kind: 'proposed', text: 'Intro.\n\nBody.' },
      versions: AGENT_VERSIONS.slice(0, 1),
      pointer: 1,
      proposal: { text: 'Intro.\n\nBody.', authorId: WRITER, base: 1 },
      locked: true,
    },
    {
      case: 'an agent writes while a proposal waits after the document was closed to colleagues — into the same proposal',
      act: async (document: CreatedDocument) => {
        await proposedOverShared(document);
        document.holders.length = 0;
        return document.documents.writeByAgent(
          document.read(),
          append('More.'),
          SECOND_WRITER,
        );
      },
      outcome: { kind: 'proposed', text: 'Intro.\n\nBody.\n\nMore.' },
      versions: AGENT_VERSIONS.slice(0, 1),
      pointer: 1,
      proposal: {
        text: 'Intro.\n\nBody.\n\nMore.',
        authorId: SECOND_WRITER,
        base: 1,
      },
      locked: true,
    },
    {
      case: 'a second write — over the proposal, its author the new writer, the base kept',
      act: async (document: CreatedDocument) => {
        await proposedOverEdit(document);
        return document.documents.writeByAgent(
          document.read(),
          append('More.'),
          SECOND_WRITER,
        );
      },
      outcome: { kind: 'proposed', text: 'Edited.\n\nBody.\n\nMore.' },
      versions: EDITED_VERSIONS,
      pointer: 2,
      proposal: {
        text: 'Edited.\n\nBody.\n\nMore.',
        authorId: SECOND_WRITER,
        base: 2,
      },
    },
    {
      case: 'the user accepts from the current version — version 3 accepted by the last author, no proposal',
      act: async (document: CreatedDocument) => {
        await proposedOverEdit(document);
        return document.documents.acceptByUser(document.read(), {
          expectedVersion: 2,
          expectedProposalAt: PROPOSED_AT,
        });
      },
      outcome: { kind: 'written', version: 3 },
      versions: [
        ...EDITED_VERSIONS,
        {
          version: 3,
          kind: 'accepted',
          text: 'Edited.\n\nBody.',
          authorId: WRITER,
          userId: USER,
        },
      ],
      pointer: 3,
    },
    {
      case: 'the user accepts from a version that is no longer current — changed, nothing written',
      act: async (document: CreatedDocument) => {
        await proposedOverEdit(document);
        return document.documents.acceptByUser(document.read(), {
          expectedVersion: 1,
          expectedProposalAt: PROPOSED_AT,
        });
      },
      outcome: { kind: 'changed' },
      versions: EDITED_VERSIONS,
      pointer: 2,
      proposal: PROPOSAL,
    },
    ...[
      {
        which: 'accepts',
        act: ({ documents, read }: CreatedDocument) =>
          documents.acceptByUser(read(), {
            expectedVersion: 1,
            expectedProposalAt: PROPOSED_AT,
          }),
        // The proposal is read under the lock taken at the version; `apps/api` rolls the lock's write back.
        locked: true,
      },
      {
        which: 'rejects',
        act: ({ documents, read }: CreatedDocument) =>
          documents.rejectByUser(read(), {
            expectedProposalAt: PROPOSED_AT,
          }),
        locked: false,
      },
    ].map(({ which, act, locked }) => ({
      case: `the user ${which} without a proposal — no proposal, nothing written`,
      act,
      outcome: { kind: 'no_proposal' },
      versions: [
        {
          version: 1,
          kind: 'created',
          text: 'Intro.',
          authorId: CREATOR,
          userId: null,
        },
      ],
      pointer: 1,
      locked,
    })),
    {
      case: 'the user rejects — no proposal, no new version',
      act: async (document: CreatedDocument) => {
        await proposedOverEdit(document);
        return document.documents.rejectByUser(document.read(), {
          expectedProposalAt: PROPOSED_AT,
        });
      },
      outcome: { kind: 'rejected' },
      versions: EDITED_VERSIONS,
      pointer: 2,
    },
    {
      case: 'the user saves over a proposal — the proposal kept, the current version newer than its base',
      act: async (document: CreatedDocument) => {
        await proposedOverEdit(document);
        return document.documents.saveByUser(document.read(), {
          text: 'Edited again.',
          expectedVersion: 2,
        });
      },
      outcome: { kind: 'written', version: 3 },
      versions: [
        ...EDITED_VERSIONS,
        {
          version: 3,
          kind: 'changed',
          text: 'Edited again.',
          authorId: null,
          userId: USER,
        },
      ],
      pointer: 3,
      proposal: PROPOSAL,
    },
    ...[
      {
        which: 'accepts',
        act: ({ documents, read }: CreatedDocument) =>
          documents.acceptByUser(read(), {
            expectedVersion: 2,
            expectedProposalAt: PROPOSED_AT,
          }),
      },
      {
        which: 'saves the chosen changes of',
        act: ({ documents, read }: CreatedDocument) =>
          documents.saveByUser(read(), {
            text: 'Edited.\n\nChosen.',
            expectedVersion: 2,
            expectedProposalAt: PROPOSED_AT,
          }),
      },
      {
        which: 'rejects',
        act: ({ documents, read }: CreatedDocument) =>
          documents.rejectByUser(read(), { expectedProposalAt: PROPOSED_AT }),
      },
    ].map(({ which, act }) => ({
      case: `the user ${which} a proposal an agent changed since — refused, the text and the proposal stay`,
      act: async (document: CreatedDocument) => {
        await proposedOverEdit(document);
        await document.documents.writeByAgent(
          document.read(),
          append('More.'),
          SECOND_WRITER,
        );
        return act(document);
      },
      outcome: { kind: 'proposal_changed' },
      versions: EDITED_VERSIONS,
      pointer: 2,
      proposal: {
        text: 'Edited.\n\nBody.\n\nMore.',
        authorId: SECOND_WRITER,
        base: 2,
      },
    })),
    {
      case: 'the user saves the chosen changes of the proposal he saw — version 3 changed, no proposal',
      act: async (document: CreatedDocument) => {
        await proposedOverEdit(document);
        return document.documents.saveByUser(document.read(), {
          text: 'Edited.\n\nChosen.',
          expectedVersion: 2,
          expectedProposalAt: PROPOSED_AT,
        });
      },
      outcome: { kind: 'written', version: 3 },
      versions: [
        ...EDITED_VERSIONS,
        {
          version: 3,
          kind: 'changed',
          text: 'Edited.\n\nChosen.',
          authorId: null,
          userId: USER,
        },
      ],
      pointer: 3,
    },
  ])('$case', async ({ act, outcome, versions, pointer, ...expected }) => {
    const document = await createdDocument();
    const touchedAt = document.row.updatedAt.getTime();

    const result = await act(document);

    if (outcome !== undefined) expect(result).toMatchObject(outcome);
    expect(document.versions).toEqual(versions);
    expect(document.row.currentVersion).toBe(pointer);
    expect(document.row.proposal).toEqual(
      'proposal' in expected ? expected.proposal : null,
    );
    // Every write that lands moves `updated_at`; a refusal before the user's lock leaves it.
    expect(document.row.updatedAt.getTime() > touchedAt).toBe(
      'locked' in expected ? expected.locked : versions.length > 1,
    );
  });
});
