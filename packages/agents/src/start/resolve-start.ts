import {
  type AgentVersion,
  type BuiltinKey,
  CHAT_BUILTIN_KEY,
  type ChipRecord,
  isStartable,
  nameWinner,
  type StartableKind,
  type StartRefusedError,
} from '@overture-os/contracts';

import {
  type AccessAudit,
  type AccessDeniedEntry,
  type AccessGate,
  type ModelRefusalReason,
  OwnerDisabledError,
} from '../access-gate';
import { modelDeniedEntry } from '../model/model-client';
import { unescapeData } from '../model/provider-messages';
import type { AgentsProviders } from '../model/providers/provider-registry';
import {
  type RecordLibrary,
  type RecordHeader,
  type ResolvedAgent,
  type ResolvedRecord,
} from './record-library';
import { cliExecutorOf, cliRun } from './cli-start';
import type { RunStart } from './run-definition';
import { isTrainerRecord } from '../training/training-tree';

/**
 * Where a start takes its version (data-model design-agents.md). Only
 * `builtin` and `record` ask the library; the others repeat a start the run already holds. A call by name
 * goes through `resolveNamedStart`. A deep agent's team members are not started here: `task` takes them from
 * the deep agent's run (deep-agents/design-task.md KD-6).
 */
export type StartSource =
  /**
   * The default agent with this key, such as `chat` for the root of a conversation. `model` — the model the
   * user chose for a new conversation (turn-context KD-2): it takes the place of the chain.
   */
  | {
      readonly kind: 'builtin';
      readonly builtinKey: BuiltinKey;
      readonly model?: string;
    }
  /**
   * An agent by its id: the restart of an agent or a root from scratch, and `start_test_deep_agent` of the
   * harness; an agent of another kind is unavailable. `name` — the name the run keeps, a restart's: the
   * restarted conversation's, so a temporary agent stays under its call's name; absent — the agent's name.
   */
  | {
      readonly kind: 'record';
      readonly recordId: string;
      readonly expected: StartableKind;
      readonly name?: string;
    }
  /** A fork: the caller's start. */
  | { readonly kind: 'fork'; readonly run: RunStart }
  /** The restart of a subagent or a fork: the restarted conversation's version, name and model. */
  | { readonly kind: 'restart'; readonly run: RunStart };

export interface StartRequest {
  /** The user who starts the run: the library is asked on his behalf, not the author's. */
  readonly ownerId: string;
  readonly source: StartSource;
  /**
   * The model of the caller's conversation, the second link of the model chain (KD-3); `null` — the run
   * is a conversation's root, whose chain goes on to the system model.
   */
  readonly callerModel: string | null;
}

export interface StartDeps {
  readonly library: RecordLibrary;
  readonly access: AccessGate;
  /** The readiness of the provider of the run's model (model-providers design-core.md KD-2). */
  readonly providers: Pick<AgentsProviders, 'readyConnection'>;
}

/**
 * Why a start is refused (DC-5): `model` is the refused model on a model or provider refusal, otherwise
 * `null` — also for `model_not_configured`, where the chain of KD-3 ends without a model.
 */
export interface StartRefusal {
  readonly kind: 'refused';
  readonly reason: StartRefusedError['reason'];
  readonly model: string | null;
  /**
   * The `access_denied` record of a refused model, `null` for any other refusal. The caller writes it
   * with `auditStartRefusal` only when this refusal is the outcome it returns.
   */
  readonly denied: AccessDeniedEntry | null;
}

export type StartResolution =
  { readonly kind: 'started'; readonly run: RunStart } | StartRefusal;

/** A start by the name a call gives (KD-5): the kind the call starts and the caller's model. */
export interface NamedStartRequest {
  readonly ownerId: string;
  /** The step's list of the owner (`ToolCaller.listed`): the record is picked from it (plugins design-skills.md, KD-2). */
  readonly listed: readonly RecordHeader[];
  readonly name: string;
  /** `agent` for `start_agent`, `deep_agent` for `start_deep_agent`. */
  readonly kind: StartableKind;
  readonly callerModel: string | null;
  /** The records chosen for the message the call answers (`History.answeredRecords`). */
  readonly chosen: readonly ChipRecord[];
}

/** What a name starts besides an agent on a model. */
type NamedExceptAgent =
  /**
   * The owner sees no agent of the asked kind with the name, but one of `found`: the tool refuses it with `not_allowed`
   * and names the tool that starts it.
   */
  | { readonly kind: 'other_kind'; readonly found: StartableKind }
  /** An agent that works in a CLI on the user's computer: no model of the platform is asked for. */
  | { readonly kind: 'cli'; readonly run: RunStart }
  /** The name of such an agent whose plugin the owner turned off: nothing starts in its place. */
  | { readonly kind: 'plugin_off' };

/** What a name picks, before the rights to its model. */
type NamedPick =
  { readonly kind: 'agent'; readonly record: ResolvedAgent } | NamedExceptAgent;

/** The answer of a start by name: a start or a refusal as by id, or one of the other things a name may mean. */
export type NamedStartResolution = StartResolution | NamedExceptAgent;

