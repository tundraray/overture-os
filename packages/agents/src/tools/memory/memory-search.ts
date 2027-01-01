import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import { rememberSecret, type Logger } from '@overture-os/common';
import {
  parseSettingsValue,
  SEARCH_MEMORY_TOOL,
  type VectorStoreKind,
} from '@overture-os/contracts';
import {
  MemoriesRepository,
  MemoryVectorsRepository,
  SettingsRepository,
  type SearchableMemoryRow,
} from '@overture-os/db';

import {
  AgentsEmbeddings,
  EMBEDDING_BATCH_SIZE,
  type EmbedRequest,
} from '../../model';
import { MASK_SECRETS } from '../../shared';
import { done, type MemoryTarget, type OutsideAgentTool } from '../tool';

import { indexLine, NO_MEMORY, visibleMemories } from './memory-tools';
import { QdrantError, QdrantVectors } from './qdrant-vectors';
import type { VectorOperation, VectorStore } from './vector-store';

/** The most lines a search answers. */
const SEARCH_LIMIT = 10;

/** The most characters of a record that go into its vector: keeps the text inside the embedding model's window. */
const VECTOR_TEXT_MAX = 2000;

const NOTHING_FOUND = 'No memory records found.';

const SEARCH_UNAVAILABLE =
  'Memory search is unavailable now. Work from your memory index.';

/** Whether a record needs a vector: the store does not name it on the search's model, or names another version. */
function needsVector(
  record: { readonly id: string; readonly version: number },
  storedVersions: ReadonlyMap<string, number>,
): boolean {
  return storedVersions.get(record.id) !== record.version;
}

