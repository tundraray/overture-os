import type { TrackerTaskView } from '@overture-os/contracts';

import type { EditedField } from './task-properties';

/** The fields a choice changes before the server answers (tracker-extras KD-5). */
export type PendingFields = Partial<Pick<TrackerTaskView, EditedField>>;

const EDITED_FIELDS: readonly EditedField[] = [
  'status',
  'priority',
  'dueDate',
  'labels',
];

/**
 * The pending edit: the fields chosen over the task read `over`, and one entry per save that still runs. A field
 * chosen twice before the first save answers has two entries.
 */
export type PendingEdit = {
  fields: PendingFields;
  saving: readonly EditedField[];
  over: TrackerTaskView;
};

/**
 * The edit on screen over `task`. It stands while a save runs — a read that lands meanwhile does not yet carry the
 * choice — and after that until a read replaces the one it was made over.
 */
export function currentEdit(
  pending: PendingEdit | null,
  task: TrackerTaskView,
): PendingEdit | null {
  return pending !== null &&
    (pending.over === task || pending.saving.length > 0)
    ? pending
    : null;
}

/** A choice of `fields` over `task`, on top of the edit still on screen, so the next choice starts from it. */
export function startEdit(
  previous: PendingEdit | null,
  task: TrackerTaskView,
  fields: PendingFields,
): PendingEdit {
  const base = currentEdit(previous, task);
  return {
    fields: { ...base?.fields, ...fields },
    saving: [...(base?.saving ?? []), ...editedKeys(fields)],
    over: task,
  };
}

/**
 * The save of `fields` answered. A refusal takes back only its own fields, and a field only when no later save of
 * it still runs; the other choices stay on screen.
 */
export function finishEdit(
  previous: PendingEdit | null,
  fields: PendingFields,
  saved: boolean,
): PendingEdit | null {
  if (previous === null) return null;
  const keys = editedKeys(fields);
  const saving = [...previous.saving];
  for (const key of keys) {
    const index = saving.indexOf(key);
    if (index >= 0) saving.splice(index, 1);
  }
  if (saved) return { ...previous, saving };
  const kept: PendingFields = { ...previous.fields };
  for (const key of keys) if (!saving.includes(key)) delete kept[key];
  return { ...previous, fields: kept, saving };
}

function editedKeys(fields: PendingFields): EditedField[] {
  return EDITED_FIELDS.filter((key) => fields[key] !== undefined);
}
