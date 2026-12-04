import { describe, expect, it } from 'vitest';
import type { TrackerTaskStatus } from '@overture-os/contracts';
import { boardColumns, dropStatus, type PendingMove } from './board-columns';

type Card = { id: string; status: TrackerTaskStatus };

/** The board as "status: ids" per column, in the column order. */
const layout = (cards: readonly Card[], pending: PendingMove | null) =>
  boardColumns(cards, pending).map(
    (column) =>
      `${column.status}: ${column.tasks.map((task) => task.id).join(' ')}`,
  );

const THREE: Card[] = [
  { id: 'a', status: 'in_progress' },
  { id: 'b', status: 'todo' },
  { id: 'c', status: 'in_progress' },
];

// AC-08.1, AC-08.2: six columns in the status order, the response's order inside a column, a pending status puts
// the card in its new column at its place by that order. Red if a pending card stays, doubles or reorders.
describe('the board lays the list out by columns', () => {
  it.each<[string, Card[], PendingMove | null, string[]]>([
    [
      'an empty response — six empty columns',
      [],
      null,
      [
        'todo: ',
        'in_progress: ',
        'in_review: ',
        'needs_decision: ',
        'done: ',
        'cancelled: ',
      ],
    ],
    [
      'two statuses — each task in its column, the response order kept',
      THREE,
      null,
      [
        'todo: b',
        'in_progress: a c',
        'in_review: ',
        'needs_decision: ',
        'done: ',
        'cancelled: ',
      ],
    ],
    [
      'a pending status — the card in the pending column at its place by the response order',
      THREE,
      { taskId: 'b', status: 'in_progress' },
      [
        'todo: ',
        'in_progress: a b c',
        'in_review: ',
        'needs_decision: ',
        'done: ',
        'cancelled: ',
      ],
    ],
    [
      'a pending status of a task not in the response — no card anywhere',
      THREE,
      { taskId: 'gone', status: 'done' },
      [
        'todo: b',
        'in_progress: a c',
        'in_review: ',
        'needs_decision: ',
        'done: ',
        'cancelled: ',
      ],
    ],
  ])('%s', (_case, cards, pending, expected) => {
    expect(layout(cards, pending)).toEqual(expected);
  });
});

// AC-08.2: a card released over another column takes its status; over its own column or outside the columns no
// move is made. Red if a release over the card's own column sends an edit.
describe('a released card', () => {
  it.each<[string, TrackerTaskStatus, string | null, TrackerTaskStatus | null]>(
    [
      [
        'over another column — takes its status',
        'todo',
        'in_progress',
        'in_progress',
      ],
      ['over its own column — no move', 'in_review', 'in_review', null],
      ['outside the columns — no move', 'todo', null, null],
    ],
  )('%s', (_case, from, over, expected) => {
    expect(dropStatus(from, over)).toBe(expected);
  });
});
