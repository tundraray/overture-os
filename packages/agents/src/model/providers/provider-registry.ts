import {
  type LogFields,
  type Logger,
  rememberSecret,
  createSecretMasker,
} from '@overture-os/common';
import {
  type CreateModelProviderBody,
  MODEL_PROVIDER_CHECK_MESSAGE_MAX_LENGTH,
  type ModelProviderCheck,
  type ModelProviderKind,
  ModelProviderKindSchema,
  type ModelProviderView,
  type UpdateModelProviderBody,
  ModelProviderErrorCode,
} from '@overture-os/contracts';
import {
  ModelProvidersRepository,
  Db,
  type ModelProviderRow,
} from '@overture-os/db';
import { Inject, Injectable } from '@nestjs/common';

import { AGENTS_LOGGER } from '../../agents.tokens';
import { PROVIDER_KINDS } from './provider-kinds';
import {
  type ProviderReadiness,
  providerReadiness,
  providerState,
} from './provider-readiness';
import { providerAdapter } from './adapters';
import {
  type ListedModel,
  newestFirst,
  type ProviderModelView,
} from './model-list';

export type { ProviderModelView } from './model-list';

/** Stands in for the key in the before/after: `AuditLog` writes `secret_changed` for its field name. */
const SECRET_MARK = 'changed';

/** A provider as the registry shows it; the controller adds `catalogModels` from `AccessService`. */
export type ProviderRegistryView = Omit<ModelProviderView, 'catalogModels'>;

/** The provider as an audit entry keeps it: no key value, only the mark of a key set, replaced or removed. */
export interface ModelProviderAuditState {
  readonly name: string;
  readonly kind: ModelProviderKind;
  readonly baseUrl: string | null;
  readonly enabled: boolean;
  readonly apiKey?: typeof SECRET_MARK;
}

/** A registry write: the provider as the admin now sees it, and the before/after for `admin_change`. */
export interface ModelProviderWrite {
  readonly view: ProviderRegistryView;
  readonly before: ModelProviderAuditState | null;
  readonly after: ModelProviderAuditState;
}

export interface ModelProviderRemoval {
  readonly before: ModelProviderAuditState;
  readonly after: null;
}

/** A model list load as the registry gives it; the controller adds `inCatalogue` to each model. */
export type RegistryModelsLoad =
  | { readonly result: 'works'; readonly models: ProviderModelView[] }
  | CheckRefusal;

/** Removal of a provider with the number of its catalogue models, read by the controller (AC-01.3). */
export interface ModelProviderRemove {
  readonly name: string;
  readonly catalogModels: number;
}

/** What one request to the provider needs, read from its row on every call (KD-1). */
export interface ProviderConnection {
  readonly name: string;
  readonly kind: ModelProviderKind;
  /** The set address or the kind's default. */
  readonly baseUrl: string;
  readonly apiKey: string | null;
  readonly enabled: boolean;
}

function kindOf(row: ModelProviderRow): ModelProviderKind {
  return ModelProviderKindSchema.parse(row.kind);
}

/** Every key the process reads is in the secret memory from that moment (Invariant 2). */
function remembered<T extends ModelProviderRow | undefined>(row: T): T {
  const key = row?.apiKey;
  if (typeof key === 'string') rememberSecret(key);
  return row;
}

function connectionOf(row: ModelProviderRow): ProviderConnection {
  const kind = kindOf(row);
  return {
    name: row.name,
    kind,
    baseUrl: row.baseUrl ?? PROVIDER_KINDS[kind].defaultBaseUrl,
    apiKey: row.apiKey,
    enabled: row.enabled,
  };
}

/** The provider for the admin: whether a key is set and its last four characters, never its value (DC-2). */
function viewOf(row: ModelProviderRow): ProviderRegistryView {
  const connection = connectionOf(row);
  return {
    name: row.name,
    kind: connection.kind,
    baseUrl: row.baseUrl,
    effectiveBaseUrl: connection.baseUrl,
    enabled: row.enabled,
    apiKeySet: row.apiKey !== null,
    apiKeyLast4: row.apiKey === null ? null : row.apiKey.slice(-4),
    keyRequired: PROVIDER_KINDS[connection.kind].keyRequired,
    servesEmbeddings: PROVIDER_KINDS[connection.kind].embeddings,
    state: providerState(connection),
  };
}

