import {
  ReasoningLevelSchema,
  recommendedReasoningLevel,
  type ModelChoice,
  type ModelReasoningLevel,
  type ModelUnavailableReason,
  type MyModel,
  type ReasoningLevel,
} from '@overture-os/contracts';

/**
 * Why a place does not let a model be chosen (model-catalogue MK-07, MC-6, MC-7): its provider or its own switch, a
 * user's quota used up, or no tool calling.
 */
export type ModelChoiceReason =
  ModelUnavailableReason | 'quota_exhausted' | 'tools_not_supported';

/**
 * Where a model is chosen (model-catalogue MK-07): an agent's model — the agent editor and the conversation's menu,
 * which run agents on a user's money; a grant, which gives a right to any chat model; a default model.
 */
export type ModelPlace = 'agent' | 'grant' | 'default';

/** What each place checks beyond the provider and the model's own switch. */
const PLACE_CHECKS: Readonly<
  Record<ModelPlace, { quota: boolean; tools: boolean }>
> = {
  agent: { quota: true, tools: true },
  grant: { quota: false, tools: false },
  default: { quota: false, tools: true },
};

/** The first reason the model cannot be chosen at `place`: the provider and the model's switch, the quota, the tools. */
export function choiceReason(
  model: { exhausted?: boolean; toolCalling?: boolean },
  readiness: ModelUnavailableReason | null,
  place: ModelPlace,
): ModelChoiceReason | null {
  if (readiness !== null) return readiness;
  const checks = PLACE_CHECKS[place];
  if (checks.quota && model.exhausted === true) return 'quota_exhausted';
  if (checks.tools && model.toolCalling === false) return 'tools_not_supported';
  return null;
}

/**
 * The choice that goes to the server for `model` at `level` (turn-context KD-1, model-catalogue AC-09.3): `level`
 * when the model has it, else the model's recommended level — `off` for a model without levels or one the list no
 * longer holds. The server refuses any other level (`reasoning_not_supported`). One rule for a started conversation's
 * save and a new conversation's first message.
 */
export function choiceFor(
  models: readonly MyModel[],
  model: string,
  level: ReasoningLevel,
): ModelChoice {
  const levels =
    models.find((row) => row.model === model)?.reasoningLevels ?? [];
  const kept = level !== 'off' && levels.includes(level);
  return {
    model,
    reasoning: kept ? level : recommendedReasoningLevel(levels),
  };
}

/** A model of the menu with why it cannot be chosen (model-catalogue MC-6, AC-18.7); `null` — it can. */
export type MenuModel = { model: MyModel; reason: ModelChoiceReason | null };

/** The conversation runs the main agent on the user's money: the menu checks what an agent's model is checked for. */
export const menuReason = (row: MyModel): ModelChoiceReason | null =>
  choiceReason(row, row.unavailableReason, 'agent');

/** Working models before the others, each by name. */
const byNameWorkingFirst = (a: MenuModel, b: MenuModel): number =>
  Number(a.reason !== null) - Number(b.reason !== null) ||
  a.model.name.localeCompare(b.model.name);

/**
 * The menu's models (model-catalogue KD-2, model-picker.md items 6, 7, 9): main models on top, working first, by name;
 * the rest for «More models». Without main models `main` is empty and `others` holds every model — the list on top,
 * with no «More models»; with only main models `others` is empty, and there is no «More models» either. A disabled
 * model is gone, except the conversation's own; the conversation's model that does not work stands first on top.
 */
export function modelMenu(
  models: readonly MyModel[],
  current: string | null,
): { main: MenuModel[]; others: MenuModel[] } {
  const shown = models
    .filter(
      (row) =>
        row.unavailableReason !== 'model_disabled' || row.model === current,
    )
    .map((row) => ({ model: row, reason: menuReason(row) }));
  if (!shown.some((row) => row.model.main)) return { main: [], others: shown };
  const own = shown.find(
    (row) => row.model.model === current && row.reason !== null,
  );
  const main = shown
    .filter((row) => row.model.main && row !== own)
    .sort(byNameWorkingFirst);
  return {
    main: own === undefined ? main : [own, ...main],
    others: shown.filter((row) => !row.model.main && row !== own),
  };
}

/** A level of the «Depth» submenu with its marks (model-picker.md, items 14 and 15). */
export type DepthItem = {
  level: ModelReasoningLevel;
  recommended: boolean;
  costliest: boolean;
};

/**
 * The «Depth» submenu (model-catalogue KD-2, AC-18.5): the model's levels ascending; «recommended» on the platform's
 * recommended level, «costliest» on the last one when there are two or more.
 */
export function depthItems(
  levels: readonly ModelReasoningLevel[],
): DepthItem[] {
  const recommended = recommendedReasoningLevel(levels);
  const sorted = [...levels].sort(
    (a, b) =>
      ReasoningLevelSchema.options.indexOf(a) -
      ReasoningLevelSchema.options.indexOf(b),
  );
  return sorted.map((level, index) => ({
    level,
    recommended: level === recommended,
    costliest: sorted.length > 1 && index === sorted.length - 1,
  }));
}

/**
 * Display formatters shared by the sub-agent's chat, the feed and the tool-call block: one place decides
 * how a model, a duration and a failure reason read (agent-status.md, tool-call.md, UXRD MC-8, MC-14, MC-18).
 * Status labels (MC-3) and the composer placeholder (MC-12) are the `agents` messages.
 */

/** The model family of `formatModel` with its first letter capital: a name, not a phrase. */
function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const MODEL_FAMILY = /(?:^|\/)claude-([a-z]+)-/;

/**
 * What a place that already reads the models knows (model-providers design-web.md, KD-6): the models with
 * their titles and the default chat model — its id, `null` while none is chosen, absent when not read.
 */
export type ModelNames = {
  models: readonly { model: string; name: string }[];
  defaultModel?: string | null;
};

/**
 * The one label of a model (KD-6, UXRD MC-8). A model in `names` reads by its title; otherwise
 * `anthropic/claude-haiku-5-5` → «Haiku» (the segment after `claude-`, capitalised, no version) and any
 * other id as it is.
 */
export function formatModel(modelId: string, names?: ModelNames): string {
  const named = names?.models.find((row) => row.model === modelId);
  if (named !== undefined) return named.name;
  const family = MODEL_FAMILY.exec(modelId)?.[1];
  if (family === undefined) return modelId;
  return capitalize(family);
}
