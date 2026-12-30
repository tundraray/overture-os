import { Inject, Injectable } from '@nestjs/common';

import {
  chainModel,
  type AccessGate,
  type EmbeddingVerdict,
  type ModelVerdict,
  type ToolAccess,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  modelProvider,
  providerRefusalReason,
  type CatalogModel,
  type ChatCatalogModel,
  type ModelChoice,
  type ModelRefusedReason,
  type MyModel,
  type MyModels,
  type ProviderReadiness,
} from '@overture-os/contracts';
import {
  AccessGrantsRepository,
  IdentityRolesRepository,
  ModelsRepository,
} from '@overture-os/db';
import { CLOCK, monthOf, TokenLedger, type Clock } from '@overture-os/runtime';

import { isUuid } from '../common/is-uuid';
import { IdentityDirectory } from '../identity/identity-directory';
import { SettingsService } from '../settings/settings.service';

import {
  allowedCatalogue,
  effectiveAccess,
  type EffectiveAccess,
} from './rules/effective-access';
import { toGrantRow, type GrantRow } from './rules/grant-rows';
import { modelChoiceRefusal } from './rules/model-choice';
import { toCatalogModel, toCatalogModelOrUndefined } from './rules/model-rows';
import {
  embeddingVerdict,
  modelVerdict,
  quotaExhausted,
} from './rules/model-verdict';

/** The readiness of the named providers; given by the controller from `AgentsProviders.readiness`. */
export type ProviderReadinessOf = (
  names: readonly string[],
) => Promise<ReadonlyMap<string, ProviderReadiness>>;

/** A model whose month spend is over the user's quota on it now. */
export interface OverspentModel {
  readonly model: string;
  readonly quotaUsd: number;
  readonly spentUsd: number;
}

/** The settings key of the default models; also the `objectType` of their `admin_change`. */
export const MODEL_DEFAULTS = 'model_defaults';

export function isChatModel(model: CatalogModel): model is ChatCatalogModel {
  return model.purpose === 'chat';
}

/**
 * The access gate (design-access.md, C3 api, KD-1..KD-3; model-providers design-core.md KD-4..KD-6, ADR-0015):
 * answers the agents' checks (`tools`, `model`, `defaultChatModel`, `embedding`, `mayTrainOwnAgents`) and the user's reads ("My
 * access", the model choice). Every answer reads the user (`isActive`), his roles with his rights in one query
 * and — only for a model with a quota — the month's spend, without a cache; the rules are `effectiveAccess` and
 * `modelVerdict` alone. The admin operations are `AccessAdminService`.
 */