function auditStateOf(
  row: ModelProviderRow,
  keyChanged: boolean,
): ModelProviderAuditState {
  return {
    name: row.name,
    kind: kindOf(row),
    baseUrl: row.baseUrl,
    enabled: row.enabled,
    ...(keyChanged ? { apiKey: SECRET_MARK } : {}),
  };
}

/**
 * The model provider registry for the controllers of `apps/api` and the package's own calls (ADR-0019,
 * design-core.md, Contract). The key is write-only: no result carries its value, and a
 * key read or accepted goes to the secret memory before any log (KD-7). The registry writes no audit.
 */
@Injectable()
export class AgentsProviders {
  private readonly logger: Logger;

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(ModelProvidersRepository)
    private readonly providerRows: ModelProvidersRepository,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.providers' });
  }

  async list(): Promise<ProviderRegistryView[]> {
    const rows = await this.providerRows.list();
    return rows.map((row) => viewOf(remembered(row)));
  }

  async get(name: string): Promise<ProviderRegistryView> {
    return viewOf(await this.rowOf(name));
  }

  /** The provider is created enabled. */
  create(input: CreateModelProviderBody): Promise<ModelProviderWrite> {
    if (input.apiKey !== undefined) rememberSecret(input.apiKey);
    const fields = {
      provider: input.name,
      kind: input.kind,
      changed: Object.keys(input),
    };
    return this.logged('model provider creation', fields, async () => {
      const row = remembered(
        await this.providerRows.insert({
          name: input.name,
          kind: input.kind,
          baseUrl: input.baseUrl ?? null,
          apiKey: input.apiKey ?? null,
        }),
      );
      if (row === undefined) throw providerNameTaken(input.name);
      return {
        view: viewOf(row),
        before: null,
        after: auditStateOf(row, row.apiKey !== null),
      };
    });
  }

  /** `baseUrl: null` — the kind's default address; `apiKey: null` — remove the key. */
  update(
    name: string,
    patch: UpdateModelProviderBody,
  ): Promise<ModelProviderWrite> {
    if (typeof patch.apiKey === 'string') rememberSecret(patch.apiKey);
    const fields = { provider: name, changed: Object.keys(patch) };
    return this.logged(
      'model provider update',
      fields,
      async () => {
        const change = await this.db.transaction(async () =>
          this.providerRows.update(name, patch),
        );
        if (change === undefined) throw providerNotFound(name);
        const keyChanged = patch.apiKey !== undefined;
        return {
          view: viewOf(remembered(change.after)),
          before: auditStateOf(remembered(change.before), keyChanged),
          after: auditStateOf(change.after, keyChanged),
        };
      },
      (write) => ({ kind: write.after.kind }),
    );
  }

  /** Refused with `MODEL_PROVIDER_HAS_MODELS` while the catalogue has models of the provider (Invariant 5). */
  remove({
    name,
    catalogModels,
  }: ModelProviderRemove): Promise<ModelProviderRemoval> {
    return this.logged(
      'model provider removal',
      { provider: name, catalogModels },
      async () => {
        if (catalogModels > 0) throw providerHasModels(name, catalogModels);
        const row = remembered(await this.providerRows.delete(name));
        if (row === undefined) throw providerNotFound(name);
        return { before: auditStateOf(row, false), after: null };
      },
      (removal) => ({ kind: removal.before.kind }),
    );
  }

  /** The kind of each named provider, `null` when it is not registered, in one query. */
  async kindsOf(
    names: readonly string[],
  ): Promise<ReadonlyMap<string, ModelProviderKind | null>> {
    const rows = await this.providerRows.findMany(names);
    const byName = new Map(
      rows.map((row) => [row.name, kindOf(remembered(row))]),
    );
    return new Map(names.map((name) => [name, byName.get(name) ?? null]));
  }

  /** Readiness of each named provider, in one query. */
  async readiness(
    names: readonly string[],
  ): Promise<ReadonlyMap<string, ProviderReadiness>> {
    const rows = await this.providerRows.findMany(names);
    const byName = new Map(
      rows.map((row) => [row.name, connectionOf(remembered(row))]),
    );
    return new Map(
      names.map((name) => [name, providerReadiness(byName.get(name) ?? null)]),
    );
  }

  /** The provider's connection with its key, or `null` when it is not registered. */
  async connection(name: string): Promise<ProviderConnection | null> {
    const row = remembered(await this.providerRows.find(name));
    return row === undefined ? null : connectionOf(row);
  }

  /** One request with the stored address and key; no ledger row, no audit (FR-15). */
  check(name: string): Promise<ModelProviderCheck> {
    return this.logged(
      'model provider check',
      { provider: name },
      async () => checkProvider(connectionOf(await this.rowOf(name))),
      (check) => ({ result: check.result, message: check.message }),
    );
  }

  /**
   * The provider's model list with the stored address and key, all pages under the check's one timeout; nothing
   * is stored (model-catalogue KD-2, AC-01.6). One log record: provider, result, number of models, duration.
   */
  loadModels(name: string): Promise<RegistryModelsLoad> {
    return this.logged(
      'model provider models load',
      { provider: name },
      async () => loadProviderModels(connectionOf(await this.rowOf(name))),
      (load) => ({
        result: load.result,
        models: load.result === 'works' ? load.models.length : 0,
      }),
    );
  }

  private async rowOf(name: string): Promise<ModelProviderRow> {
    const row = remembered(await this.providerRows.find(name));
    if (row === undefined) throw providerNotFound(name);
    return row;
  }

  /** Runs a write or a check with one log record of its outcome and duration; values of the input stay out. */
  private async logged<T>(
    operation: string,
    fields: LogFields,
    work: () => Promise<T>,
    describe: (result: T) => LogFields = () => ({}),
  ): Promise<T> {
    const startedAt = performance.now();
    const durationMs = () => Math.round(performance.now() - startedAt);
    try {
      const result = await work();
      this.logger.info(`${operation} done`, {
        ...fields,
        ...describe(result),
        outcome: 'done',
        durationMs: durationMs(),
      });
      return result;
    } catch (error) {
      if (error instanceof ModelProviderError) {
        this.logger.warn(`${operation} refused`, {
          ...fields,
          outcome: error.code,
          count: error.count,
          durationMs: durationMs(),
        });
      } else {
        this.logger.error(`${operation} failed`, {
          ...fields,
          durationMs: durationMs(),
          error,
        });
      }
      throw error;
    }
  }
}

