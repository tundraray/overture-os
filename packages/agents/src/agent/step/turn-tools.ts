import { type RecordHeader } from '../../start/record-library';
import type { StepContext } from '@overture-os/runtime';

import { runtimeToolsOf } from '../../tools/agents/runtime-tools';
import { createLoadToolsTool, loadedTools } from '../../tools/load-tools';
import type { ToolDeclaration } from '../../tools/tool';
import { procedureReadTool } from '../../tools/procedure-read-only';
import {
  type ConnectableServer,
  isMcp,
  type SessionTool,
  sessionToolOf,
} from '../../tools/tool-registry';
import { agentOwner, type SessionHistory } from '../agent-state';
import type { BaseAgent } from '../base-agent';
import { ownToolsOf, skillScriptToolsOf } from '../own-tools';
import { skillScriptsOf, type StepSkills, stepSkills } from './skill-block';

/**
 * The tools of an agent's step (tool-declaration.md, the turn's list): assembled at the step's start, never stored.
 */
export interface TurnTools {
  /** The agent's declaration with the catalogue lines read at the turn's start (`offeredDeclaration`): it selects the tools. */
  readonly declaration: ToolDeclaration;
  /** The runtime tools, the agent's own tools and the external tools; a call runs only from these. */
  readonly tools: readonly SessionTool[];
  /** The declared servers the owner may still connect: `connect_server` lists them (personal-token KD-2). */
  readonly connectable: readonly ConnectableServer[];
}

/**
 * Assembles the tools of a step at its start: the owner's list (`listVisible`) and the declaration from it,
 * then the three groups the declaration selects — the runtime tools bound to the agent's launch context
 * (`runtimeToolsOf`), its own tools (`ownToolsOf`) and the external tools the registry gives by the owner's rights
 * (`toolsFor`). The log names every tool and counts each group; never an argument or a secret.
 */
export async function assembleTurnTools(
  agent: Pick<
    BaseAgent,
    | 'library'
    | 'registry'
    | 'runtimeTools'
    | 'ownTools'
    | 'kindOwnTools'
    | 'caller'
    | 'offeredDeclaration'
  >,
  ctx: StepContext,
): Promise<TurnTools> {
  const startedAt = Date.now();
  const listed = await agent.library.listVisible(agentOwner(ctx));
  const declaration = await agent.offeredDeclaration(ctx, listed);
  const { caller } = agent;
  const runtime = runtimeToolsOf(agent.runtimeTools, declaration, caller);
  const own = ownToolsOf(agent.ownTools, agent.kindOwnTools, declaration);
  const external = await agent.registry.toolsFor(agentOwner(ctx), declaration);
  const tools = [...runtime, ...own, ...external.tools];
  ctx.logger.info('turn tools assembled', {
    agentId: ctx.taskId,
    rootId: ctx.rootId,
    parentId: ctx.parentId,
    ownerId: ctx.ownerId,
    stepNo: ctx.stepNo,
    depth: caller.depth,
    versionId: caller.run.version.id,
    runName: caller.run.name,
    listed: listed.length,
    runtime: runtime.length,
    own: own.length,
    external: external.tools.length,
    tools: tools.map((tool) => tool.name),
    connectable: external.connectable.map(({ server }) => server),
    durationMs: Date.now() - startedAt,
  });
  return { declaration, tools, connectable: external.connectable };
}

/** The tools of one step, the owner's list they were described from and the skills the step loaded. */
export interface StepTools {
  /**
   * What the task's owner may use, read for this step (`listVisible`): records are data, so one created or edited
   * earlier in the turn is here. `read_skill` and a start by name pick their record from it (plugins
   * design-skills.md, KD-2).
   */
  readonly listed: readonly RecordHeader[];
  /**
   * The step's tools a call runs from (deferred-tools KD-3): the turn's list, described from `listed`, the tools of
   * the loaded skills' scripts and `load_tools` — every allowed deferred tool, loaded or not.
   */
  readonly tools: readonly SessionTool[];
  /**
   * What the model is shown, before the offer rules (`offeredTools`): `tools` without the deferred tools, then the
   * loaded deferred tools in the order of first loading.
   */
  readonly offered: readonly SessionTool[];
  readonly skills: StepSkills;
}

/**
 * The tools of one step: the owner's list read now, the turn's tools described from it — whom the agent may start,
 * the skill catalogue (`offeredDeclaration`) — and the scripts of the skills the step has loaded: the preloaded ones
 * and those a `read_skill` of the history read, so a skill read in this turn gives its scripts from the next step on
 * (plugins design-skills.md, KD-5). Which tools there are stays the turn's: a description changes, the set does not.
 * With a deferred tool on the step — an MCP tool or a tool registered `deferred` — `load_tools` carries their
 * catalogue, and the model is shown only the deferred tools a `load_tools` of the history loaded; a call still runs from every tool of the step. With a
 * server the owner may connect, `connect_server` lists them next to `load_tools` (personal-token KD-2).
 */
export async function stepToolsOf(
  agent: Pick<
    BaseAgent,
    'library' | 'ownTools' | 'definition' | 'offeredDeclaration' | 'caller'
  >,
  ctx: StepContext,
  turn: TurnTools,
  view: SessionHistory,
): Promise<StepTools> {
  const startedAt = Date.now();
  const listed = await agent.library.listVisible(agentOwner(ctx));
  const declaration = await agent.offeredDeclaration(ctx, listed);
  const skills = await stepSkills(
    agent,
    agent.definition.skills,
    view,
    listed,
    agentOwner(ctx),
  );
  const turnTools = turn.tools.map((tool) =>
    isMcp(tool) ? tool : sessionToolOf(tool.tool, tool.kind, declaration),
  );
  const deferredTools = turnTools
    .filter(isDeferred)
    .filter((tool) => procedureReadTool(tool, agent.caller) !== null);
  const loadTools =
    deferredTools.length === 0
      ? []
      : [sessionToolOf(createLoadToolsTool(deferredTools), 'own', declaration)];
  const [firstConnectable, ...otherConnectable] = turn.connectable;
  const connectTools =
    firstConnectable === undefined
      ? []
      : [
          sessionToolOf(
            agent.ownTools.connectServer([
              firstConnectable,
              ...otherConnectable,
            ]),
            'own',
            declaration,
          ),
        ];
  const scriptTools = skillScriptToolsOf(
    agent.ownTools,
    skillScriptsOf(ctx, skills.loaded),
    declaration,
  );
  // The history the model sees, the fork's prefix included (KD-4).
  const loaded = loadedTools(
    [...(view.forkPrefix?.entries ?? []), ...view.entries],
    deferredTools,
  );
  ctx.logger.info('step list read', {
    agentId: ctx.taskId,
    rootId: ctx.rootId,
    ownerId: ctx.ownerId,
    stepNo: ctx.stepNo,
    listed: listed.length,
    loadedSkills: skills.loaded.length,
    catalogueLines: deferredTools.length,
    loadedTools: loaded.map((tool) => tool.name),
    durationMs: Date.now() - startedAt,
  });
  return {
    listed,
    skills,
    tools: [...turnTools, ...loadTools, ...connectTools, ...scriptTools],
    offered: [
      ...turnTools.filter((tool) => !isDeferred(tool)),
      ...loadTools,
      ...connectTools,
      ...scriptTools,
      ...loaded,
    ],
  };
}

/** A tool the model is shown only by its catalogue line until a `load_tools` call loads it. */
function isDeferred(tool: SessionTool): boolean {
  return isMcp(tool) || tool.tool.deferred === true;
}
