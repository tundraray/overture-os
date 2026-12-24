import {
  type ModelChoice,
  type ModelReasoningLevel,
  type MyModel,
  type ReasoningLevel,
  ReasoningLevelSchema,
  recommendedReasoningLevel,
} from '@overture-os/contracts';
import {
  choiceReason,
  type ModelChoiceReason,
} from '@/components/model-options';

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

/** What stands in the model picker's place of a started conversation (trainer-continue KD-4, Invariant 3). */
export type PickerPlace = 'skeleton' | 'none' | 'button';

/**
 * The button stands only where the user writes — a view with a chat; the skeleton only while the feed store has
 * not read the view. Without a feed store, or with a view without a chat (an agent page), there is nothing.
 */
export function pickerPlace(
  feed: { view: { kind: 'thread' | 'agent' } | null } | null,
): PickerPlace {
  if (feed === null) return 'none';
  if (feed.view === null) return 'skeleton';
  return feed.view.kind === 'thread' ? 'button' : 'none';
}
