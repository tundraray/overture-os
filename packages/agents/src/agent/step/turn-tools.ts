import { type RecordHeader } from '../../start/record-library';
import type { StepContext } from '@overture-os/runtime';

import { runtimeToolsOf } from '../../tools/agents/runtime-tools';
import { loadedTools, loadToolsTool } from '../../tools/load-tools';
import type { AgentTool } from '../../tools/tool';
import {
  type ConnectableServer,
  isMcp,
  type SessionTool,
  sessionToolOf,
} from '../../tools/tool-registry';
import { agentOwner, type SessionHistory } from '../agent-state';
import type { BaseAgent } from '../base-agent';
import { ownToolsOf, skillScriptToolsOf } from '../own-tools';
import { candidateTools } from './offered-tools';
import { skillScriptsOf, type StepSkills, stepSkills } from './skill-block';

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
 * gives by the owner's rights (`toolsFor`) — then `load_tools` for an agent that declares something to load (servers,
 * deferred tools or skills) and `connect_server` for one that declares servers, whatever the owner may use of them now.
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
   * The step's tools a call runs from: the turn's list and the tools of the loaded skills' scripts — every allowed
   * deferred tool, loaded or not.
   */
  readonly tools: readonly SessionTool[];
  /** Those of `tools` this agent may ever call (`candidateTools`): the model is told of these only. */
  readonly candidates: readonly SessionTool[];
  /** The deferred candidates: the lists of tools to load name them, and `load_tools` finds a name among them. */
  readonly loadable: readonly SessionTool[];
  /**
   * What the model is shown, before the offer rules (`offeredTools`): the candidates that are not deferred, then the
   * loaded deferred ones in the order of first loading.
   */
  readonly offered: readonly SessionTool[];
  readonly skills: StepSkills;
}

/**
 * The tools of one step: the owner's list read now, the turn's tools and the scripts of the skills the step has
 * loaded: the preloaded ones and those a `read_skill` of the history read, so a skill read in this turn gives its
 * scripts from the next step on. The candidates are chosen here, once; of the deferred ones the model is shown only
 * those a `load_tools` of the history loaded, while a call still runs from every tool of the step.
 */
export async function stepToolsOf(
  agent: Pick<
    BaseAgent,
    'library' | 'ownTools' | 'definition' | 'declaration' | 'caller'
  >,
  ctx: StepContext,
  turn: Pick<TurnTools, 'tools'>,
  view: SessionHistory,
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
  const tools = [
    ...turn.tools,
    ...skillScriptToolsOf(
      agent.ownTools,
      skillScriptsOf(ctx, skills.loaded),
      agent.declaration,
    ),
  ];
  const candidates = candidateTools(tools, agent.caller);
  const loadable = candidates.filter(isDeferred);
  // The history the model sees, the fork's prefix included.
  const loaded = loadedTools(
    [...(view.forkPrefix?.entries ?? []), ...view.entries],
    loadable,
  );
  const candidateNames = new Set(candidates.map((tool) => tool.name));
  ctx.logger.info('step list read', {
    agentId: ctx.taskId,
    rootId: ctx.rootId,
    ownerId: ctx.ownerId,
    stepNo: ctx.stepNo,
    listed: listed.length,
    loadedSkills: skills.loaded.length,
    candidates: candidates.length,
    neverCalled: tools
      .map((tool) => tool.name)
      .filter((name) => !candidateNames.has(name)),
    loadable: loadable.length,
    loadedTools: loaded.map((tool) => tool.name),
    durationMs: Date.now() - startedAt,
  });
  return {
    listed,
    skills,
    tools,
    candidates,
    loadable,
    offered: [...candidates.filter((tool) => !isDeferred(tool)), ...loaded],
  };
}

/** A tool the model is told of only by its line in a list until a `load_tools` call loads it. */
function isDeferred(tool: SessionTool): boolean {
  return isMcp(tool) || tool.tool.deferred === true;
}
