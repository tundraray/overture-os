import { describe, expect, it } from 'vitest';

import type { TrackerTaskStatus } from '@overture-os/contracts';

import { isOverdue } from './overdue';

const TODAY = '2026-12-10';

describe('a task is overdue', () => {
  it.each<[string, string | null, TrackerTaskStatus, boolean]>([
    ['yesterday, to do', '2026-12-09', 'todo', true],
    ['today, to do', '2026-12-10', 'todo', false],
    ['yesterday, done', '2026-12-09', 'done', false],
    ['yesterday, cancelled', '2026-12-09', 'cancelled', false],
    ['no due date', null, 'todo', false],
  ])('%s', (_case, dueDate, status, expected) => {
    expect(isOverdue({ dueDate, status }, TODAY)).toBe(expected);
  });
});
