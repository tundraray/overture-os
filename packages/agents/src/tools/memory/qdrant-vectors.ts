import { Injectable } from '@nestjs/common';
import { z } from 'zod';

import type { VectorStore } from './vector-store';

/** No answer of Qdrant within this time is a refusal. */
const REQUEST_TIMEOUT_MS = 10_000;

const UNAUTHORIZED = 401;
const FORBIDDEN = 403;

/** Why Qdrant did not serve a request. */
export type QdrantRefusal =
  'timeout' | 'unreachable' | 'rejected' | 'bad_answer';

/**
 * A refusal of Qdrant: the reason and the status of its answer, `null` when there was none. It carries no
 * address, no key and no text of the answer.
 */
export class QdrantError extends Error {
  constructor(
    readonly reason: QdrantRefusal,
    readonly status: number | null,
  ) {
    super(`Qdrant did not serve the request: ${reason}`);
    this.name = 'QdrantError';
  }
}

/** A collection Qdrant holds the vectors of one length in. */
export interface QdrantCollection {
  readonly name: string;
  readonly dimensions: number;
}

/** The Qdrant of one search. */
export interface QdrantConnection {
  /** The address of the Qdrant API. */
  readonly url: string;
  readonly apiKey: string | null;
  /** The step's stop: it ends the requests. */
  readonly signal: AbortSignal;
  /** Called when the search created the collection it did not find. */
  readonly created: (collection: QdrantCollection) => void;
}

const ExistsSchema = z.object({
  result: z.object({ exists: z.boolean() }),
});
const PointsSchema = z.object({
  result: z.array(
    z.object({
      id: z.string(),
      payload: z.object({ version: z.number().int(), model: z.string() }),
    }),
  ),
});
const NearestSchema = z.object({
  result: z.object({ points: z.array(z.object({ id: z.string() })) }),
});
/** An answer whose body the store does not read. */
const AnySchema = z.unknown();

interface QdrantRequest<Answer> {
  readonly method: 'GET' | 'PUT' | 'POST';
  /** The path under the address of the API. */
  readonly path: string;
  readonly body?: unknown;
  readonly answer: z.ZodType<Answer>;
}

/**
 * One request to Qdrant: the key in its header, no retry. A refusal, a network error, the timeout and a body of
 * another shape are a `QdrantError`; the step's stop is the stop's own error. It logs nothing — the caller does.
 */
async function send<Answer>(
  { url, apiKey, signal }: QdrantConnection,
  request: QdrantRequest<Answer>,
): Promise<Answer> {
  let answered: { ok: boolean; status: number; text: string };
  try {
    const response = await fetch(`${url.replace(/\/+$/, '')}${request.path}`, {
      method: request.method,
      headers: {
        'content-type': 'application/json',
        ...(apiKey === null ? {} : { 'api-key': apiKey }),
      },
      ...(request.body === undefined
        ? {}
        : { body: JSON.stringify(request.body) }),
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ]),
    });
    answered = {
      ok: response.ok,
      status: response.status,
      text: await response.text(),
    };
  } catch (error) {
    signal.throwIfAborted();
    throw new QdrantError(
      error instanceof Error && error.name === 'TimeoutError'
        ? 'timeout'
        : 'unreachable',
      null,
    );
  }
  const { ok, status, text } = answered;
  if (status === UNAUTHORIZED || status === FORBIDDEN)
    throw new QdrantError('rejected', status);
  if (!ok) throw new QdrantError('bad_answer', status);
  const answer = request.answer.safeParse(parsedJson(text));
  if (!answer.success) throw new QdrantError('bad_answer', status);
  return answer.data;
}

/** The body as JSON; a body that is not JSON fits no answer. */
function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * The vector store kept in Qdrant, the only code that calls it (derived-vector-index.md, outbound-call.md).
 * A collection holds the vectors of one length; a point is a memory record: its id, its vector, and in the payload
 * the version and the embedding model the vector was computed for — no text, description or owner.
 */
@Injectable()
export class QdrantVectors {
  /**
   * The store of one search. Its first operation asks whether the collection of the operation's vector length
   * exists and creates it when it does not.
   */
  connect(connection: QdrantConnection): VectorStore {
    let ensured: Promise<string> | undefined;
    /** The collection of the search's vectors, checked once: a search has one vector length. */
    const collectionOf = (dimensions: number): Promise<string> =>
      (ensured ??= ensureCollection(connection, dimensions));
    return {
      async stored({ model, dimensions }, memoryIds) {
        const collection = await collectionOf(dimensions);
        const { result } = await send(connection, {
          method: 'POST',
          path: `/collections/${collection}/points`,
          body: { ids: memoryIds, with_payload: true, with_vector: false },
          answer: PointsSchema,
        });
        return result
          .filter((point) => point.payload.model === model)
          .map((point) => ({
            memoryId: point.id,
            version: point.payload.version,
          }));
      },
      async upsert({ model, dimensions }, vectors) {
        const collection = await collectionOf(dimensions);
        await send(connection, {
          method: 'PUT',
          path: `/collections/${collection}/points?wait=true`,
          body: {
            points: vectors.map(({ memoryId, version, embedding }) => ({
              id: memoryId,
              vector: embedding,
              payload: { version, model },
            })),
          },
          answer: AnySchema,
        });
      },
      async nearest({ dimensions }, { memoryIds, vector, limit }) {
        const collection = await collectionOf(dimensions);
        const { result } = await send(connection, {
          method: 'POST',
          path: `/collections/${collection}/points/query`,
          body: {
            query: vector,
            filter: { must: [{ has_id: memoryIds }] },
            limit,
          },
          answer: NearestSchema,
        });
        return result.points.map((point) => ({ memoryId: point.id }));
      },
    };
  }
}

/** The name of the collection of vectors of this length, created when Qdrant does not have it. */
async function ensureCollection(
  connection: QdrantConnection,
  dimensions: number,
): Promise<string> {
  const name = `overture_memory_${dimensions}`;
  const { result } = await send(connection, {
    method: 'GET',
    path: `/collections/${name}/exists`,
    answer: ExistsSchema,
  });
  if (result.exists) return name;
  await send(connection, {
    method: 'PUT',
    path: `/collections/${name}`,
    body: { vectors: { size: dimensions, distance: 'Cosine' } },
    answer: AnySchema,
  });
  connection.created({ name, dimensions });
  return name;
}
