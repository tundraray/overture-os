import { expect, it } from 'vitest';
import {
  attemptTaskSubject,
  requestedRoundSubject,
  TEST_RUN_TASK_SUBJECTS,
  TRAINING_TASK_SUBJECTS,
} from '@overture-os/contracts';
import { TestIntlProvider } from '@/test/intl';
import { renderHook } from '@/test/render';
import { useTaskSubject } from './chat-tasks';

// Catches: a task the platform wrote for the trainer shown in English on a page in another language; an agent's own
// task changed.
it("the platform's tasks of the trainer read in the page's language, an agent's own as it wrote them", () => {
  const { result } = renderHook(() => useTaskSubject(), {
    wrapper: ({ children }) => (
      <TestIntlProvider locale="ru">{children}</TestIntlProvider>
    ),
  });
  const platform = [
    ...Object.values(TEST_RUN_TASK_SUBJECTS),
    requestedRoundSubject(3),
    ...Object.values(TRAINING_TASK_SUBJECTS),
    attemptTaskSubject(2, 'propose'),
    attemptTaskSubject(2, 'replay'),
  ];

  for (const subject of platform)
    expect(result.current(subject)).not.toMatch(/[a-z]/i);
  expect(result.current(attemptTaskSubject(2, 'propose'))).toContain('2');
  expect(result.current('Attempt 2: read the logs')).toBe(
    'Attempt 2: read the logs',
  );
});
