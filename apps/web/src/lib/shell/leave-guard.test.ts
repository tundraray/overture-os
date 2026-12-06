import { describe, expect, it } from 'vitest';
import {
  createLeaveGuard,
  SCREEN_EDIT,
  type LeaveGuard,
  type LeaveSubject,
} from '@/lib/shell/leave-guard';

type Outcome = {
  leave: boolean;
  /** The keys still held after the answer. */
  held: string[];
  question: LeaveSubject | null;
};

const RECORD: LeaveSubject = { kind: 'record', name: 'Log review' };
const PLAN: LeaveSubject = { kind: 'document', title: 'Plan' };
const NOTES: LeaveSubject = { kind: 'document', title: 'Notes' };
const PLAN_KEY = 'document:t1:1';
const NOTES_KEY = 'document:t1:2';

/** Each row drives a fresh guard and returns the answer of its question. */
const cases: Array<
  [
    title: string,
    run: (guard: LeaveGuard) => Promise<boolean>,
    expected: Outcome,
  ]
> = [
  [
    'screen key, nothing held: leaves without a question',
    (guard) => guard.confirmLeave(),
    { leave: true, held: [], question: null },
  ],
  [
    'screen key, released before navigating: leaves without a question',
    (guard) => {
      guard.hold(SCREEN_EDIT, RECORD);
      guard.release(SCREEN_EDIT);
      return guard.confirmLeave();
    },
    { leave: true, held: [], question: null },
  ],
  [
    'screen key, «Stay»: stays and keeps the hold',
    (guard) => {
      guard.hold(SCREEN_EDIT, RECORD);
      const answer = guard.confirmLeave();
      expect(guard.getState().question).toEqual(RECORD);
      guard.answer(false);
      return answer;
    },
    { leave: false, held: [SCREEN_EDIT], question: null },
  ],
  [
    'screen key, released while asking: the question closes with «leave»',
    (guard) => {
      guard.hold(SCREEN_EDIT, RECORD);
      const answer = guard.confirmLeave();
      guard.release(SCREEN_EDIT);
      return answer;
    },
    { leave: true, held: [], question: null },
  ],
  [
    'a key that is not held: answered at once, the other stays held',
    (guard) => {
      guard.hold(NOTES_KEY, NOTES);
      return guard.confirmLeave(PLAN_KEY);
    },
    { leave: true, held: [NOTES_KEY], question: null },
  ],
  [
    'a held key, «leave»: only it is released, the other stays held',
    (guard) => {
      guard.hold(PLAN_KEY, PLAN);
      guard.hold(NOTES_KEY, NOTES);
      const answer = guard.confirmLeave(NOTES_KEY);
      expect(guard.getState().question).toEqual(NOTES);
      guard.answer(true);
      return answer;
    },
    { leave: true, held: [PLAN_KEY], question: null },
  ],
  [
    'no key with two held: names the first, «leave» releases both',
    (guard) => {
      guard.hold(PLAN_KEY, PLAN);
      guard.hold(NOTES_KEY, NOTES);
      const answer = guard.confirmLeave();
      expect(guard.getState().question).toEqual(PLAN);
      guard.answer(true);
      return answer;
    },
    { leave: true, held: [], question: null },
  ],
  [
    'a held key, «Stay»: nothing is released',
    (guard) => {
      guard.hold(PLAN_KEY, PLAN);
      guard.hold(NOTES_KEY, NOTES);
      const answer = guard.confirmLeave(PLAN_KEY);
      guard.answer(false);
      return answer;
    },
    { leave: false, held: [PLAN_KEY, NOTES_KEY], question: null },
  ],
];

// custom-agents KD-4, document-coediting KD-2, DC-3: a question about one tab never asks about or releases another's edit.
describe('leaveGuard', () => {
  it.each(cases)('%s', async (_title, run, expected) => {
    const guard = createLeaveGuard();

    const leave = await run(guard);

    const { held, question } = guard.getState();
    expect({ leave, held: held.map((edit) => edit.key), question }).toEqual(
      expected,
    );
  });
});
