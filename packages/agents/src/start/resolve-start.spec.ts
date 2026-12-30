import type {
  AgentContent,
  ChipRecord,
  DeepAgentContent,
  ModelPrice,
} from '@overture-os/contracts';

import { OwnerDisabledError, type AuditRecord } from '../access-gate';
import {
  createAccessGateDouble,
  createLibraryDouble,
  createProviderRegistryDouble,
  type AccessGateDoubleOptions,
  type LibraryDouble,
} from '../testing';

import {
  auditStartRefusal,
  resolveNamedStart,
  resolveStart,
  type NamedStartRequest,
  type NamedStartResolution,
  type StartSource,
} from './resolve-start';
import type { RunStart } from './run-definition';

// DC-3, DC-4, DC-5, AC-14.1, AC-14.3, AC-14.4 (rule): every kind of start takes its own source — only the
// built-in and by-id starts ask the library, on behalf of the starter and not the author; a record that is
// missing, hidden from the starter or of another kind is `record_unavailable`; the run's model is checked by
// the access gate — out of the catalogue `model_not_connected`, without the right `model_not_allowed` with
// its id and an audit record; a spent quota does not stop the start.
// data-model design-agents.md DC-19 (KD-3, R19): the model is the version's, else the caller's, else — only at
// the root — the system one, else `model_not_configured`; DC-20: a model inherited from the caller is checked
// like any other, its refusal audited once. DC-24, DC-27 (KD-5, rule): a name starts the agent of the asked kind
// the starter sees, else a temporary agent — the default agent of that kind under the call's name — for an
// invisible and a missing name alike; never the chat; the name of a visible agent of the other kind is
// `other_kind`. The chip of the message a call answers (rule): the name of the chip starts the chosen record, not
// the winner of the name; another name, or a record the starter does not see, leaves the name rule to decide.

const HAIKU = 'anthropic/claude-haiku-5-5';
const SONNET = 'anthropic/claude-sonnet-5-5';
const UNKNOWN_MODEL = 'acme/unknown-1';
const AUTHOR = '00000000-0000-4000-8000-0000000000a1';
const COLLEAGUE = '00000000-0000-4000-8000-0000000000e5';
const STARTER = '00000000-0000-4000-8000-0000000000b2';

const PRICE: ModelPrice = {
  prices: {
    inputUsdPerMTok: 1,
    outputUsdPerMTok: 5,
    cacheWriteUsdPerMTok: 1.25,
    cacheReadUsdPerMTok: 0.1,
  },
  longContext: null,
};

function agentContent(
  model: string | null,
  agents: string[] = [],
): AgentContent {
  return {
    executor: 'model',
    prompt: 'You help.',
    servers: [],
    model,
    maxTurns: 10,
    agents,
    tools: ['start_agent'],
    skills: [],
  };
}

function subagent(name: string): DeepAgentContent['subagents'][number] {
  return {
    name,
    description: `When to call ${name}`,
    prompt: `You are ${name}.`,
    servers: [],
    model: HAIKU,
    maxTurns: 6,
    maxRuns: 2,
  };
}

/** The content of the author's deep agent: one subagent, no final one. */
function deepAgentContent(): DeepAgentContent {
  return {
    prompt: 'You research.',
    servers: [],
    model: SONNET,
    maxTurns: 30,
    subagents: [subagent('gather')],
    finalSubagent: null,
    listDelegation: true,
    selfLearning: false,
    scripts: [],
    procedures: [],
    skills: [],
  };
}

/**
 * The records of a row: the author's agents and deep agent, a colleague's later agent under the name of the
 * author's "Reconcile", and the default agents every user sees — `chat` on `chatModel`, `general-purpose`
 * without a model and the default deep agent; the agent of the shipped plugin Codex, which the starter sees only while
 * the plugin is on.
 */
