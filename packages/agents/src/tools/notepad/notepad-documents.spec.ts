import type { Logger } from '@overture-os/common';
import { DOCUMENT_MAX_CHARS } from '@overture-os/contracts';
import type {
  DocumentsRepository,
  NewDocumentVersionRow,
  StoredDocumentRow,
} from '@overture-os/db';
import { describe, expect, it } from 'vitest';

import { type DocumentEdit, NotepadDocuments } from './notepad-documents';

// document-coediting / server - UNIT. Design Doc: docs/features/document-coediting/design-server.md KD-1, KD-2, KD-4,
// KD-5, Flows 1 and 2, Invariants 1 and 4; plan Phases 1 and 2 Proof Obligations (the version rule).
// Catches: a write that changes the text without a new version, a version with the wrong author or kind, a refusal
// (stale read or version, edit over the limit, revert of the current or a missing version) that leaves a version or
// moves the pointer, a revert that brings back the wrong text or number, an employee's version with an author (it
// would not count as the employee's first edit, KD-2).

const RUN = 'run-conversation';
const CREATOR = 'deep-agent-conversation';
const WRITER = 'subagent-conversation';

type Version = Required<
  Pick<NewDocumentVersionRow, 'version' | 'kind' | 'text' | 'authorId'>
> & { revertedFrom?: number };

/** Rows of one document in memory: the row's pointer and `updated_at`, and its versions. */
function documentStore() {
  let clock = 1_000;
  const row = {
    id: 7,
    currentVersion: null as number | null,
    updatedAt: new Date(0),
  };
  const versions: Version[] = [];
  const rows = {
    async insert() {
      row.updatedAt = new Date(clock++);
      return { id: row.id, title: 'Report' };
    },
    async insertVersion(version: NewDocumentVersionRow) {
      if (versions.some((taken) => taken.version === version.version))
        return false;
      versions.push({
        version: version.version,
        kind: version.kind,
        text: version.text,
        authorId: version.authorId ?? null,
        ...(version.revertedFrom == null
          ? {}
          : { revertedFrom: version.revertedFrom }),
      });
      return true;
    },
    async version(_id: number, number: number) {
      return versions.find((version) => version.version === number);
    },
    async markChanged() {
      row.updatedAt = new Date(clock++);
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
  const read = (): StoredDocumentRow => {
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
    };
  };
  return { rows: rows as unknown as DocumentsRepository, row, versions, read };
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
  const documents = new NotepadDocuments(store.rows, loggerDouble());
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

/** The agent's write `Intro. Body.` as version 2. */
const agentWrote = ({ documents, read }: CreatedDocument) =>
  documents.writeByAgent(read(), append(' Body.'), WRITER);

const AGENT_VERSIONS = [
  { version: 1, kind: 'created', text: 'Intro.', authorId: CREATOR },
  { version: 2, kind: 'changed', text: 'Intro. Body.', authorId: WRITER },
];

describe('NotepadDocuments: versions of a write (KD-1, KD-2, KD-4, Flows 1 and 2)', () => {
  it.each([
    {
      case: 'create — version 1 created, its author the creator',
      act: async () => undefined,
      outcome: undefined,
      versions: [
        { version: 1, kind: 'created', text: 'Intro.', authorId: CREATOR },
      ],
      pointer: 1,
    },
    {
      case: 'a write — version 2 changed, its author the writing agent',
      act: async ({
        documents,
        read,
      }: Awaited<ReturnType<typeof createdDocument>>) =>
        documents.writeByAgent(read(), append(' Body.'), WRITER),
      outcome: { kind: 'written', text: 'Intro. Body.' },
      versions: [
        { version: 1, kind: 'created', text: 'Intro.', authorId: CREATOR },
        { version: 2, kind: 'changed', text: 'Intro. Body.', authorId: WRITER },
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
        await documents.writeByAgent(read(), append(' First.'), CREATOR);
        return documents.writeByAgent(stale, append(' Second.'), WRITER);
      },
      outcome: { kind: 'stale' },
      versions: [
        { version: 1, kind: 'created', text: 'Intro.', authorId: CREATOR },
        {
          version: 2,
          kind: 'changed',
          text: 'Intro. First.',
          authorId: CREATOR,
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
        { version: 1, kind: 'created', text: 'Intro.', authorId: CREATOR },
      ],
      pointer: 1,
    },
    {
      case: 'the employee saves from the current version — version 2 changed without an author',
      act: async ({ documents, read }: CreatedDocument) =>
        documents.saveByEmployee(read(), 'Edited.', 1),
      outcome: { kind: 'written', version: 2 },
      versions: [
        { version: 1, kind: 'created', text: 'Intro.', authorId: CREATOR },
        { version: 2, kind: 'changed', text: 'Edited.', authorId: null },
      ],
      pointer: 2,
    },
    {
      case: 'the employee saves from a version that is no longer current — changed, nothing written',
      act: async (document: CreatedDocument) => {
        const seen = document.read();
        await agentWrote(document);
        return document.documents.saveByEmployee(seen, 'Edited.', 1);
      },
      outcome: { kind: 'changed' },
      versions: AGENT_VERSIONS,
      pointer: 2,
    },
    {
      case: 'the employee reverts version 1 — version 3 reverted with its text and number, without an author',
      act: async (document: CreatedDocument) => {
        await agentWrote(document);
        return document.documents.revertByEmployee(document.read(), {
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
          revertedFrom: 1,
        },
      ],
      pointer: 3,
    },
    {
      case: 'the employee reverts from a version that is no longer current — changed, nothing written',
      act: async (document: CreatedDocument) => {
        await agentWrote(document);
        return document.documents.revertByEmployee(document.read(), {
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
      case: `the employee reverts ${which} — refused, nothing written`,
      act: async (document: CreatedDocument) => {
        await agentWrote(document);
        return document.documents.revertByEmployee(document.read(), {
          version,
          expectedVersion: 2,
        });
      },
      outcome: { kind: 'invalid_source' },
      versions: AGENT_VERSIONS,
      pointer: 2,
    })),
  ])('$case', async ({ act, outcome, versions, pointer }) => {
    const document = await createdDocument();
    const touchedAt = document.row.updatedAt.getTime();

    const result = await act(document);

    if (outcome !== undefined) expect(result).toMatchObject(outcome);
    expect(document.versions).toEqual(versions);
    expect(document.row.currentVersion).toBe(pointer);
    // Every write that lands moves `updated_at`; a refusal leaves it.
    expect(document.row.updatedAt.getTime() > touchedAt).toBe(
      versions.length > 1,
    );
  });
});
