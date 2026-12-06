import { describe, expect, it } from 'vitest';
import { createEditDrafts, type EditDrafts } from '@/lib/shell/edit-drafts';
import { createLeaveGuard, type LeaveGuard } from '@/lib/shell/leave-guard';

const PLAN = 'document:t1:1';
const NOTES = 'document:t1:2';
const SAVED = { text: 'Saved text', version: 3, title: 'Plan' };

type Outcome = {
  /** Each remaining draft's key with its text and base version. */
  drafts: Record<string, { text: string; baseVersion: number }>;
  /** The keys `leaveGuard` holds. */
  held: string[];
};

/** Each row drives fresh stores; an async row awaits the employee's answer to a question. */
const cases: Array<
  [
    title: string,
    run: (drafts: EditDrafts, guard: LeaveGuard) => void | Promise<void>,
    expected: Outcome,
  ]
> = [
  [
    'start: the saved text and version, not held',
    (drafts) => drafts.start(PLAN, SAVED),
    { drafts: { [PLAN]: { text: 'Saved text', baseVersion: 3 } }, held: [] },
  ],
  [
    'changed text: held under the tab key',
    (drafts) => {
      drafts.start(PLAN, SAVED);
      drafts.update(PLAN, { text: 'Saved text, edited' });
    },
    {
      drafts: { [PLAN]: { text: 'Saved text, edited', baseVersion: 3 } },
      held: [PLAN],
    },
  ],
  [
    'text back to the base: released',
    (drafts) => {
      drafts.start(PLAN, SAVED);
      drafts.update(PLAN, { text: 'Saved text, edited' });
      drafts.update(PLAN, { text: 'Saved text' });
    },
    { drafts: { [PLAN]: { text: 'Saved text', baseVersion: 3 } }, held: [] },
  ],
  [
    'unmount without changes: the draft is gone',
    (drafts) => {
      drafts.start(PLAN, SAVED);
      drafts.dropUnchanged(PLAN);
    },
    { drafts: {}, held: [] },
  ],
  [
    'unmount with changes: the draft stays',
    (drafts) => {
      drafts.start(PLAN, SAVED);
      drafts.update(PLAN, { text: 'Edited' });
      drafts.dropUnchanged(PLAN);
    },
    { drafts: { [PLAN]: { text: 'Edited', baseVersion: 3 } }, held: [PLAN] },
  ],
  [
    '«leave» by key: only that draft is gone',
    async (drafts, guard) => {
      drafts.start(PLAN, SAVED);
      drafts.update(PLAN, { text: 'Edited plan' });
      drafts.start(NOTES, { ...SAVED, title: 'Notes' });
      drafts.update(NOTES, { text: 'Edited notes' });
      const answer = guard.confirmLeave(PLAN);
      guard.answer(true);
      await answer;
    },
    {
      drafts: { [NOTES]: { text: 'Edited notes', baseVersion: 3 } },
      held: [NOTES],
    },
  ],
  [
    '«leave» without a key: every changed draft is gone',
    async (drafts, guard) => {
      drafts.start(PLAN, SAVED);
      drafts.update(PLAN, { text: 'Edited plan' });
      drafts.start(NOTES, { ...SAVED, title: 'Notes' });
      const answer = guard.confirmLeave();
      guard.answer(true);
      await answer;
    },
    { drafts: { [NOTES]: { text: 'Saved text', baseVersion: 3 } }, held: [] },
  ],
  [
    '«Take current»: the current text and version, not held',
    (drafts) => {
      drafts.start(PLAN, SAVED);
      drafts.update(PLAN, { text: 'Edited' });
      drafts.takeCurrent(PLAN, { text: 'Agent text', version: 5 });
    },
    { drafts: { [PLAN]: { text: 'Agent text', baseVersion: 5 } }, held: [] },
  ],
];

// KD-1, Invariants 1, 2, DC-1: an edit survives its tab body unmounting; only a changed draft holds the leave question.
describe('editDrafts', () => {
  it.each(cases)('%s', async (_title, run, expected) => {
    const guard = createLeaveGuard();
    const drafts = createEditDrafts({ leaveGuard: guard });

    await run(drafts, guard);

    const shown = Object.fromEntries(
      Object.entries(drafts.getState().drafts).map(([key, draft]) => [
        key,
        { text: draft.text, baseVersion: draft.baseVersion },
      ]),
    );
    expect({
      drafts: shown,
      held: guard.getState().held.map((edit) => edit.key),
    }).toEqual(expected);
  });
});
