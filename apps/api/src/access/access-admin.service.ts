import { Inject, Injectable } from '@nestjs/common';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  modelProvider,
  type CatalogModel,
  type CreateCatalogModelsBody,
  type CreateGrantBody,
  type Grant,
  type ModelDefaults,
  type ModelProviderKind,
  type UpdateCatalogModelBody,
  type UpdateModelDefaultsBody,
} from '@overture-os/contracts';
import {
  AccessGrantsRepository,
  ModelsRepository,
  type AccessGrantWithModelName,
  type GrantHolderQuery,
  Db,
} from '@overture-os/db';
import { AuditLog } from '../audit/audit-log';
import { httpError } from '../common/api-error';
import { isUuid } from '../common/is-uuid';
import { IdentityDirectory } from '../identity/identity-directory';
import {
  SettingsService,
  settingsResponse,
  type StoredSettings,
} from '../settings/settings.service';
import { foreignFieldsError, modelError } from './access.errors';
import { AccessService, MODEL_DEFAULTS } from './access.service';
import {
  modelAdditionRule,
  modelDefaultsRule,
  modelUpdateRule,
  newCatalogModel,
  type DefaultChoice,
} from './rules/catalogue-rules';
import {
  grantColumnsOf,
  toStoredGrant,
  type StoredGrant,
} from './rules/grant-rows';
import { grantRules, type GrantRuleInput } from './rules/grant-rules';
import {
  modelColumnsOf,
  toCatalogModel,
  toCatalogModelOrUndefined,
} from './rules/model-rows';

function toModelDefaults(
  stored: StoredSettings<typeof MODEL_DEFAULTS>,
): ModelDefaults {
  return { ...settingsResponse(stored), updatedBy: stored.updatedBy };
}

/** The default models with every field that names the model cleared. */
function withoutModel(
  defaults: UpdateModelDefaultsBody,
  model: string,
): UpdateModelDefaultsBody {
  return {
    chatModel: defaults.chatModel === model ? null : defaults.chatModel,
    embeddingModel:
      defaults.embeddingModel === model ? null : defaults.embeddingModel,
  };
}

/** The holder of a grant body; the schema lets exactly one of `roleId` and `userId` through. */
function holderOfBody(body: CreateGrantBody): GrantHolderQuery {
  if (body.roleId !== undefined) return { roleId: body.roleId };
  if (body.userId !== undefined) return { userId: body.userId };
  throw new Error('grant body without a holder passed the schema');
}

function isModelGrant({ grant }: AccessGrantWithModelName): boolean {
  return grant.targetKind === 'model';
}

/** The grant as `grantRules` takes it: a stored grant with a new quota (PATCH). */
function ruleInputOf(grant: Grant, quotaUsd: number | null): GrantRuleInput {
  const holder =
    grant.holder.kind === 'role'
      ? { roleId: grant.holder.id }
      : { userId: grant.holder.id };
  // The target passed the purpose rule when the grant was created; the purpose is not read again.
  return {
    ...holder,
    effect: grant.effect,
    modelPurpose: null,
    quotaUsd,
  };
}

/**
 * The admin operations of `access` (design-access.md, C3 api; model-providers design-core.md KD-4..KD-6): the model
 * catalogue, the default models and the model grants. An admin write and its `admin_change` record are one
 * transaction. The gate and the employee's reads are `AccessService`.
 */
