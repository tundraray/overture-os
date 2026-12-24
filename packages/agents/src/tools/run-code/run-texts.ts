import type { FailReason } from '@overture-os/code-runner';
import type { RunInterruption } from '@overture-os/contracts';

import type { CodeRunConfig } from '../../config';
import { RESULT_NOT_FOUND } from '../results/large-result';

/** What the texts of a run name: the run settings with its result limit. */
type RunTextSettings = Omit<CodeRunConfig, 'maxConcurrent' | 'budgets'>;

/** Every text of a run that names a setting. */
export interface RunTexts {
  readonly failures: Readonly<Record<FailReason, string>>;
  readonly perUserLimit: string;
  readonly resultNotFound: string;
}

export function runTexts(settings: RunTextSettings): RunTexts {
  return {
    failures: {
      syntax: 'syntax error',
      exception: 'exception',
      timeout: `time limit exceeded (${settings.timeoutMs / 1000} s)`,
      memory: `memory limit exceeded (${settings.memoryMb} MB)`,
      result_too_large: `the result is larger than the limit (${settings.resultMaxBytes} bytes)`,
      result_not_json: 'the result cannot be converted to JSON',
      call_limit: `tool call limit exceeded (${settings.maxToolCalls})`,
      protocol: 'the executor broke the protocol',
      crashed: 'the executor process crashed',
      handler_failed: 'platform failure while handling a call from the script',
      busy: 'the code executor is busy',
      aborted: 'the run was interrupted',
    },
    perUserLimit: `concurrent run limit exceeded (${settings.maxConcurrentPerUser})`,
    resultNotFound: RESULT_NOT_FOUND,
  };
}

/** The text of a run that did not finish and may have changed something, with the warning about its calls. */
export function partlyDone(text: string): string {
  return `${text}. Some calls of the script may have been carried out: check before repeating them.`;
}

/** What the model reads for a started run that was cut off, by the cause. */
export const INTERRUPTED_RUN_TEXTS: Readonly<Record<RunInterruption, string>> =
  {
    stopped: partlyDone('the run was stopped'),
    restarted: partlyDone('the run was interrupted by a server restart'),
  };

/** What the model reads for its background script the user stopped. */
export const STOPPED_BY_USER_TEXT = `${partlyDone('the user stopped the run')} Do not start it again unless the user asks.`;

/** What the model reads instead of a result when the script goes on in the background as the task `scriptId`. */
export function inBackgroundText(scriptId: string): string {
  return [
    `The script is still running and goes on in the background; its id is "${scriptId}".`,
    'Its outcome will come to you as a message. Do not run the script again and do not poll for it.',
    'To stop it, pass this id to stop_agent.',
  ].join(' ');
}