const RECORD_UNAVAILABLE: StartRefusal = {
  kind: 'refused',
  reason: 'record_unavailable',
  model: null,
  denied: null,
};

/** The record when it starts; a skill answers as a missing record (agent-guidance KD-5). */
function startable(record: ResolvedRecord | null): ResolvedAgent | null {
  return record !== null && isStartable(record) ? record : null;
}

const MODEL_NOT_CONFIGURED: StartRefusal = {
  kind: 'refused',
  reason: 'model_not_configured',
  model: null,
  denied: null,
};

/**
 * The one start procedure (KD-2; ADR-0017): source → visibility for the starter → version, name and model →
 * the model's rights → its provider. It runs before the transaction that starts the run and writes nothing:
 * a refused model comes back with its `access_denied` record, which the caller writes once that refusal is
 * its outcome; a provider refusal and `model_not_configured` have none (model-providers design-core.md KD-2).
 * The model is chosen here, once, by the chain of KD-3 (data-model design-agents.md): the version's, else
 * the caller's, else — only at a root — the system model; a model inherited from the caller is checked like
 * any other (DC-20). A spent quota does not stop the start — the run fails at its first call; a disabled
 * owner rejects with `OwnerDisabledError`.
 */
export async function resolveStart(
  { ownerId, source, callerModel }: StartRequest,
  deps: StartDeps,
): Promise<StartResolution> {
  return checked(
    ownerId,
    await startOf(ownerId, source, callerModel, deps),
    deps,
  );
}

/**
 * The start of the agent a call names (KD-5; data-model design-agents.md;
 * plugins design-skills.md, KD-2), picked from the step's list: the record the user chose for the
 * message, when the call names it (`chosenHeader`); else the winner of the name among the list's agents of `kind`
 * (`nameWinner`) — either under its own name, its version read by the id the list gives; else, when the list
 * holds an agent of the other kind with the name, `other_kind`; else a temporary agent — the default agent of
 * `kind` (`agent` or `deep_agent`) under the call's name, unless the name is a CLI's. An invisible, a deleted and a
 * missing name all start the temporary agent, so a call never learns that a colleague has an agent of that name. The
 * model and its provider are checked as in `resolveStart`; a CLI has none to check.
 */
export async function resolveNamedStart(
  request: NamedStartRequest,
  deps: StartDeps,
): Promise<NamedStartResolution> {
  const pick = await pickNamed(request, deps.library);
  if (pick.kind !== 'agent') return pick;
  const { ownerId, callerModel } = request;
  return checked(
    ownerId,
    await startOfRecord(pick.record, callerModel, deps),
    deps,
  );
}

/** What the name of a call picks by the rule of `resolveNamedStart`, without asking for the rights to a model. */
export async function pickNamed(
  request: NamedStartRequest,
  library: Pick<RecordLibrary, 'version' | 'resolveBuiltin' | 'cliAgentNames'>,
): Promise<NamedPick> {
  const { kind, listed } = request;
  // The model copies the name out of a data envelope, where it stands escaped.
  const asked = unescapeData(request.name);
  // A model sometimes names a chosen record by the id it read next to the name.
  const name =
    request.chosen.find((record) => record.id === asked)?.name ?? asked;
  const header =
    chosenHeader({ ...request, name }) ?? nameWinner(listed, kind, name);
  if (header !== null) return pickListed(header, library);
  if (nameWinner(listed, otherKind(kind), name) !== null)
    return { kind: 'other_kind', found: otherKind(kind) };
  const cliAgent = (await library.cliAgentNames()).find((names) =>
    [names.plain, names.listed].some(
      (known) => known.toLowerCase() === name.toLowerCase(),
    ),
  );
  if (cliAgent === undefined)
    return {
      kind: 'agent',
      record: { ...(await library.resolveBuiltin(kind)), name },
    };
  if (kind !== 'agent') return { kind: 'other_kind', found: 'agent' };
  // The list holds the agent of a plugin only while the plugin is on.
  const cliHeader = nameWinner(listed, 'agent', cliAgent.listed);
  return cliHeader === null
    ? { kind: 'plugin_off' }
    : pickListed(cliHeader, library);
}

/**
 * The record a call means by the name of one chosen for its message: the choice names one record of several the
 * owner may see under that name, so a call of its name — without case, as the name rule compares — starts that
 * record of the step's list; the first that passes when several chosen records share the name. `null` — the name
 * rule decides, exactly as without a choice: the call names another name, or the list does not hold the record
 * (deleted, hidden from the owner), it is of another kind than the call starts, the chat or the trainer.
 */
function chosenHeader({
  name,
  kind,
  chosen,
  listed,
}: NamedStartRequest): RecordHeader | null {
  const headers = chosen
    .filter((record) => record.name.toLowerCase() === name.toLowerCase())
    .flatMap(
      (record) => listed.find((candidate) => candidate.id === record.id) ?? [],
    );
  return (
    headers.find(
      (header) =>
        header.kind === kind &&
        header.builtinKey !== CHAT_BUILTIN_KEY &&
        !isTrainerRecord(header),
    ) ?? null
  );
}

