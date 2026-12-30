import { Inject, Injectable } from '@nestjs/common';

import { maskSecrets, rememberSecret, type Logger } from '@overture-os/common';
import {
  MODEL_PROVIDER_CHECK_MESSAGE_MAX_LENGTH,
  modelProvider,
  ModelProviderErrorCode,
  ModelProviderKindSchema,
  providerRefusalReason,
  type CreateModelProviderBody,
  type ModelProviderCheck,
  type ModelProviderKind,
  type ModelProviderView,
  type ProviderReadiness,
  type ProviderRefusalReason,
  type UpdateModelProviderBody,
} from '@overture-os/contracts';
import {
  Db,
  ModelProvidersRepository,
  type ModelProviderRow,
} from '@overture-os/db';

import { SECRET_MARK } from '../../access-gate';
import { AGENTS_LOGGER } from '../../agents.tokens';

import { providerAdapter } from './adapters';
import {
  newestFirst,
  type ListedModel,
  type ProviderModelView,
} from './model-list';
import { PROVIDER_KINDS } from './provider-kinds';
import { providerReadiness, providerState } from './provider-readiness';

export type { ProviderModelView } from './model-list';

/** A provider as the registry shows it; the admin service adds `catalogModels` from the catalogue. */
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

/** What one request to the provider needs, read from its row on every call (KD-1). */
export interface ProviderConnection {
  readonly name: string;
  readonly kind: ModelProviderKind;
  /** The set address or the kind's default. */
  readonly baseUrl: string;
  readonly apiKey: string | null;
  readonly enabled: boolean;
}

/** The connection of a ready provider, else why it refuses a call (KD-2). */
export type ReadyConnection =
  | { readonly kind: 'ready'; readonly connection: ProviderConnection }
  | { readonly kind: 'refused'; readonly reason: ProviderRefusalReason };

/** The connection as a call takes it: `null` — the provider is not registered. */
export function readyConnectionOf(
  connection: ProviderConnection | null,
): ReadyConnection {
  if (connection === null)
    return { kind: 'refused', reason: 'provider_missing' };
  const reason = providerRefusalReason(providerState(connection));
  return reason === null
    ? { kind: 'ready', connection }
    : { kind: 'refused', reason };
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

  /** The provider is created enabled. */
  async create(input: CreateModelProviderBody): Promise<ModelProviderWrite> {
    if (input.apiKey !== undefined) rememberSecret(input.apiKey);
    const fields = {
      provider: input.name,
      kind: input.kind,
      changed: Object.keys(input),
    };
    const startedAt = Date.now();
    const row = remembered(
      await this.providerRows.insert({
        name: input.name,
        kind: input.kind,
        baseUrl: input.baseUrl ?? null,
        apiKey: input.apiKey ?? null,
      }),
    );
    if (row === undefined) throw providerNameTaken(input.name);
    this.logger.info('model provider creation done', {
      ...fields,
      outcome: 'done',
      durationMs: Date.now() - startedAt,
    });
    return {
      view: viewOf(row),
      before: null,
      after: auditStateOf(row, row.apiKey !== null),
    };
  }

  /** `baseUrl: null` — the kind's default address; `apiKey: null` — remove the key. */
  async update(
    name: string,
    patch: UpdateModelProviderBody,
  ): Promise<ModelProviderWrite> {
    if (typeof patch.apiKey === 'string') rememberSecret(patch.apiKey);
    const fields = { provider: name, changed: Object.keys(patch) };
    const startedAt = Date.now();
    const change = await this.db.transaction(async () =>
      this.providerRows.update(name, patch),
    );
    if (change === undefined) throw providerNotFound(name);
    const keyChanged = patch.apiKey !== undefined;
    const write = {
      view: viewOf(remembered(change.after)),
      before: auditStateOf(remembered(change.before), keyChanged),
      after: auditStateOf(change.after, keyChanged),
    };
    this.logger.info('model provider update done', {
      ...fields,
      kind: write.after.kind,
      outcome: 'done',
      durationMs: Date.now() - startedAt,
    });
    return write;
  }

  /** The caller refuses a provider that still has catalogue models (Invariant 5). */
  async remove(name: string): Promise<ModelProviderRemoval> {
    const startedAt = Date.now();
    const row = remembered(await this.providerRows.delete(name));
    if (row === undefined) throw providerNotFound(name);
    const removal = { before: auditStateOf(row, false), after: null };
    this.logger.info('model provider removal done', {
      provider: name,
      kind: removal.before.kind,
      outcome: 'done',
      durationMs: Date.now() - startedAt,
    });
    return removal;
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

  /** The connection of the model's provider with its key when the provider is ready, else why it refuses the call. */
  async readyConnection(model: string): Promise<ReadyConnection> {
    const row = remembered(await this.providerRows.find(modelProvider(model)));
    return readyConnectionOf(row === undefined ? null : connectionOf(row));
  }

  /** One request with the stored address and key; no ledger row, no audit (FR-15). */
  async check(name: string): Promise<ModelProviderCheck> {
    const startedAt = Date.now();
    const check = await checkProvider(connectionOf(await this.rowOf(name)));
    this.logger.info('model provider check done', {
      provider: name,
      result: check.result,
      message: check.message,
      outcome: 'done',
      durationMs: Date.now() - startedAt,
    });
    return check;
  }

  /**
   * The provider's model list with the stored address and key, all pages under the check's one timeout; nothing
   * is stored (model-catalogue KD-2, AC-01.6). One log record: provider, result, number of models, duration.
   */
  async loadModels(name: string): Promise<RegistryModelsLoad> {
    const startedAt = Date.now();
    const load = await loadProviderModels(connectionOf(await this.rowOf(name)));
    this.logger.info('model provider models load done', {
      provider: name,
      result: load.result,
      models: load.result === 'works' ? load.models.length : 0,
      outcome: 'done',
      durationMs: Date.now() - startedAt,
    });
    return load;
  }

  private async rowOf(name: string): Promise<ModelProviderRow> {
    const row = remembered(await this.providerRows.find(name));
    if (row === undefined) throw providerNotFound(name);
    return row;
  }
}

/** No answer within this time is «the address is unreachable» (DC-12). */
const CHECK_TIMEOUT_MS = 10_000;

const UNAUTHORIZED = 401;
const FORBIDDEN = 403;

/** A failed check or model list load: what went wrong and the provider's text through the secret mask. */
export interface CheckRefusal {
  readonly result: 'key_rejected' | 'unreachable';
  readonly message: string;
}

/** The message of a failed check: masked by the secret memory, cut to the contract's bound. */
function checkMessage(text: string): string {
  return maskSecrets(text).slice(0, MODEL_PROVIDER_CHECK_MESSAGE_MAX_LENGTH);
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
): Promise<ModelProviderCheck> {
  const request = providerAdapter(connection.kind).checkRequest(connection);
  try {
    const response = await fetch(request.url, {
      method: 'GET',
      headers: request.headers,
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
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
): Promise<RegistryModelsLoad> {
  const adapter = providerAdapter(connection.kind);
  const signal = AbortSignal.timeout(CHECK_TIMEOUT_MS);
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

/** An expected refusal of a registry operation (design-core.md, Error handling); the admin service maps `code` to its status. */
export class ModelProviderError extends Error {
  override readonly name = 'ModelProviderError';

  constructor(
    readonly code: ModelProviderErrorCode,
    message: string,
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
