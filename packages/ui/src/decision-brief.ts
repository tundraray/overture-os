import { z } from 'zod';

import {
  AGENTS_BRIEF_CONFIRMATION,
  type Confirmation,
} from '@overture-os/contracts';

export const BRIEF_PARTS = ['question', 'boundaries', 'result'] as const;
export type BriefField = (typeof BRIEF_PARTS)[number];
export type BriefText = Record<BriefField, string>;

/**
 * `start_deep_agent` arguments as the confirmation carries them, and the brief card content of the same
 * shape: the deep agent's name travels inside `args` and goes back unchanged with the three fields
 * (design-runtime.md).
 */
const BriefSchema = z.object({
  deepAgent: z.string().min(1),
  question: z.string(),
  boundaries: z.string(),
  result: z.string(),
});

/** The call's files (conversation-files KD-6): an edited brief sends them back unchanged, the card does not show them. */
const BriefArgsSchema = BriefSchema.extend({
  files: z.array(z.string()).optional(),
});

type Brief = {
  deepAgent: string;
  files: readonly string[] | undefined;
  text: BriefText;
};

export const pickText = (value: BriefText): BriefText => ({
  question: value.question,
  boundaries: value.boundaries,
  result: value.result,
});

/**
 * The brief of an `agents.brief` confirmation; null when the shape is not the built one, and the card
 * then shows the request as an action (tool and arguments), which can still be decided.
 */
export function briefOf(confirmation: Confirmation): Brief | null {
  if (confirmation.kind !== AGENTS_BRIEF_CONFIRMATION) return null;
  const args = BriefArgsSchema.safeParse(confirmation.args);
  const content = BriefSchema.safeParse(confirmation.content);
  if (!args.success || !content.success) {
    return null;
  }
  return {
    deepAgent: args.data.deepAgent,
    files: args.data.files,
    text: pickText(content.data),
  };
}