@Injectable()
export class AccessAdminService {
  constructor(
    private readonly db: Db,
    private readonly identity: IdentityDirectory,
    private readonly grants: AccessGrantsRepository,
    private readonly models: ModelsRepository,
    private readonly settings: SettingsService,
    private readonly auditLog: AuditLog,
    private readonly access: AccessService,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  // ---------- Catalogue ----------

  /** How many catalogue models the provider has; a provider with models is not deleted (AC-01.3). */
  countModelsOfProvider(name: string): Promise<number> {
    return this.models.countByProvider(name);
  }

  /** The ids of the provider's catalogue models: the «already in the catalogue» mark of a loaded list (model-catalogue KD-2). */
  async modelIdsOfProvider(name: string): Promise<ReadonlySet<string>> {
    const catalogue = await this.models.list();
    return new Set(
      catalogue.filter((row) => row.provider === name).map((row) => row.id),
    );
  }

  /**
   * Adds the models in one transaction, each with its `admin_change` record; the first refusal rolls all back
   * (model-catalogue KD-3, Flow 2). `providerKinds` — the kind of each provider the ids name, `null` when none is
   * registered; the controller reads them from `AgentsProviders.kindsOf`. 422 MODEL_PROVIDER_INVALID (AC-05.2,
   * AC-05.3) and 409 MODEL_ID_TAKEN, a repeat within the list included, name the model in `model`.
   */
  async createModels(
    actorId: string,
    body: CreateCatalogModelsBody,
    providerKinds: ReadonlyMap<string, ModelProviderKind | null>,
  ): Promise<CatalogModel[]> {
    const created = await this.db.transaction(async () => {
      const models: CatalogModel[] = [];
      for (const added of body.models) {
        const providerKind = providerKinds.get(modelProvider(added.id)) ?? null;
        const rule = modelAdditionRule({
          purpose: added.purpose,
          providerKind,
        });
        if (rule.kind === 'invalid') {
          this.logger.info('access change refused', {
            actorId,
            objectType: 'model',
            objectId: added.id,
            action: 'create',
            providerKind,
            outcome: 'refused',
            reason: rule.reason,
          });
          throw modelError('MODEL_PROVIDER_INVALID', added.id, rule.reason);
        }
        const row = await this.models.insert(
          added.id,
          modelColumnsOf(newCatalogModel(added)),
        );
        if (row === undefined) {
          this.logger.info('access change refused', {
            actorId,
            objectType: 'model',
            objectId: added.id,
            action: 'create',
            outcome: 'refused',
            reason: 'id_taken',
          });
          throw modelError('MODEL_ID_TAKEN', added.id);
        }
        const model = toCatalogModel(row);
        await this.audit(actorId, 'model', model.id, null, model);
        models.push(model);
      }
      return models;
    });
    for (const model of created)
      this.logger.info(
        'access changed',
        changeFields(actorId, 'model', model.id, 'create'),
      );
    return created;
  }

  /** Only the fields of the model's purpose. 404 MODEL_NOT_FOUND, 400 VALIDATION_FAILED. */
  async updateModel(
    actorId: string,
    id: string,
    body: UpdateCatalogModelBody,
  ): Promise<CatalogModel> {
    const updated = await this.db.transaction(async () => {
      const before = toCatalogModelOrUndefined(await this.models.find(id));
      if (before === undefined) throw httpError('MODEL_NOT_FOUND');
      const rule = modelUpdateRule(before, body);
      if (rule.kind === 'invalid')
        throw foreignFieldsError(before.purpose, rule.foreignFields);
      const after = toCatalogModel(
        await this.models.update(rule.after.id, modelColumnsOf(rule.after)),
      );
      await this.audit(actorId, 'model', id, before, after);
      return after;
    });
    this.logger.info(
      'access changed',
      changeFields(actorId, 'model', id, 'update'),
    );
    return updated;
  }

  /**
   * The model's grants go by cascade; a default that names it is cleared in the same transaction by the settings
   * service's conditional replace, without its own audit (data-model DC-7). 404 MODEL_NOT_FOUND.
   */
  async deleteModel(actorId: string, id: string): Promise<void> {
    await this.db.transaction(async () => {
      const deleted = toCatalogModelOrUndefined(await this.models.delete(id));
      if (deleted === undefined) throw httpError('MODEL_NOT_FOUND');
      await this.clearDefault(id);
      await this.audit(actorId, 'model', id, deleted, null);
    });
    this.logger.info(
      'access changed',
      changeFields(actorId, 'model', id, 'delete'),
    );
  }

  // ---------- Default models ----------

  /** GET /api/admin/model-defaults. */
  async modelDefaults(): Promise<ModelDefaults> {
    return toModelDefaults(await this.settings.read(MODEL_DEFAULTS));
  }

  /**
   * PUT /api/admin/model-defaults: each value is a catalogue model of its purpose or `null` (AC-06.2,
   * Invariant 3), checked before the write in the transaction in which `SettingsService` writes the key with its
   * `admin_change` record. 422 MODEL_DEFAULT_INVALID with the rejected id.
   */
  async setModelDefaults(
    actorId: string,
    body: UpdateModelDefaultsBody,
  ): Promise<ModelDefaults> {
    const { after } = await this.db.transaction(async () => {
      const rule = modelDefaultsRule(await this.defaultChoicesOf(body));
      if (rule.kind === 'invalid') {
        this.logger.info('model defaults update refused', {
          actorId,
          objectType: MODEL_DEFAULTS,
          requested: body,
          outcome: 'refused',
          reason: rule.reason,
          model: rule.model,
        });
        throw modelError('MODEL_DEFAULT_INVALID', rule.model, rule.reason);
      }
      return this.settings.write(MODEL_DEFAULTS, body, actorId);
    });
    return toModelDefaults(after);
  }

  /** Clears every default that names the deleted model; a JSON value has no foreign key to do it. */
  private async clearDefault(model: string): Promise<void> {
    const { value } = await this.settings.read(MODEL_DEFAULTS);
    const cleared = withoutModel(value, model);
    if (
      cleared.chatModel === value.chatModel &&
      cleared.embeddingModel === value.embeddingModel
    )
      return;
    if (!(await this.settings.replaceIf(MODEL_DEFAULTS, value, cleared)))
      this.logger.warn(
        'default model not cleared: defaults changed meanwhile',
        {
          model,
          objectType: MODEL_DEFAULTS,
        },
      );
  }

  /** The values of the body that name a model, with their catalogue rows read in the write's transaction. */
  private defaultChoicesOf(
    body: UpdateModelDefaultsBody,
  ): Promise<DefaultChoice[]> {
    const wanted = [
      { purpose: 'chat', model: body.chatModel },
      { purpose: 'embedding', model: body.embeddingModel },
    ] as const;
    return Promise.all(
      wanted.flatMap(({ purpose, model }) =>
        model === null
          ? []
          : [
              this.access.findModel(model).then((catalogued) => ({
                purpose,
                model,
                catalogued,
              })),
            ],
      ),
    );
  }

  // ---------- Grants ----------

  /**
   * The model grants of a role or an employee by creation time; the rows of access levels are not
   * grants here (access-levels KD-6). 404 ROLE_NOT_FOUND, USER_NOT_FOUND.
   */
  async listGrants(holder: GrantHolderQuery): Promise<Grant[]> {
    await this.holderOr404(holder);
    const rows = await this.grants.list(holder);
    return this.named(rows.filter(isModelGrant).map(toStoredGrant));
  }

  /**
   * Checks the grant fully before writing, so a refusal saves nothing (DC-2): 422 GRANT_INVALID (an
   * embedding model among its reasons, DC-5), 404 ROLE_NOT_FOUND/USER_NOT_FOUND, 422
   * GRANT_TARGET_UNKNOWN, 409 GRANT_EXISTS.
   */
  async createGrant(actorId: string, body: CreateGrantBody): Promise<Grant> {
    const targetModel = await this.access.findModel(body.target.model);
    const rules = grantRules({
      ...body,
      modelPurpose: targetModel?.purpose ?? null,
    });
    if (rules.kind === 'invalid')
      throw httpError('GRANT_INVALID', rules.reason);
    await this.holderOr404(holderOfBody(body));
    if (targetModel === undefined)
      throw httpError('GRANT_TARGET_UNKNOWN', 'model_unknown');
    const created = await this.db.transaction(async () => {
      const id = await this.grants.insert(grantColumnsOf(body));
      if (id === undefined) throw httpError('GRANT_EXISTS');
      const grant = await this.grantOr404(id);
      await this.audit(actorId, 'grant', id, null, grant);
      return grant;
    });
    this.logger.info(
      'access changed',
      changeFields(actorId, 'grant', created.id, 'create'),
    );
    return created;
  }

  /** `null` removes the quota. 404 GRANT_NOT_FOUND, 422 GRANT_INVALID. */
  async updateGrantQuota(
    actorId: string,
    id: string,
    quotaUsd: number | null,
  ): Promise<Grant> {
    const updated = await this.db.transaction(async () => {
      const before = await this.grantOr404(id);
      const rules = grantRules(ruleInputOf(before, quotaUsd));
      if (rules.kind === 'invalid')
        throw httpError('GRANT_INVALID', rules.reason);
      await this.grants.updateQuota(id, quotaUsd);
      const after = await this.grantOr404(id);
      await this.audit(actorId, 'grant', id, before, after);
      return after;
    });
    this.logger.info(
      'access changed',
      changeFields(actorId, 'grant', id, 'update'),
    );
    return updated;
  }

  /** 404 GRANT_NOT_FOUND. */
  async deleteGrant(actorId: string, id: string): Promise<void> {
    await this.db.transaction(async () => {
      const before = await this.grantOr404(id);
      await this.grants.delete(id);
      await this.audit(actorId, 'grant', id, before, null);
    });
    this.logger.info(
      'access changed',
      changeFields(actorId, 'grant', id, 'delete'),
    );
  }

  /**
   * `admin_change` with the before and after samples in the transaction of the write it records (design-access.md,
   * Contract Definitions), as identity does: a write without its record is rolled back.
   */
  private audit(
    actorId: string,
    objectType: 'model' | 'grant',
    objectId: string,
    before: CatalogModel | Grant | null,
    after: CatalogModel | Grant | null,
  ): Promise<void> {
    return this.auditLog.record({
      kind: 'admin_change',
      actor: actorId,
      objectType,
      objectId,
      before,
      after,
      outcome: 'ok',
    });
  }

  /** A level row is no grant of this route: 404 like a missing one (access-levels KD-6). */
  private async grantOr404(id: string): Promise<Grant> {
    const stored = isUuid(id) ? await this.grants.find(id) : undefined;
    if (stored === undefined || !isModelGrant(stored))
      throw httpError('GRANT_NOT_FOUND');
    const [grant] = await this.named([toStoredGrant(stored)]);
    if (grant === undefined) throw new Error(`grant ${id} lost its holder`);
    return grant;
  }

  /** The grants with the name of each role holder, read in `identity`. */
  private async named(grants: readonly StoredGrant[]): Promise<Grant[]> {
    const roles = await this.identity.roleNames(
      grants.flatMap(({ holder }) => (holder.kind === 'role' ? holder.id : [])),
    );
    const names = new Map(roles.map((role) => [role.id, role.name]));
    return grants.map((grant) => {
      const { kind, id } = grant.holder;
      if (kind === 'user') return { ...grant, holder: { kind, id } };
      const name = names.get(id);
      // The FK keeps the role of a grant in place.
      if (name === undefined)
        throw new Error('access_grants row has a broken holder');
      return { ...grant, holder: { kind, id, name } };
    });
  }

  private async holderOr404(holder: GrantHolderQuery): Promise<void> {
    if ('roleId' in holder) {
      const { roleIds } = await this.identity.existing({
        roleIds: [holder.roleId],
        userIds: [],
      });
      if (roleIds.length === 0) throw httpError('ROLE_NOT_FOUND');
      return;
    }
    const { userIds } = await this.identity.existing({
      roleIds: [],
      userIds: [holder.userId],
    });
    if (userIds.length === 0) throw httpError('USER_NOT_FOUND');
  }
}

/** The log fields of an administrator's change of a model or a grant. */
function changeFields(
  actorId: string,
  objectType: 'model' | 'grant',
  objectId: string,
  action: 'create' | 'update' | 'delete',
) {
  return { actorId, objectType, objectId, action, outcome: 'ok' };
}
