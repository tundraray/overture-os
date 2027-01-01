import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import { ApiRequestError } from '@overture-os/client';

import { ReplyError } from '@ui/shared/reply-error';

const meta = preview.meta({
  title: 'Blocks/Chat notices/Reply error',
  component: ReplyError,
  args: {
    reason: null,
    model: 'anthropic/claude-haiku-4-5',
    isLast: true,
    retryable: true,
    agentName: null,
    onRetry: () => Promise.resolve(),
  },
  parameters: {
    docs: {
      description: {
        component: [
          'The block under a failed reply.',
          '',
          "- The text is fixed by the failure's reason; the error of a server or model is never shown.",
          '- "Try again" only on the last message, while the conversation allows it; after the step limit it reads "Continue".',
          '- The text is an alert. When the button leaves, because the retry started or the conversation moved on, focus goes to the text.',
          '- While retrying the button stays focusable with `aria-disabled`.',
        ].join('\n'),
      },
    },
  },
});

export const Retryable = meta.story();

export const StepLimit = meta.story({ args: { reason: 'turn_limit' } });

export const NotRetryable = meta.story({
  args: { reason: 'quota_exhausted', retryable: false },
});

export const Retrying = meta.story({
  args: { onRetry: () => new Promise(() => undefined) },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
  },
});

export const RetryFailed = meta.story({
  args: { onRetry: fn(() => Promise.reject(new Error('offline'))) },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
  },
});

export const MovedOn = meta.story({
  args: {
    onRetry: () =>
      Promise.reject(
        new ApiRequestError({
          kind: 'http',
          method: 'POST',
          path: '/api/threads/t1/retry',
          status: 409,
          code: 'RETRY_NOT_AVAILABLE',
        }),
      ),
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
  },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
