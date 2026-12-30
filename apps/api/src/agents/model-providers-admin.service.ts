import { HttpException, Inject, Injectable } from '@nestjs/common';

import {
  AgentsProviders,
  ModelProviderError,
  type ModelProviderAuditState,
  type ProviderRegistryView,
} from '@overture-os/agents';
import {
  ModelProviderErrorCode,
  type CreateModelProviderBody,
  type ModelProviderCheck,
  type ModelProviderView,
  type ProviderModelsLoad,
  type UpdateModelProviderBody,
} from '@overture-os/contracts';
import { ModelsRepository } from '@overture-os/db';

import { AuditLog } from '../audit/audit-log';
import { apiError } from '../common/api-error';

/** HTTP status of each refusal of `AgentsProviders` (design-core.md of model-providers, Error handling). */
const STATUS_OF: Record<ModelProviderErrorCode, number> = {
  MODEL_PROVIDER_NOT_FOUND: 404,
  MODEL_PROVIDER_NAME_TAKEN: 409,
  MODEL_PROVIDER_HAS_MODELS: 409,
};

/**
 * Runs an `AgentsProviders` operation and answers its `ModelProviderError` with its status, body
 * `ApiErrorSchema`. Any other error leaves as it came.
 */
async function providerAnswer<T>(operation: Promise<T>): Promise<T> {
  try {
    return await operation;
  } catch (error) {
    if (!(error instanceof ModelProviderError)) throw error;
    throw apiError(STATUS_OF[error.code], error.code, error.message);
  }
}

/** 409 `MODEL_PROVIDER_HAS_MODELS` with the number of the provider's catalogue models in `count` (AC-01.3). */
function providerHasModels(name: string, count: number): HttpException {
  const code = ModelProviderErrorCode.MODEL_PROVIDER_HAS_MODELS;
  const answer = apiError(
    STATUS_OF[code],
    code,
    `Model provider ${name} has ${count} models in the catalogue`,
  );
  return new HttpException(
    { ...(answer.getResponse() as object), count },
    answer.getStatus(),
  );
}

/** The provider with the number of its models among `catalogue`, the catalogue rows of the providers asked. */
function withCatalogModels(
  view: ProviderRegistryView,
  catalogue: readonly { provider: string }[],
): ModelProviderView {
  return {
    ...view,
    catalogModels: catalogue.filter((row) => row.provider === view.name).length,
  };
}

const MODEL_PROVIDER_OBJECT_TYPE = 'model_provider';

/**
 * The `admin_change` record of a registry write, made after it (ADR-0014, ADR-0019): the before and after samples carry no
 * key value — a set, replaced or removed key is the mark `changed` in `apiKey`, which `AuditLog` writes as
 * `secret_changed`.
 */
async function recordProviderChange(
  auditLog: AuditLog,
  {
    actor,
    provider,
    change,
  }: {
    readonly actor: string;
    readonly provider: string;
    readonly change: {
      readonly before: ModelProviderAuditState | null;
      readonly after: ModelProviderAuditState | null;
    };
  },
): Promise<void> {
  await auditLog.record({
    kind: 'admin_change',
    actor,
    objectType: MODEL_PROVIDER_OBJECT_TYPE,
    objectId: provider,
    before: change.before === null ? null : { ...change.before },
    after: change.after === null ? null : { ...change.after },
    outcome: 'ok',
  });
}

/**
 * The model provider registry for an administrator (design-core.md of model-providers, Contract
 * Definitions). Every write goes through `AgentsProviders` and is audited after it as `admin_change` on
 * `model_provider`; no answer carries a key value, only `apiKeySet` and `apiKeyLast4` (DC-2). The provider's
 * catalogue models are read here from `ModelsRepository` (KD-1): the registry does not read the catalogue.
 */
@Injectable()
export class ModelProvidersAdminService {
  constructor(
    @Inject(AgentsProviders) private readonly providers: AgentsProviders,
    private readonly catalogue: ModelsRepository,
    private readonly auditLog: AuditLog,
  ) {}

  /** The providers by name. */
  async list(): Promise<ModelProviderView[]> {
    const views = await this.providers.list();
    const catalogue = await this.catalogue.idsOfProviders(
      views.map((view) => view.name),
    );
    return views.map((view) => withCatalogModels(view, catalogue));
  }

  /** The provider enabled; 409 MODEL_PROVIDER_NAME_TAKEN. */
  async create(
    actor: string,
    body: CreateModelProviderBody,
  ): Promise<ModelProviderView> {
    const write = await providerAnswer(this.providers.create(body));
    await recordProviderChange(this.auditLog, {
      actor,
      provider: body.name,
      change: write,
    });
    return withCatalogModels(
      write.view,
      await this.catalogue.idsOfProviders([body.name]),
    );
  }

  /** `baseUrl: null` — the kind's default address, `apiKey: null` — remove the key. 404 MODEL_PROVIDER_NOT_FOUND. */
  async update(
    actor: string,
    name: string,
    body: UpdateModelProviderBody,
  ): Promise<ModelProviderView> {
    const write = await providerAnswer(this.providers.update(name, body));
    await recordProviderChange(this.auditLog, {
      actor,
      provider: name,
      change: write,
    });
    return withCatalogModels(
      write.view,
      await this.catalogue.idsOfProviders([name]),
    );
  }

  /** 409 MODEL_PROVIDER_HAS_MODELS with `count` while the catalogue has its models (AC-01.3); 404. */
  async remove(actor: string, name: string): Promise<void> {
    const { length: catalogModels } = await this.catalogue.idsOfProviders([
      name,
    ]);
    if (catalogModels > 0) throw providerHasModels(name, catalogModels);
    const removal = await providerAnswer(this.providers.remove(name));
    await recordProviderChange(this.auditLog, {
      actor,
      provider: name,
      change: removal,
    });
  }

  /** One request with the stored address and key, no model call (FR-15): no ledger row, no audit. 404. */
  check(name: string): Promise<ModelProviderCheck> {
    return providerAnswer(this.providers.check(name));
  }

  /**
   * The provider's model list with the stored address and key, each model marked `inCatalogue` (model-catalogue
   * KD-2, Flow 1). Nothing is written, neither a row nor an audit entry; a refusal of the provider comes in
   * `result`. 404 MODEL_PROVIDER_NOT_FOUND.
   */
  async models(name: string): Promise<ProviderModelsLoad> {
    const load = await providerAnswer(this.providers.loadModels(name));
    if (load.result !== 'works') return load;
    const catalogue = new Set(
      (await this.catalogue.idsOfProviders([name])).map((row) => row.id),
    );
    return {
      result: 'works',
      models: load.models.map((model) => ({
        ...model,
        inCatalogue: catalogue.has(model.id),
      })),
    };
  }
}