function seed(
  library: LibraryDouble,
  chatModel: string | null,
  { codexOn = true } = {},
) {
  const visibleAgent = (name: string, model: string | null) =>
    library.add({
      kind: 'agent',
      name,
      ownerId: AUTHOR,
      everyone: true,
      content: agentContent(model),
    });
  const helper = visibleAgent('Reconcile', HAIKU);
  // Created later than `helper`: the name rule never starts it.
  const namesake = library.add({
    kind: 'agent',
    name: 'Reconcile',
    ownerId: COLLEAGUE,
    everyone: true,
    content: agentContent(SONNET),
  });
  const hidden = library.add({
    kind: 'agent',
    name: "Anna's draft",
    ownerId: AUTHOR,
    content: agentContent(HAIKU),
  });
  const agent = library.add({
    kind: 'agent',
    name: 'Payments review',
    ownerId: AUTHOR,
    everyone: true,
    content: agentContent(HAIKU, [hidden, helper]),
  });
  const deepAgent = library.add({
    kind: 'deep_agent',
    name: 'Deep research',
    ownerId: AUTHOR,
    everyone: true,
    content: deepAgentContent(),
  });
  const unknownModel = visibleAgent('New model', UNKNOWN_MODEL);
  const noModel = visibleAgent('No model', null);
  library.add({
    kind: 'agent',
    name: 'Main chat',
    ownerId: null,
    everyone: true,
    builtinKey: 'chat',
    content: agentContent(chatModel),
  });
  const generalPurpose = library.add({
    kind: 'agent',
    name: 'general-purpose',
    ownerId: null,
    everyone: true,
    builtinKey: 'agent',
    content: agentContent(null),
  });
  const defaultDeepAgent = library.add({
    kind: 'deep_agent',
    name: 'Deep agent',
    ownerId: null,
    everyone: true,
    builtinKey: 'deep_agent',
    content: deepAgentContent(),
  });
  const codex = library.add({
    kind: 'agent',
    name: 'Codex:Codex',
    ownerId: null,
    viewers: codexOn ? [STARTER] : [],
    content: { ...agentContent(null), executor: 'codex' },
  });
  return {
    codex,
    helper,
    namesake,
    hidden,
    agent,
    deepAgent,
    unknownModel,
    noModel,
    generalPurpose,
    defaultDeepAgent,
  };
}
type Ids = ReturnType<typeof seed>;

/** An earlier run of the hidden record: a fork or a restart repeats it without the library. */
function ownRun(ids: Ids, model: string): RunStart {
  return {
    version: {
      id: '00000000-0000-4000-8000-0000000000d4',
      agentId: ids.hidden,
      number: 1,
      personalOwnerId: null,
      kind: 'agent',
      content: agentContent(model),
    },
    name: "Anna's draft",
    subagent: null,
    model,
  };
}

/** A start by the name a call gives: the name and the kind the tool starts. */
type NamedCall = Pick<NamedStartRequest, 'name' | 'kind'>;

/** A call by name carries the kind of agent it starts; a source carries where its start comes from. */
function isNamedCall(start: StartSource | NamedCall): start is NamedCall {
  return start.kind === 'agent' || start.kind === 'deep_agent';
}

/**
 * The outcome as one literal line: the version's kind, the run's name and model, or the refusal, or the kind
 * a name of the other kind belongs to.
 */
function outcome(resolution: NamedStartResolution): string {
  if (resolution.kind === 'refused') {
    return `refused ${resolution.reason} ${resolution.model ?? '-'}`;
  }
  if (resolution.kind === 'other_kind') return `other_kind ${resolution.found}`;
  if (resolution.kind === 'plugin_off') return resolution.kind;
  const { run } = resolution;
  if (resolution.kind === 'cli') return `cli ${run.name} ${run.model}`;
  return `${run.version.kind} ${run.name} ${run.model}`;
}

/** The agent whose version the run started on; `null` — no run. */
function startedAgent(resolution: NamedStartResolution): string | null {
  return 'run' in resolution ? resolution.run.version.agentId : null;
}

const SPENT: AccessGateDoubleOptions['refusedModels'] = {
  [HAIKU]: {
    kind: 'refused',
    reason: 'quota_exhausted',
    spentUsd: 10,
    quotaUsd: 10,
    month: '2026-11',
  },
};
const HAIKU_NOT_ALLOWED: AccessGateDoubleOptions['ownerModelRefusals'] = {
  [STARTER]: { [HAIKU]: { kind: 'refused', reason: 'model_not_allowed' } },
};

