// self-learning / memory - API integration (real AppModule + real Postgres, workers on, scripted model)
// Design Doc: docs/features/self-learning/design-memory.md, Test Strategy UC-2 (an employee's memory reaches nobody else), UC-3
//   (rights on the two screens).
//
// Harness: one `createTestApp({ workers: true })`; each run is a deep agent started from the employee's chat (`runAgent`), its
//   answers scripted by its brief. Two employees run one self-learning deep agent of Anya's: the copy in a plugin she leads, gives
//   Boris and both turned on (`sharedAgent`).
//
// Not repeated here: versions, the check of a write, history, revert and erase, and another employee's "My memory" record by id
//   (memory-hygiene MH-1 – MH-4); the memory of a training tree (training TR-1: the trainer's reads leave out the employee's memory,
//   a replay's `remember` writes nothing); a default agent with the flag (unit `save-rules.spec.ts`). The size and order rule of the
//   memory index has no test.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runModel } from './support/access';
import { expectError } from './support/api';
import {
  agentMemory,
  employee,
  memoryCall,
  type MemoryWorld,
  myMemory,
  openMemoryWorld,
  runAgent,
  sharedAgent,
} from './support/memory';
import { apiRequest, createEmployee } from './support/session';

const TEST_TIMEOUT_MS = 300_000;

const HOW = 'How to search orders';
const HOW_TEXT = 'First search_orders, then get_order';
const ANYA_PREFERENCE = 'Anya asks for a report as a table';
const ANYA_PREFERENCE_TEXT = 'Table: order, amount, status';
const TEMPORARY = 'Temporary note';

let world: MemoryWorld | undefined;

function theWorld(): MemoryWorld {
  if (world === undefined) throw new Error('the world is not set up');
  return world;
}

describe('self-learning / memory - a run keeps the agent memory for everyone and the employee memory for its owner only', () => {
  beforeAll(async () => {
    world = await openMemoryWorld(runModel('haiku-memory'));
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    await world?.close();
  }, TEST_TIMEOUT_MS);

  // UC-1, UC-2. Catches: a record of scope user written where another employee's run reads it (index or read_memory) or lists it
  //   ("My memory"); an agent record that does not reach the next employee's run; a record the agent forgot that leaves the list
  //   instead of staying there as deleted.
  it(
    "MEM-1: Anya's run remembers in both scopes and forgets; Boris's run of the same agent sees the agent record and never Anya's; each employee lists only their own records",
    async () => {
      const w = theWorld();
      const anya = await employee(w);
      const boris = await employee(w);
      const record = await sharedAgent(w, anya, [boris]);

      await runAgent(w, {
        session: anya,
        record,
        question: `Orders of Anya ${record.id}`,
        answers: [
          {
            calls: [
              memoryCall('remember', 'agent', HOW, { text: HOW_TEXT }),
              memoryCall('remember', 'user', ANYA_PREFERENCE, {
                text: ANYA_PREFERENCE_TEXT,
              }),
              memoryCall('remember', 'user', TEMPORARY, {
                text: 'will go soon',
              }),
            ],
          },
          { calls: [memoryCall('forget', 'user', TEMPORARY, { version: 1 })] },
          { text: 'Remembered.' },
        ],
      });

      const borisRun = await runAgent(w, {
        session: boris,
        record,
        question: `Orders of Boris ${record.id}`,
        answers: [
          {
            calls: [
              memoryCall('read_memory', 'agent', HOW),
              memoryCall('read_memory', 'user', ANYA_PREFERENCE),
            ],
          },
          { text: 'Read it.' },
        ],
      });

      // Boris's index names the agent record and nothing of Anya's
      const instructions = borisRun.instructions[0] ?? '';
      expect(instructions).toContain(HOW);
      expect(instructions).not.toContain(ANYA_PREFERENCE);
      expect(instructions).not.toContain(TEMPORARY);
      expect(
        borisRun.results
          .filter((result) => result.tool === 'read_memory')
          .map((result) => [result.outcome, result.text]),
      ).toEqual([
        ['success', expect.stringContaining(HOW_TEXT)],
        ['empty', 'There is no such record'],
      ]);

      // "My memory": the forgotten record marked deleted (changed last, so first) and the live one, Boris's none; the agent's
      //   memory holds the agent record only
      expect(
        (await myMemory(w, anya)).records.map(({ description, deleted }) => [
          description,
          deleted,
        ]),
      ).toEqual([
        [TEMPORARY, true],
        [ANYA_PREFERENCE, false],
      ]);
      expect((await myMemory(w, boris)).records).toEqual([]);
      expect(
        (await agentMemory(w, anya, record.id)).records.map(
          ({ description }) => description,
        ),
      ).toEqual([HOW]);
    },
    TEST_TIMEOUT_MS,
  );

  // UC-3; plugins KD-7. Catches: the agent's memory open to an employee who only runs the agent — a recipient of the plugin it
  //   is in — or closed to the plugin's lead or to the admin who sees it in the panel; an agent the employee does not see
  //   answered as forbidden instead of missing.
  it(
    "MEM-2: a plugin agent's memory is open to the plugin's lead and to an admin, 403 MEMORY_FORBIDDEN to its recipient who runs it, 404 to one who does not see it",
    async () => {
      const w = theWorld();
      const anya = await employee(w);
      const boris = await employee(w);
      const outsider = await createEmployee(w.harness.app, w.admin);
      w.made.users.push(outsider.id);
      const record = await sharedAgent(w, anya, [boris]);
      const path = `/library/${record.id}/memory`;

      for (const session of [anya, w.admin])
        await agentMemory(w, session, record.id);
      expect(
        (await expectError(apiRequest(w.harness.app, boris, 'get', path), 403))
          .errorCode,
      ).toBe('MEMORY_FORBIDDEN');
      expect(
        (
          await expectError(
            apiRequest(w.harness.app, outsider, 'get', path),
            404,
          )
        ).errorCode,
      ).toBe('RECORD_NOT_FOUND');
    },
    TEST_TIMEOUT_MS,
  );
});