/** No answer within this time is «the address is unreachable» (DC-12). */
const CHECK_TIMEOUT_MS = 10_000;

const UNAUTHORIZED = 401;
const FORBIDDEN = 403;

export type CheckFetch = (url: string, init: RequestInit) => Promise<Response>;

interface ProviderCheckOptions {
  readonly fetch?: CheckFetch;
  readonly timeoutMs?: number;
}

/** A failed check or model list load: what went wrong and the provider's text through the secret mask. */
export interface CheckRefusal {
  readonly result: 'key_rejected' | 'unreachable';
  readonly message: string;
}

/** The message of a failed check: masked by the secret memory, cut to the contract's bound. */
function checkMessage(text: string): string {
  return createSecretMasker([])(text).slice(
    0,
    MODEL_PROVIDER_CHECK_MESSAGE_MAX_LENGTH,
  );
}

/** A provider's non-2xx answer: 401 and 403 — the key is refused, any other status — the address does not work. */
async function refusalOf(response: Response): Promise<CheckRefusal> {
  const body = await response.text();
  return {
    result:
      response.status === UNAUTHORIZED || response.status === FORBIDDEN
        ? 'key_rejected'
        : 'unreachable',
    message: checkMessage(`${response.status} ${body}`),
  };
}

/** A network error or the timeout. */
function unreachableOf(error: unknown): CheckRefusal {
  return {
    result: 'unreachable',
    message: checkMessage(
      error instanceof Error ? error.message : String(error),
    ),
  };
}

