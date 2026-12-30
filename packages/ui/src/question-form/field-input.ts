import type { FieldDraft } from './form-draft';

/** Fields stand on `--background`, not on the stack's tint, where a field without its own fill is lost (part 12). */
export const FIELD_SURFACE = 'bg-background';

/** What a field's input receives from its row: ids, the error state and the change of its value. */
export type FieldInputProps<Draft extends FieldDraft> = {
  id: string;
  describedBy: string | undefined;
  invalid: boolean;
  disabled: boolean;
  value: Draft;
  onChange: (value: Draft) => void;
  onBlur: () => void;
};
