import { HttpResponse } from 'msw';

/** A refusal as the API answers it; `extra` holds the fields a refusal adds to the common three. */
export const apiError = (
  status: number,
  errorCode: string,
  message: string,
  extra: Record<string, unknown> = {},
): Response =>
  HttpResponse.json(
    { statusCode: status, message, errorCode, ...extra },
    { status },
  );