/** The text a record's vector is computed from: its description and text, cut. */
function vectorText(record: SearchableMemoryRow): string {
  const cut = `${record.description}\n${record.text}`.slice(0, VECTOR_TEXT_MAX);
  // A cut through a pair of code units leaves half a character, which a provider may refuse.
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

export interface MemorySearchRequest {
  readonly query: string;
  /** Whose memory the run sees. */
  readonly memory: MemoryTarget;
  /** The owner of the embeddings' ledger rows; `null` — the platform pays. */
  readonly payerId: string | null;
  /** The run's task, the task of the ledger rows. */
  readonly taskId: string;
  /** The step's stop: it ends the requests; the vectors saved before it stay. */
  readonly signal: AbortSignal;
  /** The call's logger with its identifiers. */
  readonly logger: Logger;
}

/** How a search ended, with what its log record counts. */
type SearchOutcome = (
  | { readonly outcome: 'found'; readonly lines: readonly string[] }
  | { readonly outcome: 'nothing' }
  | {
      readonly outcome: 'unavailable';
      readonly reason: string;
      /** Who refused: the embeddings service, or Qdrant with the status of its answer. */
      readonly refusedBy:
        | { readonly source: 'embeddings' }
        | { readonly source: 'store'; readonly status: number | null };
    }
) & {
  readonly model: string | null;
  /** The vectors computed and saved by this search. */
  readonly computed: number;
};

/** The vector store of one search: which one the administrator chose and its operations. */
interface SearchStore {
  readonly kind: VectorStoreKind;
  readonly vectors: VectorStore;
  /** The address of Qdrant without its path; `null` on Postgres. */
  readonly host: string | null;
}

/**
 * Memory search by meaning. Postgres decides what a run may get: the search reads the
 * records visible to the run and works with their ids only, so an id the vector store names outside that set never
 * reaches the model. A record's vector is derived data, computed here when the store has none for the record's
 * current version on the search's model, and saved at once, outside the step's commit. The vectors are kept in the
 * store the administrator chose, Postgres or Qdrant, read once per search. A refusal of the embeddings service or
 * of Qdrant is the answer "search is unavailable", not a failure of the call; a database error stays a failure.
 */
@Injectable()
export class MemorySearch {
  constructor(
    @Inject(MemoriesRepository)
    private readonly memoryRows: Pick<MemoriesRepository, 'searchable'>,
    @Inject(SettingsRepository)
    private readonly settingsRows: Pick<SettingsRepository, 'read'>,
    @Inject(MemoryVectorsRepository)
    private readonly postgresVectors: VectorStore,
    @Inject(QdrantVectors)
    private readonly qdrantVectors: Pick<QdrantVectors, 'connect'>,
    @Inject(AgentsEmbeddings)
    private readonly embeddings: Pick<AgentsEmbeddings, 'embed'>,
    @Inject(MASK_SECRETS)
    private readonly maskSecrets: (text: string) => string,
  ) {}

  /** The text of the answer: the lines of the closest records, "nothing found" or "search is unavailable". */
  async search(request: MemorySearchRequest): Promise<string> {
    const startedAt = Date.now();
    const store = await this.store(request);

    const records = await this.memoryRows.searchable(
      visibleMemories(request.memory),
    );

    const finished = (
      outcome: SearchOutcome['outcome'],
      counted: { model: string | null; computed: number; found: number },
    ) => ({
      outcome,
      store: store.kind,
      ...counted,
      visible: records.length,
      durationMs: Date.now() - startedAt,
    });

    const result: SearchOutcome =
      records.length === 0
        ? { outcome: 'nothing', model: null, computed: 0 }
        : await this.searchIn(records, store.vectors, request);

    const fields = finished(result.outcome, {
      model: result.model,
      computed: result.computed,
      found: result.outcome === 'found' ? result.lines.length : 0,
    });

    if (result.outcome === 'unavailable') {
      request.logger.warn('memory search finished', {
        ...fields,
        ...result.refusedBy,
        reason: result.reason,
        ...(result.refusedBy.source === 'store' ? { host: store.host } : {}),
      });

      return SEARCH_UNAVAILABLE;
    }

    request.logger.info('memory search finished', fields);
    return result.outcome === 'found' ? result.lines.join('\n') : NOTHING_FOUND;
  }

  /**
   * The store the administrator chose, read once per search. The Qdrant key goes to the secret memory of the
   * process at once; the address and the key reach Qdrant's code from here.
   */
  private async store({
    signal,
    logger,
  }: MemorySearchRequest): Promise<SearchStore> {
    const { store, qdrant } = parseSettingsValue(
      'vector_store_settings',
      (await this.settingsRows.read('vector_store_settings')).value,
    );

    // The saved key stays in the value while Postgres is chosen: it is remembered on every read.
    if (typeof qdrant?.apiKey === 'string') rememberSecret(qdrant.apiKey);
    if (store === 'postgres') {
      return { kind: 'postgres', vectors: this.postgresVectors, host: null };
    }
    if (qdrant === null) {
      throw new Error('The Qdrant store is chosen without its address');
    }

    const { url, apiKey } = qdrant;
    const host = new URL(url).origin;
    return {
      kind: 'qdrant',
      host,
      vectors: this.qdrantVectors.connect({
        url,
        apiKey,
        signal,
        created: ({ name, dimensions }) =>
          logger.info('vector collection created', {
            collection: name,
            dimensions,
            host,
          }),
      }),
    };
  }

  /** The search among the visible records: the question's vector, the missing vectors, the closest records. */
  private async searchIn(
    records: readonly SearchableMemoryRow[],
    vectors: VectorStore,
    request: MemorySearchRequest,
  ): Promise<SearchOutcome> {
    const embed = (
      texts: readonly string[],
      inputType: EmbedRequest['inputType'],
    ) =>
      this.embeddings.embed({
        texts,
        inputType,
        ownerId: request.payerId,
        taskId: request.taskId,
        signal: request.signal,
        logger: request.logger,
      });

    const asked = await embed([this.maskSecrets(request.query)], 'query');
    if (asked.kind === 'unavailable') {
      return unavailable(asked.model, asked.reason, 0);
    }

    const [question] = asked.vectors;
    if (question === undefined) {
      throw new Error('The embeddings service answered no vector');
    }

    // The model that answered the question is the model of the whole search.
    const operation: VectorOperation = {
      model: asked.model,
      dimensions: asked.dimensions,
    };

    const memoryIds = records.map((record) => record.id);
    // The vectors computed and saved so far: a refusal of the store still reports them.
    let computed = 0;

    try {
      const storedVersions = new Map(
        (await vectors.stored(operation, memoryIds)).map((stored) => [
          stored.memoryId,
          stored.version,
        ]),
      );

      const stale = records.filter((record) =>
        needsVector(record, storedVersions),
      );

      // One call of the service per batch: each answered batch is saved before the next is asked for.
      for (let start = 0; start < stale.length; start += EMBEDDING_BATCH_SIZE) {
        const batch = stale.slice(start, start + EMBEDDING_BATCH_SIZE);
        const answered = await embed(batch.map(vectorText), 'document');
        if (answered.kind === 'unavailable') {
          return unavailable(operation.model, answered.reason, computed);
        }
        if (answered.model !== operation.model) {
          return unavailable(operation.model, 'model_changed', computed);
        }

        await vectors.upsert(
          operation,
          batch.flatMap((record, index) => {
            const embedding = answered.vectors[index];
            return embedding === undefined
              ? []
              : [
                  {
                    memoryId: record.id,
                    version: record.version,
                    embedding: [...embedding],
                  },
                ];
          }),
        );

        computed += batch.length;
      }

      const nearest = await vectors.nearest(operation, {
        memoryIds,
        vector: question,
        limit: SEARCH_LIMIT,
      });

      const byId = new Map(records.map((record) => [record.id, record]));

      const lines = nearest.flatMap(({ memoryId }) => {
        const record = byId.get(memoryId);
        return record === undefined ? [] : [indexLine(record)];
      });

      return lines.length === 0
        ? { outcome: 'nothing', model: operation.model, computed }
        : { outcome: 'found', lines, model: operation.model, computed };
    } catch (error) {
      // Only a refusal of Qdrant is an answer; any other error fails the call.
      if (!(error instanceof QdrantError)) throw error;

      return {
        outcome: 'unavailable',
        reason: error.reason,
        refusedBy: { source: 'store', status: error.status },
        model: operation.model,
        computed,
      };
    }
  }
}

function unavailable(
  model: string | null,
  reason: string,
  computed: number,
): SearchOutcome {
  return {
    outcome: 'unavailable',
    reason,
    refusedBy: { source: 'embeddings' },
    model,
    computed,
  };
}

const SearchArgsSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .describe('What to look for, in your own words.'),
});

