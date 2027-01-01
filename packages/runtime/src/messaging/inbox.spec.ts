import { silentLogger } from '@overture-os/common/testing';
import {
  CHILD_FINISHED_KIND,
  type ChildFinishedPayload,
} from '@overture-os/contracts';
import { fixtureId } from '@overture-os/contracts/testing';

import { Inbox } from './inbox';

const PARENT = {
  taskId: fixtureId(1),
  type: 'agent',
  ownerId: 'owner',
  status: 'waiting',
  waitReason: 'messages',
  stepNo: 2,
  deletedAt: null,
};

/** The queue of a parent that waits for messages while `atWork` children of the ended child's group have not finished. */
function inboxWith(atWork: number, pending: readonly object[] = []) {
  const row = async () => PARENT;

  const args = [
    {},
    { insert: async () => 1, listPending: async () => pending },
    { hold: row, signal: async () => undefined, transition: row },
    { findOwned: row, countUnfinishedInGroup: async () => atWork },
    silentLogger,
    { inboxPayloadMaxBytes: 1000 },
  ] as unknown as ConstructorParameters<typeof Inbox>;

  return new Inbox(...args);
}

const childEnd = (status: ChildFinishedPayload['status']) => ({
  kind: CHILD_FINISHED_KIND,
  payload: { taskId: fixtureId(2), status, durationMs: 1 },
});

// Catches: a parent woken by every child of a group, which pays for a model call each, and one that sleeps over the last
// child, a failure or a message; the two rules, for a message that comes and for those a step finds, drifting apart.
describe('what wakes a task that waits for messages', () => {
  it.each([
    ['a completed child while others of its group work', 'completed', 1, false],
    ['the last completed child of the group', 'completed', 0, true],
    ['a failed child while others work', 'failed', 1, true],
    ['a stopped child while others work', 'stopped', 1, true],
  ] as const)('%s', async (_, status, atWork, wakes) => {
    const message = childEnd(status);

    const { woken } = await inboxWith(atWork).insertMessage({
      recipientId: PARENT.taskId,
      ownerId: PARENT.ownerId,
      ...message,
    });

    expect(woken).toBe(wakes);

    expect(await inboxWith(atWork, [message]).hasWaking(PARENT.taskId)).toBe(
      wakes,
    );
  });

  it('a message of the user, alone or behind a report that waits for its group', async () => {
    const message = { kind: 'user_message', payload: { text: 'hi' } };

    const { woken } = await inboxWith(1).insertMessage({
      recipientId: PARENT.taskId,
      ownerId: PARENT.ownerId,
      ...message,
    });

    expect(woken).toBe(true);

    expect(
      await inboxWith(1, [childEnd('completed'), message]).hasWaking(
        PARENT.taskId,
      ),
    ).toBe(true);
  });
});
