import { z } from 'zod';
import {
  CHAT_BUILTIN_KEY,
  CliExecutorSchema,
  isTrainingBuiltin,
  MentionRefSchema,
  sameMentionRef,
  type ChipRecord,
  type RecordSummary,
} from '@overture-os/contracts';

/**
 * "Use in chat": a skill the viewer sees goes in as the message's chip whatever its auto-invocation; an agent only
 * when it is the viewer's or offered in chat; an app never — it is opened, not run.
 */
export function canUseInChat(
  record: Pick<
    RecordSummary,
    'kind' | 'builtinKey' | 'mine' | 'offerInChat' | 'missingRights'
  >,
): boolean {
  if (record.kind === 'skill') return true;
  if (record.kind === 'app') return false;
  if (
    record.builtinKey === CHAT_BUILTIN_KEY ||
    isTrainingBuiltin(record.builtinKey)
  )
    return false;
  if (!record.mine && !record.offerInChat) return false;
  return !record.missingRights.some(
    (right) => right.subagent === null && Boolean(right.model),
  );
}

export const TEST_RUN_ACTION = 'test_run';
export type ActionChip = { action: typeof TEST_RUN_ACTION };

/** The CLI a new chat starts with: the agent of its plugin. */
export const CliChipSchema = z.object({
  cli: CliExecutorSchema,
  id: z.string(),
  name: z.string(),
});
export type CliChip = z.infer<typeof CliChipSchema>;

/** A chip of a composer: a library record, any number of them in one field, or the action or the CLI, which stand alone. */
export type SeedChip = ChipRecord | ActionChip | CliChip;

export const isActionChip = (chip: SeedChip): chip is ActionChip =>
  'action' in chip;

export const isCliChip = (chip: SeedChip): chip is CliChip => 'cli' in chip;

export const isRecordChip = (chip: SeedChip): chip is ChipRecord =>
  !isActionChip(chip) && !isCliChip(chip);

/** `added` after `chips`, a record already there standing once; a chip that stands alone and records replace each other. */
export const withChips = (
  chips: readonly SeedChip[],
  added: readonly SeedChip[],
): readonly SeedChip[] => {
  const records = chips.filter(isRecordChip);
  const addedRecords = added.filter(isRecordChip);
  if (records.length < chips.length || addedRecords.length < added.length)
    return added;
  return [
    ...records,
    ...addedRecords.filter(
      (chip) => !records.some((other) => other.id === chip.id),
    ),
  ];
};

export const PillSchema = z.object({
  ref: MentionRefSchema,
  title: z.string(),
});

/** A mention in the field before its message goes (composer-context KD-2): the reference and the title of its list row. */
export type Pill = z.infer<typeof PillSchema>;

/** `added` after `pills`; a thing already mentioned stays once (UXRD MN-01, «Выбор»). */
export const withPills = (
  pills: readonly Pill[],
  added: readonly Pill[],
): Pill[] =>
  added.reduce<Pill[]>(
    (all, pill) =>
      all.some((other) => sameMentionRef(other.ref, pill.ref))
        ? all
        : [...all, pill],
    [...pills],
  );
