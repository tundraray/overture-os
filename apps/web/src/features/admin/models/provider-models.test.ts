import { describe, expect, it } from 'vitest';
import { ApiRequestError } from '@/lib/api/api-request';
import { addRefusalOf } from './provider-models';

const refusal = (
  status: number,
  code: string | undefined,
  { message, model }: { message?: string; model?: string } = {},
): ApiRequestError =>
  new ApiRequestError({
    kind: 'http',
    method: 'POST',
    path: '/api/admin/models',
    status,
    code,
    bodyMessage: message,
    model,
  });

// AC-16.4: the server's answer to "Add" becomes the row and field it names, the row of a taken model, or the form's.
describe('addRefusalOf', () => {
  it.each([
    [
      'a chat price names the third row and its field',
      refusal(400, 'VALIDATION_FAILED', {
        message: 'models.2.prices.outputUsdPerMTok: Too small',
      }),
      {
        target: 'field',
        row: 2,
        field: 'outputUsdPerMTok',
        text: 'Too small',
      },
    ],
    [
      'an embedding price sits at the top of its model',
      refusal(400, 'VALIDATION_FAILED', {
        message: 'models.0.inputUsdPerMTok: Required',
      }),
      { target: 'field', row: 0, field: 'inputUsdPerMTok', text: 'Required' },
    ],
    [
      'a long-request price and the first of several issues',
      refusal(400, 'VALIDATION_FAILED', {
        message:
          'models.11.longContext.prices.cacheReadUsdPerMTok: Too small; models.12.name: Too long',
      }),
      {
        target: 'field',
        row: 11,
        field: 'long.cacheReadUsdPerMTok',
        text: 'Too small',
      },
    ],
    [
      'a field the row does not draw is the form error',
      refusal(400, 'VALIDATION_FAILED', {
        message: 'models.1.reasoningLevels: Invalid option',
      }),
      { target: 'form' },
    ],
    [
      'a taken id names the model',
      refusal(409, 'MODEL_ID_TAKEN', { model: 'kimchi/glm-5.3' }),
      { target: 'taken', model: 'kimchi/glm-5.3' },
    ],
    [
      'a provider that does not take the model is the form error',
      refusal(422, 'MODEL_PROVIDER_INVALID', { model: 'kimchi/glm-5.3' }),
      { target: 'form' },
    ],
    [
      'an unknown refusal is the form error',
      refusal(500, undefined),
      {
        target: 'form',
      },
    ],
    [
      'a failure without an answer is the form error',
      new Error('boom'),
      {
        target: 'form',
      },
    ],
  ])('%s', (_, error, expected) => {
    expect(addRefusalOf(error)).toEqual(expected);
  });
});
