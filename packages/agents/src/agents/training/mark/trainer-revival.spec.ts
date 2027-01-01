import { silentLogger } from '@overture-os/common/testing';

import { refuseTrainerRevival } from './trainer-revival';

// Catches: a chat that revives its trainer past the training right or beside another working run.
it.each([
  ['the user may train and has no other run', true, undefined, null],
  [
    'another run works',
    true,
    { threadId: 'chat-2', title: 'Invoices' },
    /already creates and tests an agent in the conversation "Invoices"/,
  ],
  ['the training right is gone', false, undefined, /no longer has the right/],
])(
  'the revival of a finished trainer: %s',
  async (_, mayTrain, running, why) => {
    const refusal = await refuseTrainerRevival(
      {
        trainingRows: { runningTestRun: async () => running },
        logger: silentLogger,
      },
      { trainingId: 'trainer-1', ownerId: 'user-1', mayTrain },
    );

    if (why === null) expect(refusal).toBeNull();
    else expect(refusal).toMatch(why);
  },
);
