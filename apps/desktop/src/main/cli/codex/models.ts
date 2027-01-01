import type { z } from 'zod';

import type { CliTurnRun } from '../adapter';

import type { Connection } from './connection';
import { ModelsSchema, SettingsSchema } from './protocol';

type Page = z.infer<typeof ModelsSchema>;

/** The models the program offers, page by page. */
export async function readModels(program: Connection): Promise<Page['data']> {
  const models: Page['data'] = [];
  let cursor: string | null = null;

  do {
    const page: Page = await program.call(
      'model/list',
      { cursor },
      ModelsSchema,
    );

    models.push(...page.data);
    cursor = page.nextCursor;
  } while (cursor !== null);

  return models;
}

export type ModelChoice = { model?: string; effort?: string };

/**
 * The model and the level of a turn. A new session takes the user's defaults by itself; a continued one would keep
 * those of its last turn, so there they are named.
 */
export async function modelChoice(
  program: Connection,
  { folder, session, model, effort }: CliTurnRun,
): Promise<ModelChoice> {
  if (!session || (model !== null && effort !== null)) {
    return {
      ...(model !== null && { model }),
      ...(effort !== null && { effort }),
    };
  }

  const { config } = await program.call(
    'config/read',
    { cwd: folder },
    SettingsSchema,
  );

  const models = await readModels(program);

  const name =
    model ?? config.model ?? models.find(({ isDefault }) => isDefault)?.id;

  return {
    model: name,
    effort:
      effort ??
      config.model_reasoning_effort ??
      models.find(({ id }) => id === name)?.defaultReasoningEffort,
  };
}
