import type { Logger } from '@overture-os/common';
import type { VectorStoreSettings } from '@overture-os/contracts';
import type { SearchableMemoryRow } from '@overture-os/db';
import type { Clock } from '@overture-os/runtime';

import { AgentsEmbeddings } from '../../model/embeddings/embeddings';
import type { EmbeddingVerdict } from '../../shared/access-gate';
import {
  createProviderRegistryDouble,
  createScriptedEmbeddings,
  createVectorStoreDouble,
} from '../../testing';
import type { MemoryTarget } from '../tool';

import { MemorySearch } from './memory-search';
import { QdrantError } from './qdrant-vectors';

// Catches: a record whose vector is fresh computed again (the spend paid twice), a changed record left with the
// vector of its old version, a failed batch that loses the vectors already paid for or fails the tool call, a search
// with no visible record that still calls the embeddings service, a refusal of Qdrant that fails the tool call,
// the question, a record's text, the Qdrant key or the path of its address in the log.
// The search and the embeddings service are real; the provider client, the gate, the ledger, the settings row and
// both vector stores are doubles.

const QUERY = 'where are the billing failures';

const UNAVAILABLE =
  'Memory search is unavailable now. Work from your memory index.';

const NOTHING = 'No memory records found.';
const THREE_LINES = 'agent: billing logs\nuser: weekly numbers\nagent: deploy';

const QDRANT_KEY = 'qdrant-key-0123456789';

const ON_QDRANT: VectorStoreSettings = {
  store: 'qdrant',
  qdrant: {
    url: 'https://qdrant.example.test/secret-path',
    apiKey: QDRANT_KEY,
  },
};

const model = (name: string): EmbeddingVerdict => ({
  kind: 'allowed',
  model: `gemini/${name}`,
  inputUsdPerMTok: 0.15,
  dimensions: 2,
});

const MEMORY: MemoryTarget = {
  agentId: 'agent-1',
  userId: 'user-1',
  writes: true,
  agentScope: true,
};

function record(
  id: string,
  owner: 'agent' | 'user',
  description: string,
): SearchableMemoryRow {
  return {
    id,
    agentId: owner === 'agent' ? 'agent-1' : null,
    userId: owner === 'user' ? 'user-1' : null,
    description,
    version: 1,
    text: `what is known about ${description}`,
  };
}

const THREE = [
  record('m-deploy', 'agent', 'deploy'),
  record('m-weekly', 'user', 'weekly numbers'),
  record('m-billing', 'agent', 'billing logs'),
];

const MANY = Array.from({ length: 101 }, (_, index) =>
  record(`m-${index}`, 'agent', `fact ${index}`),
);

/** Closeness to the question is arranged by a word of the text. */
function vectorOf(text: string): readonly number[] {
  if (text.includes('billing')) return [1, 0];
  if (text.includes('weekly')) return [0.6, 0.8];

  return [0, 1];
}

function world(initial: readonly SearchableMemoryRow[]) {
  const seam = createScriptedEmbeddings();
  seam.vectorOf = vectorOf;
  const store = createVectorStoreDouble();
  const logged: unknown[] = [];
  const log = (...record: unknown[]) => void logged.push(record);

  const logger: Logger = {
    debug: log,
    info: log,
    warn: log,
    error: log,
    child: () => logger,
  };

  const clock: Clock = {
    now: () => new Date(0),
    setTimer: () => {
      throw new Error('a memory search sets no timer');
    },
  };

  const state = {
    seam,
    store,
    logged,
    records: [...initial],
    verdict: model('small') as EmbeddingVerdict,
    /** The stored choice of the vector store; the default is Postgres. */
    vectorStore: { store: 'postgres', qdrant: null } as VectorStoreSettings,
    /** The provider request, counted from the first, that is rejected; `null` — none. */
    failAt: null as number | null,
    search: () =>
      search.search({
        query: QUERY,
        memory: MEMORY,
        payerId: 'user-1',
        taskId: 'task-1',
        signal: new AbortController().signal,
        logger,
      }),
  };

  const embeddings = new AgentsEmbeddings(
    {
      embed: (request) => {
        seam.failure =
          seam.calls.length + 1 === state.failAt ? { statusCode: 503 } : null;

        return seam.client.embed(request);
      },
    },
    { embedding: async () => state.verdict },
    createProviderRegistryDouble({ gemini: 'ready' }),
    { record: async () => ({ callId: 'model-call', costUsd: 0 }) },
    clock,
  );

  const search = new MemorySearch(
    { searchable: async () => state.records },
    {
      read: async (key) => ({
        key,
        value: state.vectorStore,
        updatedAt: null,
      }),
    },
    store,
    {
      // Qdrant here refuses the key on the first request.
      connect: () => ({
        ...store,
        stored: async () => {
          throw new QdrantError('rejected', 401);
        },
      }),
    },
    embeddings,
    (text) => text,
  );

  return state;
}

