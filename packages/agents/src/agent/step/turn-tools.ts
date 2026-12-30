import { type RecordHeader } from '../../start/record-library';
import type { StepContext } from '@overture-os/runtime';

import {
  actionAvailability,
  type ComputerFacts,
  NO_COMPUTER,
} from '../../apps/action-check';
import { type CallAddress, callAddress } from '../../apps/call-address';
import type { NewHistoryEntry } from '../../session/history';
import { runtimeToolsOf } from '../../tools/agents/runtime-tools';
import { loadToolsTool } from '../../tools/load-tools';
import { skillScriptTools } from '../../tools/skill-script-tools';
import type { AgentTool } from '../../tools/tool';
import {
  type ConnectableServer,
  type ActionTool,
  isDeferred,
  isLocalAction,
  type SessionTool,
  sessionToolOf,
} from '../../tools/tool-registry';
import { agentOwner, type SessionHistory } from '../agent-state';
import type { BaseAgent } from '../base-agent';
import { ownToolsOf } from '../own-tools';
import { candidateTools } from './offered-tools';
import { type StepSkills, stepSkills } from './skill-block';

/**
 * The tools of an agent's step (tool-declaration.md, the turn's list): assembled at the step's start, never stored.
 */
export interface TurnTools {
  /** The runtime tools, the agent's own tools and the external tools; a call runs only from these. */
  readonly tools: readonly SessionTool[];
  /** The declared servers the owner may still connect. */
  readonly connectable: readonly ConnectableServer[];
}

/**
 * Assembles the tools of a step at its start: the three groups the agent's declaration selects — the runtime tools
 * bound to its launch context (`runtimeToolsOf`), its own tools (`ownToolsOf`) and the external tools the registry
 * gives by the owner's rights (`toolsFor`) — then `load_tools` for an agent that has something to load (the actions of
 * plugins, on or off now, declared servers, deferred tools or skills) and `connect_server` for one that declares
 * servers, whatever the owner may use of them now.
 * The log names every tool and counts each group; never an argument or a secret.
 */
export async function assembleTurnTools(
  agent: Pick<
    BaseAgent,
    | 'registry'
    | 'runtimeTools'
    | 'ownTools'
    | 'kindOwnTools'
    | 'caller'
    | 'declaration'
    | 'definition'
    | 'usesPluginActions'
  >,
  ctx: StepContext,
): Promise<TurnTools> {
  const startedAt = Date.now();
  const { caller, declaration } = agent;
  const runtime = runtimeToolsOf(agent.runtimeTools, declaration, caller);
  const own = ownToolsOf(agent.ownTools, agent.kindOwnTools, declaration);
  const external = await agent.registry.toolsFor(agentOwner(ctx), declaration);
  const declaresServers = declaration.servers.length > 0;
  const loads =
    agent.usesPluginActions ||
    declaresServers ||
    agent.definition.skills.length > 0 ||
    external.tools.some(isDeferred);
  const reaching: AgentTool[] = [
    ...(loads ? [loadToolsTool] : []),
    ...(declaresServers ? [agent.ownTools.connectServer] : []),
  ];
  const tools = [
    ...runtime,
    ...own,
    ...external.tools,
    ...reaching.map((tool) => sessionToolOf(tool, 'own', declaration)),
  ];
  ctx.logger.info('turn tools assembled', {
    agentId: ctx.taskId,
    rootId: ctx.rootId,
    parentId: ctx.parentId,
    ownerId: ctx.ownerId,
    stepNo: ctx.stepNo,
    depth: caller.depth,
    versionId: caller.run.version.id,
    runName: caller.run.name,
    runtime: runtime.length,
    own: own.length + reaching.length,
    external: external.tools.length,
    tools: tools.map((tool) => tool.name),
    connectable: external.connectable.map(({ server }) => server),
    durationMs: Date.now() - startedAt,
  });
  return { tools, connectable: external.connectable };
}

/** The tools of one step, the owner's list and the skills the step loaded. */
export interface StepTools {
  /**
   * What the task's owner may use, read once for this step (`listVisible`): records are data, so one created or edited
   * earlier in the turn is here. `read_skill` and a start by name pick their record from it.
   */
  readonly listed: readonly RecordHeader[];
  /**
   * The step's tools a call runs from: the turn's list, the tools of the loaded skills' scripts and the actions of the
   * enabled plugins — every allowed deferred tool, loaded or not, and an action that does not run now too, so its call
   * gets the reason.
   */
  readonly tools: readonly SessionTool[];
  /**
   * Those of `tools` this agent may ever call (`candidateTools`), without the actions that do not run now: the start
   * of a request is built from them, the lists of tools to load name them, and `load_tools` finds a name among them.
   */
  readonly candidates: readonly SessionTool[];
  /**
   * The candidates the agent has for itself: neither deferred nor a script of a skill it read. A new start holds them
   * without loading.
   */
  readonly ordinary: readonly SessionTool[];
  readonly skills: StepSkills;
  /** The owner sees the project of the conversation; read only while a plugin with actions is on. */
  readonly projectOpen: boolean;
  /** The computer the new calls of the user's local actions go to, and what runs on it now. */
  readonly computer: ComputerFacts;
}

/**
 * The computer of the last message to the agent or to an agent above it; a message the step delivers is later than any
 * written one.
 */