describe('resolveStart', () => {
  it.each<{
    case: string;
    /** A start by its source, or a call by name. */
    source: (ids: Ids) => StartSource | NamedCall;
    /** The chip of the message a call by name answers; none by default. */
    chip?: (ids: Ids) => ChipRecord;
    /** The caller's conversation model; `null` — a root (the default). */
    callerModel?: string | null;
    /** The model of the default agent `chat`; Haiku by default. */
    chatModel?: string | null;
    /** Whether the starter turned on the plugin Codex; on by default. */
    codexOn?: boolean;
    gate?: Partial<AccessGateDoubleOptions>;
    expected: string;
    /** The records `resolve` was asked for, all on behalf of the starter. */
    resolved: (ids: Ids) => string[];
    /** Models of the `access_denied` records written. */
    audited?: string[];
    /** The agent whose version a call by name started on. */
    agent?: (ids: Ids) => string;
  }>([
    {
      case: 'the root of a conversation takes the default agent by its key, on its model',
      source: () => ({ kind: 'builtin', builtinKey: 'chat' }),
      expected: `agent Main chat ${HAIKU}`,
      resolved: () => [],
    },
    {
      case: 'a root whose agent has no model takes the system model',
      source: () => ({ kind: 'builtin', builtinKey: 'chat' }),
      chatModel: null,
      gate: { defaultChatModel: SONNET },
      expected: `agent Main chat ${SONNET}`,
      resolved: () => [],
    },
    {
      case: 'a root without either model is not configured',
      source: () => ({ kind: 'builtin', builtinKey: 'chat' }),
      chatModel: null,
      expected: 'refused model_not_configured -',
      resolved: () => [],
    },
    {
      case: 'an agent by id runs on its version’s model, not the caller’s',
      source: (ids) => ({
        kind: 'record',
        recordId: ids.agent,
        expected: 'agent',
      }),
      callerModel: SONNET,
      expected: `agent Payments review ${HAIKU}`,
      resolved: (ids) => [ids.agent],
    },
    {
      // DC-19: the parent's model, not the system one.
      case: 'a child whose agent has no model takes the caller’s model',
      source: (ids) => ({
        kind: 'record',
        recordId: ids.noModel,
        expected: 'agent',
      }),
      callerModel: SONNET,
      gate: { defaultChatModel: HAIKU },
      expected: `agent No model ${SONNET}`,
      resolved: (ids) => [ids.noModel],
    },
    {
      // DC-20: the inherited model is checked for the starter, and its refusal is audited once.
      case: 'an inherited model the starter may not use is refused with the model',
      source: (ids) => ({
        kind: 'record',
        recordId: ids.noModel,
        expected: 'agent',
      }),
      callerModel: HAIKU,
      gate: { ownerModelRefusals: HAIKU_NOT_ALLOWED },
      expected: `refused model_not_allowed ${HAIKU}`,
      resolved: (ids) => [ids.noModel],
      audited: [HAIKU],
    },
    {
      // The start table, row "restart of an agent or a root": the restart keeps the restarted conversation's name.
      case: 'a restarted temporary agent keeps its call’s name, not the default agent’s',
      source: (ids) => ({
        kind: 'record',
        recordId: ids.generalPurpose,
        expected: 'agent',
        name: 'log-analyst',
      }),
      callerModel: SONNET,
      expected: `agent log-analyst ${SONNET}`,
      resolved: (ids) => [ids.generalPurpose],
    },
    {
      case: 'a record the author sees and the starter does not is unavailable',
      source: (ids) => ({
        kind: 'record',
        recordId: ids.hidden,
        expected: 'agent',
      }),
      expected: 'refused record_unavailable -',
      resolved: (ids) => [ids.hidden],
    },
    {
      case: 'a record of another kind is unavailable',
      source: (ids) => ({
        kind: 'record',
        recordId: ids.deepAgent,
        expected: 'agent',
      }),
      expected: 'refused record_unavailable -',
      resolved: (ids) => [ids.deepAgent],
    },
    {
      case: "a fork repeats the caller's run without the library",
      source: (ids) => ({ kind: 'fork', run: ownRun(ids, HAIKU) }),
      callerModel: HAIKU,
      expected: `agent Anna's draft ${HAIKU}`,
      resolved: () => [],
    },
    {
      case: 'a restart whose model the starter may no longer use is refused with the model',
      source: (ids) => ({ kind: 'restart', run: ownRun(ids, HAIKU) }),
      callerModel: HAIKU,
      gate: { ownerModelRefusals: HAIKU_NOT_ALLOWED },
      expected: `refused model_not_allowed ${HAIKU}`,
      resolved: () => [],
      audited: [HAIKU],
    },
    {
      case: 'a model out of the catalogue is not connected',
      source: (ids) => ({
        kind: 'record',
        recordId: ids.unknownModel,
        expected: 'agent',
      }),
      expected: `refused model_not_connected ${UNKNOWN_MODEL}`,
      resolved: (ids) => [ids.unknownModel],
      audited: [UNKNOWN_MODEL],
    },
    {
      case: 'a name the starter sees starts that agent under its own name, whatever the case',
      source: () => ({ name: 'payments review', kind: 'agent' }),
      callerModel: SONNET,
      expected: `agent Payments review ${HAIKU}`,
      resolved: () => [],
      agent: (ids) => ids.agent,
    },
    {
      // DC-24: an agent the author sees and the starter does not is not told apart from a missing one.
      case: 'a name the starter does not see starts a temporary general-purpose under that name',
      source: () => ({ name: "Anna's draft", kind: 'agent' }),
      callerModel: SONNET,
      expected: `agent Anna's draft ${SONNET}`,
      resolved: () => [],
      agent: (ids) => ids.generalPurpose,
    },
    {
      case: 'a name copied as the data envelope shows it is read back, once',
      source: () => ({ name: 'R&amp;D &amp;lt;draft&gt;', kind: 'agent' }),
      callerModel: SONNET,
      expected: `agent R&D &lt;draft> ${SONNET}`,
      resolved: () => [],
      agent: (ids) => ids.generalPurpose,
    },
    {
      case: 'the chat is never started by name',
      source: () => ({ name: 'Main chat', kind: 'agent' }),
      callerModel: SONNET,
      expected: `agent Main chat ${SONNET}`,
      resolved: () => [],
      agent: (ids) => ids.generalPurpose,
    },
    {
      case: 'a missing deep agent name starts a temporary default deep agent under that name',
      source: () => ({ name: 'Logs research', kind: 'deep_agent' }),
      callerModel: HAIKU,
      expected: `deep_agent Logs research ${SONNET}`,
      resolved: () => [],
      agent: (ids) => ids.defaultDeepAgent,
    },
    {
      // DC-27: start_agent with a deep agent's name starts nothing.
      case: 'the name of a deep agent the starter sees, asked as an agent, is of the other kind',
      source: () => ({ name: 'Deep research', kind: 'agent' }),
      callerModel: HAIKU,
      expected: 'other_kind deep_agent',
      resolved: () => [],
    },
    {
      case: 'the name of the chip starts the chosen record, not the winner of the name',
      source: () => ({ name: 'reconcile', kind: 'agent' }),
      chip: (ids) => ({ id: ids.namesake, kind: 'agent', name: 'Reconcile' }),
      callerModel: HAIKU,
      expected: `agent Reconcile ${SONNET}`,
      resolved: () => [],
      agent: (ids) => ids.namesake,
    },
    {
      case: 'the id of the chip, given as the name, starts the chosen record under its name',
      source: (ids) => ({ name: ids.namesake, kind: 'agent' }),
      chip: (ids) => ({ id: ids.namesake, kind: 'agent', name: 'Reconcile' }),
      callerModel: HAIKU,
      expected: `agent Reconcile ${SONNET}`,
      resolved: () => [],
      agent: (ids) => ids.namesake,
    },
    {
      case: 'a name other than the chip’s is left to the name rule',
      source: () => ({ name: 'Reconcile', kind: 'agent' }),
      chip: (ids) => ({
        id: ids.agent,
        kind: 'agent',
        name: 'Payments review',
      }),
      callerModel: SONNET,
      expected: `agent Reconcile ${HAIKU}`,
      resolved: () => [],
      agent: (ids) => ids.helper,
    },
    {
      // An invisible chosen record answers as a missing one: the start is the one without a chip.
      case: 'a chip of a record the starter no longer sees is left to the name rule',
      source: () => ({ name: 'Reconcile', kind: 'agent' }),
      chip: (ids) => ({ id: ids.hidden, kind: 'agent', name: 'Reconcile' }),
      callerModel: SONNET,
      expected: `agent Reconcile ${HAIKU}`,
      resolved: () => [],
      agent: (ids) => ids.helper,
    },
    ...['Codex', 'codex:codex'].flatMap((name) => [
      {
        case: `the name ${name} starts the CLI, whatever models the starter may use`,
        source: () => ({ name, kind: 'agent' as const }),
        callerModel: HAIKU,
        gate: { ownerModelRefusals: HAIKU_NOT_ALLOWED },
        expected: 'cli Codex:Codex codex',
        resolved: () => [],
        agent: (ids: Ids) => ids.codex,
      },
      {
        case: `the name ${name} starts no other agent while the plugin is off`,
        source: () => ({ name, kind: 'agent' as const }),
        codexOn: false,
        callerModel: HAIKU,
        expected: 'plugin_off',
        resolved: () => [],
      },
    ]),
    {
      case: 'the name of a CLI, asked as a deep agent, is of the other kind',
      source: () => ({ name: 'Codex', kind: 'deep_agent' }),
      callerModel: HAIKU,
      expected: 'other_kind agent',
      resolved: () => [],
    },
    {
      case: 'a spent quota does not stop the start',
      source: (ids) => ({
        kind: 'record',
        recordId: ids.agent,
        expected: 'agent',
      }),
      gate: { refusedModels: SPENT },
      expected: `agent Payments review ${HAIKU}`,
      resolved: (ids) => [ids.agent],
    },
  ])(
    '$case',
    async ({
      source,
      chip,
      callerModel = null,
      chatModel = HAIKU,
      codexOn,
      gate,
      expected,
      resolved,
      audited = [],
      agent,
    }) => {
      const library = createLibraryDouble();
      const ids = seed(library, chatModel, { codexOn });
      const entries: AuditRecord[] = [];
      const deps = {
        library,
        access: createAccessGateDouble({
          prices: { [HAIKU]: PRICE, [SONNET]: PRICE },
          ...gate,
        }),
        providers: createProviderRegistryDouble({ anthropic: 'ready' }),
        audit: async (entry: AuditRecord) => void entries.push(entry),
      };

      const start = source(ids);
      const resolution = isNamedCall(start)
        ? await resolveNamedStart(
            {
              ownerId: STARTER,
              listed: await library.listVisible(STARTER),
              ...start,
              callerModel,
              chosen: chip === undefined ? [] : [chip(ids)],
            },
            deps,
          )
        : await resolveStart(
            { ownerId: STARTER, source: start, callerModel },
            deps,
          );

      expect(outcome(resolution)).toBe(expected);
      if (agent !== undefined)
        expect(startedAgent(resolution)).toBe(agent(ids));
      expect(library.resolveCalls).toEqual(
        resolved(ids).map((recordId) => ({ viewerId: STARTER, recordId })),
      );
      // The procedure writes nothing; the caller writes the refused model's record once it is the outcome.
      expect(entries).toEqual([]);
      if (resolution.kind === 'refused')
        await auditStartRefusal(deps.audit, resolution);
      expect(
        entries.map((entry) => `${entry.actor} ${entry.objectId}`),
      ).toEqual(audited.map((model) => `${STARTER} ${model}`));
    },
  );

  it('rejects a disabled starter with OwnerDisabledError', async () => {
    const library = createLibraryDouble();
    const ids = seed(library, HAIKU);
    const deps = {
      library,
      access: createAccessGateDouble({
        prices: { [HAIKU]: PRICE },
        refusedOwners: [STARTER],
      }),
      providers: createProviderRegistryDouble({ anthropic: 'ready' }),
    };

    const source: StartSource = {
      kind: 'record',
      recordId: ids.agent,
      expected: 'agent',
    };

    await expect(
      resolveStart({ ownerId: STARTER, source, callerModel: null }, deps),
    ).rejects.toBeInstanceOf(OwnerDisabledError);
  });
});