type SearchArgs = z.infer<typeof SearchArgsSchema>;

const SEARCH_DESCRIPTION =
  'Find memory records by meaning. Give a question or a phrase about the fact you need. Returns the index lines ' +
  '("scope: description") of the closest records, most similar first, at most 10, including records that did not ' +
  'fit your memory index. Read a found record with read_memory. If the answer says that search is unavailable, ' +
  'work from your memory index.';

/**
 * `search_memory`: runs outside the step's commit, since it calls the embeddings service, and only reads. Whose
 * memory it searches comes from `ToolCaller.memory`, never from the arguments; every answer of the search is a
 * finished call, and the log names the length of the question only.
 */
export function createSearchMemoryTool(deps: {
  readonly search: Pick<MemorySearch, 'search'>;
}): OutsideAgentTool<SearchArgs> {
  return {
    name: SEARCH_MEMORY_TOOL,
    description: SEARCH_DESCRIPTION,
    argsSchema: SearchArgsSchema,
    mode: 'outside',
    readOnly: true,
    loggedArgs: ({ query }) => ({ queryLength: query.length }),
    async execute({ args, caller, signal, logger }) {
      if (caller.memory === null) return NO_MEMORY;

      const text = await deps.search.search({
        query: args.query,
        memory: caller.memory,
        payerId: caller.payerId,
        taskId: caller.agentId,
        signal,
        logger,
      });

      return done(text);
    },
  };
}
