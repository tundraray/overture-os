import type { HttpException } from '@nestjs/common';
import type { TestRunRunningError } from '@overture-os/contracts';
import { httpErrorWith } from '../common/api-error';

/** 409 TEST_RUN_RUNNING with the running test run's id and its conversation's title (design-trainer-dialog.md, KD-8). */
export function testRunRunning(
  testRunId: string,
  testRunTitle: string,
): HttpException {
  return httpErrorWith('TEST_RUN_RUNNING', {
    testRunId,
    testRunTitle,
  } satisfies Pick<TestRunRunningError, 'testRunId' | 'testRunTitle'>);
}
