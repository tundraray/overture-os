import { describe, expect, it } from 'vitest';

import type { TrackerTaskView } from '@overture-os/contracts';

import {
  currentEdit,
  finishEdit,
  startEdit,
  type PendingEdit,
} from './pending-edit';

/** A read of the task: only its identity matters to the pending edit. */
const read = (): TrackerTaskView => ({}) as TrackerTaskView;

type Step =
  | { start: Parameters<typeof startEdit>[2] }
  | { answer: Parameters<typeof finishEdit>[1]; saved: boolean }
  | { reread: true };

/** Runs the steps as the task screen does and returns the fields on screen over the last read. */
function onScreen(steps: readonly Step[]) {
  let task = read();
  let pending: PendingEdit | null = null;
  for (const step of steps) {
    if ('start' in step) pending = startEdit(pending, task, step.start);
    else if ('answer' in step)
      pending = finishEdit(pending, step.answer, step.saved);
    else task = read();
  }
  return currentEdit(pending, task)?.fields ?? null;
}

// tracker-extras KD-5, AC-07.4: a choice stays on screen until the server has it, and the next choice builds on it.
// Red if a read landing during a save drops the edit (a second label is sent without the first: a lost update), or
// if one refusal drops the other fields still being saved.
describe('the pending edit of the task screen', () => {
  it.each<[string, Step[], ReturnType<typeof onScreen>]>([
    [
      'a read landing during a save keeps the choice',
      [{ start: { labels: ['a'] } }, { reread: true }],
      { labels: ['a'] },
    ],
    [
      'a second label after that read is added to the first',
      [
        { start: { labels: ['a'] } },
        { reread: true },
        { start: { labels: ['a', 'b'] } },
        { answer: { labels: ['a'] }, saved: true },
        { reread: true },
      ],
      { labels: ['a', 'b'] },
    ],
    [
      'a refusal takes back only its own field',
      [
        { start: { priority: 'high' } },
        { start: { status: 'done' } },
        { answer: { status: 'done' }, saved: false },
      ],
      { priority: 'high' },
    ],
    [
      'a refused field whose later save still runs stays',
      [
        { start: { labels: ['a'] } },
        { start: { labels: ['a', 'b'] } },
        { answer: { labels: ['a'] }, saved: false },
      ],
      { labels: ['a', 'b'] },
    ],
    [
      'the first read after every save answered shows the server again',
      [
        { start: { priority: 'high' } },
        { answer: { priority: 'high' }, saved: true },
        { reread: true },
      ],
      null,
    ],
  ])('%s', (_, steps, expected) => {
    expect(onScreen(steps)).toEqual(expected);
  });
});
