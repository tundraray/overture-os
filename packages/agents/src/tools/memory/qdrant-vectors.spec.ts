import {
  QdrantError,
  QdrantVectors,
  type QdrantCollection,
} from './qdrant-vectors';

// Catches: a refusal of Qdrant laid out under the wrong reason, a request that waits for a silent Qdrant without a
// timeout, the key or the address inside the error, a vector of another embedding model named as fresh, a missing
// collection that is not created. The network is the global `fetch`, stubbed per test.

const ADDRESS = 'https://qdrant.example.test:6333/base';
const KEY = 'qdrant-key-0123456789';
const OPERATION = { model: 'gemini/small', dimensions: 2 };

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const realTimeout = AbortSignal.timeout.bind(AbortSignal);

function storeOver(fetch: Fetch, created: QdrantCollection[] = []) {
  vi.stubGlobal('fetch', fetch);
  return new QdrantVectors().connect({
    url: ADDRESS,
    apiKey: KEY,
    signal: new AbortController().signal,
    created: (collection) => void created.push(collection),
  });
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status });

/** Never answers; ends when the request's signal does, as `fetch` does. */
const silent: Fetch = (_, init) =>
  new Promise((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
  });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a refusal of Qdrant is an error with its reason and without a secret', () => {
  it.each<[string, Fetch, QdrantError['reason'], number | null]>([
    [
      'the key is refused',
      async () => json({ status: { error: `bad key ${KEY}` } }, 401),
      'rejected',
      401,
    ],
    [
      'the connection fails',
      async () => {
        throw new TypeError('fetch failed', {
          cause: new Error(`connect ECONNREFUSED ${ADDRESS}`),
        });
      },
      'unreachable',
      null,
    ],
    ['no answer within the timeout', silent, 'timeout', null],
    [
      'the body has another shape',
      async () => json({ result: 'yes' }),
      'bad_answer',
      200,
    ],
    [
      'the body is not JSON',
      async () => new Response('<html>gateway</html>', { status: 200 }),
      'bad_answer',
      200,
    ],
    [
      'another status',
      async () => json({ status: { error: 'overloaded' } }, 503),
      'bad_answer',
      503,
    ],
  ])('%s', async (_, fetch, reason, status) => {
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation(() => realTimeout(5));

    const error: unknown = await storeOver(fetch)
      .stored(OPERATION, ['a'])
      .catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(QdrantError);
    expect(error).toMatchObject({ reason, status });
    expect(timeout).toHaveBeenCalledWith(10_000);
    const shown = `${String(error)} ${JSON.stringify(error)} ${(error as Error).stack}`;
    expect(shown).not.toContain(KEY);
    expect(shown).not.toContain('qdrant.example.test');
  });
});

it('creates the missing collection once and names only the records with a vector on the model of the search', async () => {
  const requests: string[] = [];
  const created: QdrantCollection[] = [];

  const store = storeOver(async (url, init) => {
    requests.push(
      typeof init.body === 'string'
        ? `${init.method} ${url} ${init.body}`
        : `${init.method} ${url}`,
    );

    expect(new Headers(init.headers).get('api-key')).toBe(KEY);
    if (url.endsWith('/exists')) return json({ result: { exists: false } });
    if (url.endsWith('/points')) {
      return json({
        result: [
          { id: 'a', payload: { version: 3, model: 'gemini/small' } },
          { id: 'b', payload: { version: 1, model: 'gemini/large' } },
        ],
      });
    }

    return json({ result: true });
  }, created);

  const stored = await store.stored(OPERATION, ['a', 'b', 'c']);

  await store.upsert(OPERATION, [
    { memoryId: 'c', version: 1, embedding: [0, 1] },
  ]);

  expect(stored).toEqual([{ memoryId: 'a', version: 3 }]);
  expect(created).toEqual([{ name: 'overture_memory_2', dimensions: 2 }]);

  expect(requests).toEqual([
    `GET ${ADDRESS}/collections/overture_memory_2/exists`,
    `PUT ${ADDRESS}/collections/overture_memory_2 {"vectors":{"size":2,"distance":"Cosine"}}`,
    `POST ${ADDRESS}/collections/overture_memory_2/points {"ids":["a","b","c"],"with_payload":true,"with_vector":false}`,
    `PUT ${ADDRESS}/collections/overture_memory_2/points?wait=true {"points":[{"id":"c","vector":[0,1],"payload":{"version":1,"model":"gemini/small"}}]}`,
  ]);
});
