import type { StepContext } from '@overture-os/runtime';

import { callAddress } from '../../apps/call-address';
import type { NewHistoryEntry } from '../../session/history';
import type { RequestTool, StateSection } from '../../session/history-entries';
import { isLocalAction, type SessionTool } from '../../tools/tool-registry';
import type { AgentState } from '../agent-state';
import type { BaseAgent } from '../base-agent';
import { constantPrompt } from '../platform-rules';
import { type RequestState, requestStateOf } from '../rules/request-start';
import {
  requestTools,
  startTools,
  toolsToLoad,
  unavailableTools,
} from '../rules/request-tools';
import { catalogueSections, unavailableSections } from './catalogue-sections';
import { entriesOf } from './deliver';
import { hiddenMaterialSection } from './message-materials';
import { modeSections } from './mode-sections';
import { attendanceOf, messageMarksOf } from './offered-tools';
import { skillSections } from './skill-block';
import { listSections, readLists } from './state-message';
import { type StepTools, stepToolsOf, type TurnTools } from './turn-tools';

/**
 * What a step with no open call read once, before it chose its work: the model step and the compaction step take their
 * request from it and read none of it again.
 */
export interface StepRequest {
  /** The entries of the messages the step delivers, not written yet. */
  readonly delivered: readonly NewHistoryEntry[];
  /** The tools a call runs from now; the request does not carry them. */
  readonly tools: StepTools;
  /** The computer the calls of the user's local actions go to; absent without one and without such actions. */
  readonly installationId?: string;
  /** The tool list of the step's request and of the summary asked by it: the start and the openings after it. */
  readonly list: readonly RequestTool[];
  /** The start of the request and what changed since it. */
  readonly state: RequestState;
}

/**
 * The entries a model step adds before its call, in order: the prelude, the platform message about what changed, the
 * messages it delivers. The words of the user come last, so the model answers them and not the platform.
 */
export function stepEntries(
  prelude: readonly NewHistoryEntry[],
  request: Pick<StepRequest, 'state' | 'delivered'>,
): NewHistoryEntry[] {
  const { change } = request.state;
  return [
    ...prelude,
    ...(change === null ? [] : [change]),
    ...request.delivered,
  ];
}

/**
 * The computer of the last message to the agent or to an agent above it; a message the step delivers is later than any
 * written one. Read only for an agent that has an action to run there.
 */
async function computerOf(
  agent: Pick<BaseAgent, 'messageRows'>,
  ctx: Pick<StepContext, 'taskId'>,
  tools: readonly SessionTool[],
  delivered: readonly NewHistoryEntry[],
): Promise<Pick<StepRequest, 'installationId'>> {
  if (!tools.some(isLocalAction)) return {};
  const taken = delivered.findLast((entry) => entry.kind === 'user_message');
  const address = callAddress({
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
  return address.kind === 'computer'
    ? { installationId: address.installationId }
    : {};
}

/** A section of one text; none for `null`, the empty one. */
function sectionOf(key: string, text: string | null): StateSection[] {
  return text === null ? [] : [{ key, text }];
}

/**
 * Reads what the step's request is made of. The delivered entries count as written: a file attached to a message is in
 * the file list, and the zone and the marks are of the turn the message starts. Every section of the state is read here
 * and nowhere else in the step, in the order the model gets them.
 */
export async function readStepRequest(
  agent: BaseAgent,
  ctx: StepContext,
  state: Omit<AgentState, 'session' | 'calls'>,
  turn: TurnTools,
): Promise<StepRequest> {
  const startedAt = Date.now();
  const delivered = await entriesOf(agent, ctx);
  // The turn's tools with the scripts of the skills the step loaded and the owner's records: read once for the
  // sections and the calls, never kept.
  const tools = await stepToolsOf(agent, ctx, turn, state);
  const computer = await computerOf(agent, ctx, tools.tools, delivered);
  const { scheduleId, planMode, awaitsTrainer, written } = await messageMarksOf(
    agent,
    ctx,
    delivered,
  );
  const attendance = await attendanceOf(agent, scheduleId);
  const instructions = await agent.instructionBlocks(ctx);
  const memory = await agent.promptBlocks.memory(agent.caller, ctx.logger);
  const context = await agent.promptBlocks.turnContext(ctx, scheduleId);
  const lists = await readLists(agent, ctx, delivered);
  const lines = await agent.catalogueLines(ctx, tools.listed);

  // The list comes before the sections: they name the tools it lacks and those of it that cannot be called now.
  const { candidates } = tools;
  const history = [...(state.forkPrefix?.entries ?? []), ...state.entries];
  const start = state.requestStart ?? {
    tools: startTools({ ordinary: tools.ordinary, candidates, history }),
    seq: state.lastSeq,
  };
  const list = requestTools(start, state.entries);
  const unavailable = unavailableTools({ candidates, start, history });

  const request = requestStateOf({
    stored: state.requestStart,
    entries: state.entries,
    lastSeq: state.lastSeq,
    now: {
      tools: start.tools,
      prompt: constantPrompt(agent),
      sections: [
        ...sectionOf('organisation', instructions.organisation),
        ...sectionOf('personal', instructions.personal),
        ...skillSections(ctx, agent.definition.skills, tools.skills),
        ...sectionOf('memory', memory),
        ...sectionOf('turn', context.block),
        ...listSections(lists),
        ...catalogueSections({
          lines,
          candidates,
          toLoad: toolsToLoad({ candidates, start, entries: state.entries }),
          connectable: turn.connectable,
        }),
        ...unavailableSections(unavailable),
        ...hiddenMaterialSection(written, state.entries),
        ...modeSections({ planMode, awaitsTrainer, attendance }),
      ],
      timeZone: context.timeZone,
    },
  });
  // Names, keys and lengths only: the texts hold the user's instructions, memory and files.
  ctx.logger.info('request state read', {
    agentId: ctx.taskId,
    rootId: ctx.rootId,
    ownerId: ctx.ownerId,
    stepNo: ctx.stepNo,
    start: request.kind,
    ...(request.kind === 'built'
      ? {
          startTools: start.tools.map(({ name }) => name),
          loadedBefore: start.tools.filter(({ loaded }) => loaded).length,
        }
      : {}),
    tools: list.length,
    unavailable,
    onComputer: computer.installationId !== undefined,
    startSeq: request.start.seq,
    promptChars: request.start.prompt.length,
    startSections: request.start.sections.map(({ key, text }) => ({
      key,
      chars: text.length,
    })),
    changedSections: (request.change?.content.sections ?? []).map(
      ({ key, text, gone }) => ({ key, chars: text.length, gone }),
    ),
    durationMs: Date.now() - startedAt,
  });
  return { delivered, tools, ...computer, list, state: request };
}