/**
 * Checks the connection with one request of its kind on the stored address and key (FR-15, AC-15.1): 2xx is
 * `works`, 401 and 403 `key_rejected`; any other status, a network error or no answer in 10 seconds is
 * `unreachable`. It writes neither a ledger row nor an audit entry, and logs nothing — the request headers
 * carry the key; the caller logs the result.
 */
export async function checkProvider(
  connection: ProviderConnection,
  {
    fetch = globalThis.fetch,
    timeoutMs = CHECK_TIMEOUT_MS,
  }: ProviderCheckOptions = {},
): Promise<ModelProviderCheck> {
  const request = providerAdapter(connection.kind).checkRequest(connection);
  try {
    const response = await fetch(request.url, {
      method: 'GET',
      headers: request.headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    return response.ok
      ? { result: 'works', message: null }
      : await refusalOf(response);
  } catch (error) {
    return unreachableOf(error);
  }
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Loads the provider's model list (model-catalogue KD-2, Flow 1): the check's request with the page parameters of
 * the kind, page after page while the provider gives a cursor, all under one timeout of the check (NFR-02). A
 * refusal, a network error and the timeout are laid out as by `checkProvider`; a 2xx body that is not a model list
 * of the kind is `unreachable`. Newest first when the provider dates its models. It logs nothing: the requests
 * carry the key.
 */
export async function loadProviderModels(
  connection: ProviderConnection,
  {
    fetch = globalThis.fetch,
    timeoutMs = CHECK_TIMEOUT_MS,
  }: ProviderCheckOptions = {},
): Promise<RegistryModelsLoad> {
  const adapter = providerAdapter(connection.kind);
  const signal = AbortSignal.timeout(timeoutMs);
  const listed: ListedModel[] = [];
  let cursor: string | null = null;
  try {
    do {
      const request = adapter.modelsPageRequest(connection, cursor);
      const response = await fetch(request.url, {
        method: 'GET',
        headers: request.headers,
        signal,
      });
      if (!response.ok) return await refusalOf(response);
      const page = adapter.readModelsPage(
        parsedJson(await response.text()),
        connection.name,
      );
      if (page === null) {
        return {
          result: 'unreachable',
          message: `${response.status} the answer is not a list of models`,
        };
      }
      listed.push(...page.models);
      cursor = page.next;
    } while (cursor !== null);
  } catch (error) {
    return unreachableOf(error);
  }
  return { result: 'works', models: newestFirst(listed) };
}

/**
 * An expected refusal of a registry operation (design-core.md, Error handling); the controller maps `code`
 * to its status and passes `count` of `MODEL_PROVIDER_HAS_MODELS` to the body.
 */
export class ModelProviderError extends Error {
  override readonly name = 'ModelProviderError';

  constructor(
    readonly code: ModelProviderErrorCode,
    message: string,
    /** The provider's models in the catalogue, for `MODEL_PROVIDER_HAS_MODELS`. */
    readonly count?: number,
  ) {
    super(message);
  }
}

function providerNotFound(name: string): ModelProviderError {
  return new ModelProviderError(
    ModelProviderErrorCode.MODEL_PROVIDER_NOT_FOUND,
    `Model provider ${name} is not registered`,
  );
}

function providerNameTaken(name: string): ModelProviderError {
  return new ModelProviderError(
    ModelProviderErrorCode.MODEL_PROVIDER_NAME_TAKEN,
    `Model provider name ${name} is taken`,
  );
}

function providerHasModels(name: string, count: number): ModelProviderError {
  return new ModelProviderError(
    ModelProviderErrorCode.MODEL_PROVIDER_HAS_MODELS,
    `Model provider ${name} has ${count} models in the catalogue`,
    count,
  );
}
