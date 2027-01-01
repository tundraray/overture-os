import { choosesTrainer, START_TRAINER_TOOL } from '@overture-os/contracts';
import type { MessagesRepository } from '@overture-os/db';

import type { UserMessageEntry } from '../../../session';

/** The root's last message asks for the trainer, and none was started since it. */
export async function awaitsTrainer(
  messageRows: Pick<MessagesRepository, 'succeededSinceLastMessage'>,
  rootId: string,
  last: UserMessageEntry,
): Promise<boolean> {
  return (
    choosesTrainer(last.content.tools) &&
    !(await messageRows.succeededSinceLastMessage(rootId, START_TRAINER_TOOL))
  );
}