export async function addressOf(
  agent: Pick<BaseAgent, 'messageRows'>,
  ctx: Pick<StepContext, 'taskId'>,
  delivered: readonly NewHistoryEntry[],
): Promise<CallAddress> {
  const taken = delivered.findLast((entry) => entry.kind === 'user_message');
  return callAddress({
    kind: 'agent',
    lastMessages:
      taken === undefined
        ? await agent.messageRows.lastSentFrom(ctx.taskId)
        : [
            {
              createdAt: new Date(),
              installationId: taken.content.installationId,
            },
          ],
  });
}

/** The computer the agent's local actions go to and what runs there; asked only for an agent that has such an action. */
async function computerOf(
  agent: Pick<BaseAgent, 'messageRows' | 'localActions'>,
  ctx: Pick<StepContext, 'taskId' | 'rootId' | 'ownerId'>,
  actions: readonly ActionTool[],
  delivered: readonly NewHistoryEntry[],
): Promise<ComputerFacts> {
  const local = actions.filter(isLocalAction);
  if (local.length === 0) return NO_COMPUTER;
  return agent.localActions.computer({
    ownerId: agentOwner(ctx),
    address: await addressOf(agent, ctx, delivered),
    projectId: await agent.localActions.projectOf(ctx.rootId),
    actions: local.map(({ action }) => action.declared.name),
  });
}

/** The actions of the plugins the owner's list shows as turned on, for an agent that uses them. */
export function actionToolsOf(
  agent: Pick<BaseAgent, 'usesPluginActions' | 'pluginActions'>,
  listed: readonly RecordHeader[],
): ActionTool[] {
  return agent.usesPluginActions
    ? listed.flatMap(({ id, pluginActions }) =>
        pluginActions === undefined
          ? []
          : agent.pluginActions.toolsOf(id, pluginActions),
      )
    : [];
}

/** Whether the owner sees the project of the conversation. */
export async function projectOpenTo(
  agent: Pick<BaseAgent, 'conversationRows'>,
  ctx: Pick<StepContext, 'taskId' | 'rootId' | 'ownerId'>,
): Promise<boolean> {
  const closed = await agent.conversationRows.closedRoots(
    [ctx.rootId],
    agentOwner(ctx),
  );
  return closed.length === 0;
}

/**
 * The tools of one step: the owner's list read now, the turn's tools and the scripts of the skills the step has
 * loaded: the preloaded ones and those a `read_skill` of the history read, so a skill read in this turn gives its
 * scripts from the next step on; then the actions of the plugins the list shows as turned on. The candidates are chosen
 * here, once. A call runs from every tool of the step, whatever list the request carries: that one is `requestTools`,
 * and rights never change it. `delivered` — the entries of the messages the step delivers, not written yet.
 */
export async function stepToolsOf(
  agent: Pick<
    BaseAgent,
    | 'library'
    | 'ownTools'
    | 'definition'
    | 'caller'
    | 'usesPluginActions'
    | 'pluginActions'
    | 'conversationRows'
    | 'messageRows'
    | 'localActions'
  >,
  ctx: StepContext,
  turn: Pick<TurnTools, 'tools'>,
  view: SessionHistory,
  delivered: readonly NewHistoryEntry[],
): Promise<StepTools> {
  const startedAt = Date.now();
  const listed = await agent.library.listVisible(agentOwner(ctx));
  const skills = await stepSkills(
    agent,
    agent.definition.skills,
    view,
    listed,
    agentOwner(ctx),
  );
  const { codeRun } = agent.ownTools;
  const actions = actionToolsOf(agent, listed);
  const projectOpen = actions.length === 0 || (await projectOpenTo(agent, ctx));
  const computer = await computerOf(agent, ctx, actions, delivered);
  const baseTools = [
    ...turn.tools,
    ...skillScriptTools(codeRun, skills.loaded),
  ];
  const tools = [...baseTools, ...actions];
  const candidates = candidateTools(
    [
      ...baseTools,
      ...actions.filter(
        ({ action }) =>
          actionAvailability(action.declared, { projectOpen, computer })
            .available,
      ),
    ],
    agent.caller,
  );
  const preloaded = new Set(skills.preloaded.map(({ id }) => id));
  const readScripts = new Set(
    skillScriptTools(
      codeRun,
      skills.loaded.filter(({ id }) => !preloaded.has(id)),
    ).map((tool) => tool.name),
  );
  const candidateNames = new Set(candidates.map((tool) => tool.name));
  ctx.logger.info('step list read', {
    agentId: ctx.taskId,
    rootId: ctx.rootId,
    ownerId: ctx.ownerId,
    stepNo: ctx.stepNo,
    listed: listed.length,
    actions: actions.length,
    projectOpen,
    onComputer: computer.address.kind === 'computer',
    loadedSkills: skills.loaded.map((skill) => ({
      skillId: skill.recordId,
      versionId: skill.id,
      scripts: skill.content.scripts.length,
    })),
    candidates: candidates.length,
    neverCalled: tools
      .map((tool) => tool.name)
      .filter((name) => !candidateNames.has(name)),
    durationMs: Date.now() - startedAt,
  });
  return {
    listed,
    skills,
    projectOpen,
    computer,
    tools,
    candidates,
    ordinary: candidates.filter(
      (tool) => !isDeferred(tool) && !readScripts.has(tool.name),
    ),
  };
}