interface Row {
  readonly records: readonly SearchableMemoryRow[];
  /** What happens before the search the row checks. */
  readonly before?: (state: ReturnType<typeof world>) => Promise<void>;
  /** The answer; left out where only the spend is checked. */
  readonly text?: string;
  /** Texts per provider request of the checked search, in order. */
  readonly requests: readonly number[];
  /** `<record id> v<version> <model>` of chosen records in the store after the search. */
  readonly stored?: readonly string[];
  readonly storedCount: number;
}

describe('memory search computes a vector once and answers a refusal instead of failing', () => {
  it.each<[string, Row]>([
    [
      'the first search on an empty store computes the question and every record, closest first',
      {
        records: THREE,
        text: THREE_LINES,
        requests: [1, 3],
        stored: ['m-billing v1 gemini/small'],
        storedCount: 3,
      },
    ],
    [
      'the same search again computes the question only',
      {
        records: THREE,
        before: async (state) => void (await state.search()),
        text: THREE_LINES,
        requests: [1],
        storedCount: 3,
      },
    ],
    [
      'after a record changed, the question and that record',
      {
        records: THREE,
        before: async (state) => {
          await state.search();
          state.records[0] = { ...THREE[0]!, version: 2 };
        },
        text: THREE_LINES,
        requests: [1, 1],
        stored: ['m-deploy v2 gemini/small', 'm-billing v1 gemini/small'],
        storedCount: 3,
      },
    ],
    [
      'after the embedding model changed, every record again',
      {
        records: THREE,
        before: async (state) => {
          await state.search();
          state.verdict = model('large');
        },
        text: THREE_LINES,
        requests: [1, 3],
        stored: ['m-billing v1 gemini/large'],
        storedCount: 3,
      },
    ],
    [
      'a rejected second batch answers unavailable and keeps the vectors of the first',
      {
        records: MANY,
        before: async (state) => {
          state.failAt = 3;
        },
        text: UNAVAILABLE,
        requests: [1, 100, 1],
        storedCount: 100,
      },
    ],
    [
      'the search after a rejected batch computes only what is left',
      {
        records: MANY,
        before: async (state) => {
          state.failAt = 3;
          await state.search();
          state.failAt = null;
        },
        requests: [1, 1],
        storedCount: 101,
      },
    ],
    [
      'no embedding model chosen answers unavailable without a request',
      {
        records: THREE,
        before: async (state) => {
          state.verdict = { kind: 'refused', reason: 'model_not_configured' };
        },
        text: UNAVAILABLE,
        requests: [],
        storedCount: 0,
      },
    ],
    [
      'a refusal of the chosen Qdrant answers unavailable after the question alone',
      {
        records: THREE,
        before: async (state) => {
          state.vectorStore = ON_QDRANT;
        },
        text: UNAVAILABLE,
        requests: [1],
        storedCount: 0,
      },
    ],
    [
      'no visible record answers nothing found without a request',
      { records: [], text: NOTHING, requests: [], storedCount: 0 },
    ],
  ])('%s', async (_, row) => {
    const state = world(row.records);
    await row.before?.(state);
    const requestsBefore = state.seam.calls.length;

    const text = await state.search();

    if (row.text !== undefined) expect(text).toBe(row.text);

    expect(
      state.seam.calls.slice(requestsBefore).map((call) => call.texts.length),
    ).toEqual(row.requests);

    expect(state.store.rows.size).toBe(row.storedCount);

    for (const line of row.stored ?? []) {
      const [id = ''] = line.split(' ');
      const stored = state.store.rows.get(id);
      expect(`${id} v${stored?.version} ${stored?.model}`).toBe(line);
    }

    const logs = JSON.stringify(state.logged);
    expect(logs).not.toContain('billing');
    expect(logs).not.toContain('what is known');
    expect(logs).not.toContain(QDRANT_KEY);
    expect(logs).not.toContain('secret-path');
  });
});
