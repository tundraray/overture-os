import { describe, expect, it } from 'vitest';

import { ApiRequestError } from '@overture-os/client';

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

// the server's answer to "Add" becomes the row and field it names, the row of a taken model, or the form's.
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
      'a taken id names the model',
      refusal(409, 'MODEL_ID_TAKEN', { model: 'kimchi/glm-5.3' }),
      { target: 'taken', model: 'kimchi/glm-5.3' },
    ],
    [
      'an unknown refusal is the form error',
      refusal(500, undefined),
      {
        target: 'form',
      },
    ],
  ])('%s', (_, error, expected) => {
    expect(addRefusalOf(error)).toEqual(expected);
  });
});
