import {
  modelProvider,
  type ModelChoice,
  type MyModel,
  type ReasoningLevel,
} from '@overture-os/contracts';

/**
 * The choice that goes to the server for `model` at `level` (turn-context KD-1, AC-02.5): a model without the reasoning
 * mark — or one the list no longer holds — goes with `off`, which the server would otherwise refuse
 * (`reasoning_not_supported`). One rule for a started conversation's save and a new conversation's first message.
 */
export function choiceFor(
  models: readonly MyModel[],
  model: string,
  level: ReasoningLevel,
): ModelChoice {
  const reasons = models.some((row) => row.model === model && row.reasoning);
  return { model, reasoning: reasons ? level : 'off' };
}

/** The model answers now: its provider is ready and its quota is not spent (model-picker.md, item 8). */
export const isWorking = (row: MyModel): boolean =>
  row.unavailableReason === null && !row.exhausted;

const byProviderThenName = (a: MyModel, b: MyModel): number =>
  modelProvider(a.model).localeCompare(modelProvider(b.model)) ||
  a.name.localeCompare(b.name);

/**
 * The menu's model rows (model-picker.md, items 7 and 8): working models by provider, then by name; the ones that do
 * not work after them; the conversation's own model first when it does not work.
 */
export function menuRows(
  models: readonly MyModel[],
  current: string | null,
): MyModel[] {
  const working = models.filter(isWorking).sort(byProviderThenName);
  const down = models.filter((row) => !isWorking(row)).sort(byProviderThenName);
  const own = down.find((row) => row.model === current);
  return own === undefined
    ? [...working, ...down]
    : [own, ...working, ...down.filter((row) => row !== own)];
}
