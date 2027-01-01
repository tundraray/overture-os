import type { HttpException } from '@nestjs/common';

import type { TestRunRunningError } from '@overture-os/contracts';

import { httpErrorWith } from '../common';

/** 409 TEST_RUN_RUNNING with the conversation the unfinished test run is in and its title. */
export function testRunRunning(
  threadId: string,
  threadTitle: string,
): HttpException {
  return httpErrorWith('TEST_RUN_RUNNING', {
    threadId,
    threadTitle,
  } satisfies Pick<TestRunRunningError, 'threadId' | 'threadTitle'>);
}

/** A version that cannot be made active; its message tells the trainer why. */
export class ActivationRefused extends Error {}