/** What a header of the list starts, on the version it names, read by its id (immutable-versions.md). */
async function pickListed(
  header: RecordHeader,
  library: Pick<RecordLibrary, 'version'>,
): Promise<NamedPick> {
  const version = await library.version(header.versionId);
  const executor = cliExecutorOf(version);
  return executor === null
    ? { kind: 'agent', record: recordOf(header, version) }
    : { kind: 'cli', run: cliRun(version, header.name, executor) };
}

function recordOf(header: RecordHeader, version: AgentVersion): ResolvedAgent {
  return version.kind === 'agent'
    ? { ...header, kind: 'agent', content: version.content }
    : { ...header, kind: 'deep_agent', content: version.content };
}

function otherKind(kind: StartableKind): StartableKind {
  return kind === 'agent' ? 'deep_agent' : 'agent';
}

/** The rights to the run's model and its provider, after the source gave a run. */
async function checked(
  ownerId: string,
  run: StartResolution,
  deps: StartDeps,
): Promise<StartResolution> {
  if (run.kind === 'refused') return run;
  const { model } = run.run;
  return (
    (await modelRefusal(ownerId, model, deps.access)) ??
    (await providerRefusal(model, deps.providers)) ??
    run
  );
}

/** Writes the `access_denied` record of a start refused for its model; any other refusal writes nothing. */
export async function auditStartRefusal(
  audit: AccessAudit,
  refusal: StartRefusal,
): Promise<void> {
  if (refusal.denied !== null) await audit(refusal.denied);
}

async function startOf(
  ownerId: string,
  source: StartSource,
  callerModel: string | null,
  deps: StartDeps,
): Promise<StartResolution> {
  switch (source.kind) {
    case 'builtin': {
      const record = await deps.library.resolveBuiltin(source.builtinKey);
      return startOfRecord(record, callerModel, deps, source.model);
    }
    case 'record': {
      const record = startable(
        await deps.library.resolve(ownerId, source.recordId),
      );
      return startOfRecord(
        record?.kind === source.expected
          ? { ...record, name: source.name ?? record.name }
          : null,
        callerModel,
        deps,
      );
    }
    case 'fork':
    case 'restart':
      return { kind: 'started', run: source.run };
  }
}

/**
 * The model of a start by the chain of KD-3 (data-model design-agents.md): the version's, else the caller's, else the
 * default chat model, read only when both are missing — at a root; `null` — none is set. "My access" names the model
 * a new conversation starts on by it (turn-context KD-2).
 */
export async function chainModel(chain: {
  readonly versionModel: string | null;
  readonly callerModel: string | null;
  readonly defaultChatModel: () => Promise<string | null>;
}): Promise<string | null> {
  return (
    chain.versionModel ?? chain.callerModel ?? (await chain.defaultChatModel())
  );
}

/**
 * The start of an agent the library gave the starter: its active version under its name, and the user's chosen
 * model or else the model by the chain of KD-3.
 */
async function startOfRecord(
  record: ResolvedAgent | null,
  callerModel: string | null,
  deps: StartDeps,
  chosenModel?: string,
): Promise<StartResolution> {
  if (record === null) return RECORD_UNAVAILABLE;
  const model =
    chosenModel ??
    (await chainModel({
      versionModel: record.content.model,
      callerModel,
      defaultChatModel: () => deps.access.defaultChatModel(),
    }));
  if (model === null) return MODEL_NOT_CONFIGURED;
  return {
    kind: 'started',
    run: {
      version: await deps.library.version(record.versionId),
      name: record.name,
      subagent: null,
      model,
    },
  };
}

/** The gate's answer about the run's model, as `start_agent` gives it (design-access.md KD-4). */
async function modelRefusal(
  ownerId: string,
  model: string,
  access: AccessGate,
): Promise<StartRefusal | undefined> {
  const verdict = await access.model(ownerId, model, ownerId);
  if (verdict.kind === 'allowed' || verdict.reason === 'quota_exhausted')
    return undefined;
  if (verdict.reason === 'owner_disabled')
    throw new OwnerDisabledError(ownerId);
  return {
    kind: 'refused',
    reason: startReasonOf(verdict.reason),
    model,
    denied: modelDeniedEntry(ownerId, model, verdict),
  };
}

/** The start's reason of a model refusal: the rights' two reasons are one `model_not_allowed` to the starter. */
function startReasonOf(
  reason: Exclude<ModelRefusalReason, 'owner_disabled' | 'quota_exhausted'>,
): StartRefusedError['reason'] {
  return reason === 'no_models_allowed' ? 'model_not_allowed' : reason;
}

/**
 * The readiness of the model's provider (KD-2): a provider that is missing,
 * disabled or without its key refuses the start with the model; not a refusal of rights, so no record.
 */
async function providerRefusal(
  model: string,
  providers: StartDeps['providers'],
): Promise<StartRefusal | undefined> {
  const ready = await providers.readyConnection(model);
  if (ready.kind === 'ready') return undefined;
  return {
    kind: 'refused',
    reason: ready.reason,
    model,
    denied: null,
  };
}
