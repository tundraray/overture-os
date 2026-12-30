import { z } from 'zod';

import { PROJECT_FOLDER_ACTIONS } from '@overture-os/contracts';

import { cutText, tailOf } from '../tools/results/large-result';

const CUT_START = '[the start of the output is left out]\n';

/** A failed program as its computer tells of it: the value of the action as JSON. */
export const FailedProgramSchema = z
  .string()
  .transform((text, context): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      context.addIssue('Not JSON');
      return z.NEVER;
    }
  })
  .pipe(PROJECT_FOLDER_ACTIONS.run_program.value);

/**
 * The text of an action that failed on the user's computer, its secrets masked, at most about `maxChars` long. The
 * output of a program loses its start and stays whole JSON, since its last lines say what went wrong; any other text
 * loses its end.
 */
export function localFailureText(
  text: string,
  mask: (text: string) => string,
  maxChars: number,
): string {
  const { data: program } = FailedProgramSchema.safeParse(text);
  if (program === undefined) return cutText(mask(text), maxChars);
  const output = mask(program.output);
  let packed = JSON.stringify({ ...program, output });
  // Escaped characters take more room in JSON than in the output, so the tail is shortened until it fits.
  for (
    let keep = maxChars;
    packed.length > maxChars && keep >= 1;
    keep = Math.floor(keep * 0.9)
  )
    packed = JSON.stringify({
      ...program,
      output: CUT_START + tailOf(output, keep),
    });
  return packed;
}
