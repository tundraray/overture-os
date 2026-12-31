import {
  readRunProfile,
  versionSkills,
  type TrainingReader,
} from '@overture-os/agents';
import {
  DeepAgentContentSchema,
  type TestRunView,
  type TrainingView,
} from '@overture-os/contracts';
import type { AgentVersionRow } from '@overture-os/db';
import type { Task } from '@overture-os/runtime';

/** A run's numbers as a test run's view shows them. */
export type ViewNumbers = Pick<
  TestRunView['rounds'][number],
  'errors' | 'toolCalls' | 'costUsd'
>;

/** A test run's numbers of a run from its profile: its errors of every kind, its tool calls and its cost. */
export async function viewNumbers(
  rows: Parameters<typeof readRunProfile>[0],
  tree: readonly Task[],
  runId: string,
): Promise<ViewNumbers> {
  const { errors, toolCalls, costUsd } = await readRunProfile(
    rows,
    tree,
    runId,
  );

  return {
    errors: Object.values(errors).reduce((total, count) => total + count, 0),
    toolCalls,
    costUsd,
  };
}

/** The content of a version of a trained agent. */
export function contentOf(version: Pick<AgentVersionRow, 'content'>) {
  return DeepAgentContentSchema.parse(version.content);
}

/**
 * The model, servers, prompts, scripts, procedures and skills of a version, side by side with the other on a result
 * screen, as its content holds them; the skills from the read versions of its pairs as the starter reads them, those the
 * training wrote with their content, a new version of a skill with the content `base` pins of it.
 */
export function versionTexts(
  version: Pick<AgentVersionRow, 'content'>,
  base: Pick<AgentVersionRow, 'content'> | null,
  skillRows: readonly AgentVersionRow[],
  reader: TrainingReader,
): TrainingView['base'] {
  const content = contentOf(version);
  const { model, servers, prompt, subagents, scripts, procedures } = content;
  return {
    model,
    servers,
    prompt,
    subagents: subagents.map((subagent) => ({
      name: subagent.name,
      prompt: subagent.prompt,
      model: subagent.model,
      servers: subagent.servers,
    })),
    scripts,
    procedures,
    skills: versionSkills(
      content,
      base === null ? null : contentOf(base),
      skillRows,
      reader,
    ),
  };
}

export function sum(runs: readonly (ViewNumbers | null)[]): ViewNumbers {
  return runs.reduce<ViewNumbers>(
    (total, run) =>
      run === null
        ? total
        : {
            errors: total.errors + run.errors,
            toolCalls: total.toolCalls + run.toolCalls,
            costUsd: total.costUsd + run.costUsd,
          },
    { errors: 0, toolCalls: 0, costUsd: 0 },
  );
}