@Injectable()
export class AccessService implements AccessGate {
  constructor(
    @Inject(TokenLedger) private readonly ledger: TokenLedger,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly identity: IdentityDirectory,
    private readonly grants: AccessGrantsRepository,
    private readonly roles: IdentityRolesRepository,
    private readonly models: ModelsRepository,
    private readonly settings: SettingsService,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  /**
   * The user's tool rights; `owner_disabled` for a disabled or unknown user. Each tool is answered by
   * the coverage rule over the levels of his roles, "All users" included, and his own (access-levels
   * KD-3, KD-4); a super-administrator is a branch of the rule.
   */
  async tools(ownerId: string): Promise<ToolAccess> {
    const startedAt = Date.now();
    if (!(await this.identity.isActive(ownerId))) {
      this.logger.info('tool access checked', {
        ownerId,
        ownerActive: false,
        durationMs: Date.now() - startedAt,
      });
      return { kind: 'owner_disabled' };
    }
    const { grants, superAdmin } = await this.grantRowsOf(ownerId);
    const access = effectiveAccess(grants);
    // Not a verdict on any tool: the owner is active and this many grants were read; tools are refused one by one.
    this.logger.info('tool access checked', {
      ownerId,
      ownerActive: true,
      superAdmin,
      grantsRead: grants.length,
      durationMs: Date.now() - startedAt,
    });
    return {
      kind: 'allowed',
      allows: (tool) => {
        const { state } = access.tool(tool, superAdmin);
        if (state !== 'available') {
          this.logger.info('tool refused', {
            ownerId,
            server: tool.server,
            tool: tool.tool,
            readOnly: tool.readOnly,
            state,
          });
        }
        return state === 'available';
      },
    };
  }

  /**
   * Whether the user may call the model now, with its price (design-access.md); when the platform pays
   * (`payerId` `null`, a nightly review) only his quota is skipped.
   */
  async model(
    ownerId: string,
    model: string,
    payerId: string | null,
  ): Promise<ModelVerdict> {
    const startedAt = Date.now();
    const platformSpend = payerId === null;
    const month = monthOf(this.clock.now());
    // One after another: inside a caller's transaction (a schedule's start) every read shares one client.
    const active = await this.identity.isActive(ownerId);
    const catalogued = await this.findModel(model);
    const access = await this.accessOf(ownerId);
    const modelAccess = access.model(model);
    const quotaUsd =
      modelAccess.allowed && !platformSpend ? modelAccess.quotaUsd : null;
    const spentUsd =
      active && catalogued !== undefined && quotaUsd !== null
        ? await this.spentOn(ownerId, model, month)
        : 0;
    const verdict = modelVerdict({
      active,
      catalogued,
      access,
      platformSpend,
      spentUsd,
      month,
    });
    this.logger.info('model access checked', {
      ownerId,
      model,
      verdict: verdict.kind === 'allowed' ? 'allowed' : verdict.reason,
      platformSpend,
      spentUsd,
      quotaUsd,
      grantIds: modelAccess.allowed
        ? modelAccess.parts.map((part) => part.grantId)
        : [],
      durationMs: Date.now() - startedAt,
    });
    return verdict;
  }

  /** The id of the default chat model, or `null` while none is chosen (KD-5); read at each call. */
  async defaultChatModel(): Promise<string | null> {
    const { chatModel } = (await this.settings.read(MODEL_DEFAULTS)).value;
    this.logger.info('default chat model read', { model: chatModel });
    return chatModel;
  }

  /**
   * Whether a call of the default embedding model may run (KD-6, `embeddingVerdict`); `null` is the platform's call.
   */
  async embedding(ownerId: string | null): Promise<EmbeddingVerdict> {
    const startedAt = Date.now();
    const [active, model] = await Promise.all([
      ownerId === null ? true : this.identity.isActive(ownerId),
      this.defaultEmbeddingModel(),
    ]);
    if (model !== undefined && model.purpose !== 'embedding')
      throw new Error(`default embedding model ${model.id} is a chat model`);
    const verdict = embeddingVerdict({ active, model });
    this.logger.info('embedding access checked', {
      ownerId,
      model: model?.id ?? null,
      verdict: verdict.kind === 'allowed' ? 'allowed' : verdict.reason,
      durationMs: Date.now() - startedAt,
    });
    return verdict;
  }

  /** The enabled chat models the user's rights allow now, in catalogue order (the trainer's `list_models`). */
  async chatModels(ownerId: string): Promise<readonly ChatCatalogModel[]> {
    const { catalogue } = await this.allowedOf(ownerId);
    return catalogue.filter((model) => model.enabled);
  }

  /** Whether the user may train the agents they own now. */
  async mayTrainOwnAgents(ownerId: string): Promise<boolean> {
    return (await this.identity.rightsOf(ownerId)).trainOwn;
  }

  /**
   * "My access": the chat models allowed to the user now, by name, with the month's spend (DC-9), whether the
   * model may be called now (`unavailableReason`: a disabled model, then its provider's readiness, model-catalogue
   * KD-4) and what it can do; embedding models are never listed (DC-5).
   * `startModel` — the model a new conversation starts on without a choice, by the chain of a start with the model
   * of the `chat` agent's active version (`chatModel`, read by the controller) and no caller (turn-context KD-2).
   */
  async myModels(
    ownerId: string,
    facts: {
      readonly readinessOf: ProviderReadinessOf;
      readonly chatModel: string | null;
    },
  ): Promise<MyModels> {
    const { readinessOf } = facts;
    const startedAt = Date.now();
    const month = monthOf(this.clock.now());
    const { access, catalogue } = await this.allowedOf(ownerId);
    const [spend, readiness] =
      catalogue.length === 0
        ? [new Map<string, number>(), new Map<string, ProviderReadiness>()]
        : await Promise.all([
            this.ledger.monthSpendByModel(ownerId, month),
            readinessOf([...new Set(catalogue.map((model) => model.provider))]),
          ]);
    // A model of a switched-off provider is not offered at all; a missing key still shows with its reason.
    const offered = catalogue.filter(
      (model) => readiness.get(model.provider) !== 'disabled',
    );
    const models = offered.map((model): MyModel => {
      const modelAccess = access.model(model.id);
      const quotaUsd = modelAccess.allowed ? modelAccess.quotaUsd : null;
      const spentUsd = spend.get(model.id) ?? 0;
      const providerReadiness = readiness.get(model.provider);
      if (providerReadiness === undefined)
        throw new Error(`no readiness of provider ${model.provider}`);
      return {
        model: model.id,
        name: model.name,
        unavailableReason: model.enabled
          ? providerRefusalReason(providerReadiness)
          : 'model_disabled',
        spentUsd,
        quotaUsd,
        remainingUsd:
          quotaUsd === null ? null : Math.max(0, quotaUsd - spentUsd),
        exhausted: quotaUsd !== null && quotaExhausted(spentUsd, quotaUsd),
        reasoningLevels: model.reasoningLevels,
        vision: model.vision,
        toolCalling: model.toolCalling,
        contextWindowTokens: model.contextWindowTokens,
        description: model.description,
        main: model.main,
      };
    });
    const startModel = await chainModel({
      versionModel: facts.chatModel,
      callerModel: null,
      defaultChatModel: () => this.defaultChatModel(),
    });
    this.logger.info('my access read', {
      ownerId,
      month,
      models: models.map((model) => model.model),
      unavailable: models.flatMap((model) =>
        model.unavailableReason === null
          ? []
          : [{ model: model.model, reason: model.unavailableReason }],
      ),
      startModel,
      durationMs: Date.now() - startedAt,
    });
    return { month, models, startModel };
  }

  /** Those of the models whose spend this month is over the user's present quota, with both sums. */
  async overspent(
    ownerId: string,
    models: readonly string[],
  ): Promise<OverspentModel[]> {
    const month = monthOf(this.clock.now());
    const [access, spend] = await Promise.all([
      this.accessOf(ownerId),
      this.ledger.monthSpendByModel(ownerId, month),
    ]);
    return models.flatMap((model) => {
      const modelAccess = access.model(model);
      const quotaUsd = modelAccess.allowed ? modelAccess.quotaUsd : null;
      const spentUsd = spend.get(model) ?? 0;
      return quotaUsd === null || spentUsd <= quotaUsd
        ? []
        : [{ model, quotaUsd, spentUsd }];
    });
  }

  /**
   * Why the user may not choose the model and level for a conversation, `null` when he may (turn-context KD-2,
   * NFR-01): the gate's verdict with the quota and the catalogue's reasoning mark, and the readiness of the model's
   * provider, by `modelChoiceRefusal`. The readiness is given by the caller from `AgentsProviders.readiness`.
   */
  async modelChoice(
    ownerId: string,
    choice: ModelChoice,
    readinessOf: ProviderReadinessOf,
  ): Promise<ModelRefusedReason | null> {
    const provider = modelProvider(choice.model);
    const verdict = await this.model(ownerId, choice.model, ownerId);
    const readiness = (await readinessOf([provider])).get(provider);
    if (readiness === undefined)
      throw new Error(`no readiness of provider ${provider}`);
    const refusal = modelChoiceRefusal({
      verdict,
      readiness,
      reasoning: choice.reasoning,
    });
    this.logger.info('model choice checked', {
      ownerId,
      model: choice.model,
      reasoning: choice.reasoning,
      refusal,
    });
    return refusal;
  }

  /**
   * The chat models allowed to the user and in the catalogue, by name then id, quota aside (KD-4): the
   * list of "My access", whose top model is "the first allowed" of the model choice.
   */
  async allowedModels(
    ownerId: string,
  ): Promise<{ id: string; name: string }[]> {
    const { catalogue } = await this.allowedOf(ownerId);
    return catalogue.map(({ id, name }) => ({ id, name }));
  }

  /** The catalogue row of the default embedding model; `undefined` while none is chosen. */
  private async defaultEmbeddingModel(): Promise<CatalogModel | undefined> {
    const { embeddingModel } = (await this.settings.read(MODEL_DEFAULTS)).value;
    return embeddingModel === null ? undefined : this.findModel(embeddingModel);
  }

  // ---------- Reads ----------

  /** The user's rights now: his roles, then their grants and his own in one query. */
  private async accessOf(ownerId: string): Promise<EffectiveAccess> {
    return effectiveAccess((await this.grantRowsOf(ownerId)).grants);
  }

  /** The user's rights and the catalogue chat models they allow, in catalogue order (DC-5). */
  private async allowedOf(
    ownerId: string,
  ): Promise<{ access: EffectiveAccess; catalogue: ChatCatalogModel[] }> {
    const [access, models] = await Promise.all([
      this.accessOf(ownerId),
      this.models.list(),
    ]);
    return {
      access,
      catalogue: allowedCatalogue(
        access,
        models.map(toCatalogModel).filter(isChatModel),
      ),
    };
  }

  /**
   * The grants of the roles the user holds, "All users" among them (access-levels KD-5), and his own: the roles first, then the rows in one query (NFR-04). `superAdmin` — he is in the
   * built-in "Super administrator" role, read from the same roles.
   */
  private async grantRowsOf(
    ownerId: string,
  ): Promise<{ grants: GrantRow[]; superAdmin: boolean }> {
    if (!isUuid(ownerId)) return { grants: [], superAdmin: false };
    const held = await this.roles.ofUser(ownerId);
    const rows = await this.grants.ofUser(
      held.map((role) => role.id),
      ownerId,
    );
    return {
      grants: rows.map(toGrantRow),
      superAdmin: held.some((role) => role.builtinKind === 'super_admin'),
    };
  }

  /** The catalogue by name, then id. */
  async listModels(): Promise<CatalogModel[]> {
    return (await this.models.list()).map(toCatalogModel);
  }

  /** The catalogue model of the id; `undefined` for a missing one. */
  async findModel(id: string): Promise<CatalogModel | undefined> {
    return toCatalogModelOrUndefined(await this.models.find(id));
  }

  /** Spend on one model this month; read at each check, no cache (KD-1). */
  private async spentOn(
    ownerId: string,
    model: string,
    month: string,
  ): Promise<number> {
    const spend = await this.ledger.monthSpendByModel(ownerId, month);
    return spend.get(model) ?? 0;
  }
}
