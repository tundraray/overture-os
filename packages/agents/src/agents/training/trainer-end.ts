import type { SessionPatch } from '@overture-os/db';

import type { SessionHistory } from '../base';

/** A training or a test run ended: the trainer's session closed with its turn counter reset. */
export function trainingClosedPatch(): SessionPatch {
  return { turns: 0, closed: true };
}

/**
 * The text of the model's last answer with text. The answer that carries a closing call often holds only that call,
 * its explanation written in the answer before it.
 */
export function lastAnswerText(view: SessionHistory): string {
  const answer = view.entries.findLast(
    (entry) => entry.kind === 'model_answer' && entry.content.text !== '',
  );

  return answer?.kind === 'model_answer' ? answer.content.text : '';
}
