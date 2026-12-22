import { HttpException } from '@nestjs/common';
import { z } from 'zod';
import { ZodValidationPipe } from './zod-validation.pipe';

const metadata = { type: 'body' } as const;

const captureBadRequest = (run: () => unknown): HttpException => {
  try {
    run();
  } catch (error) {
    if (error instanceof HttpException) {
      return error;
    }
    throw error;
  }
  throw new Error('Expected the pipe to throw');
};

describe('ZodValidationPipe', () => {
  it('returns the parsed data, not the original value', () => {
    const pipe = new ZodValidationPipe(
      z.object({ title: z.string().trim().min(1) }),
    );

    const result: unknown = pipe.transform(
      { title: '  Trip plan  ' },
      metadata,
    );

    expect(result).toEqual({ title: 'Trip plan' });
  });

  it('strips keys the schema does not declare', () => {
    const pipe = new ZodValidationPipe(z.object({ title: z.string() }));

    const result: unknown = pipe.transform({ title: 'x', extra: 1 }, metadata);

    expect(result).toEqual({ title: 'x' });
  });

  it('throws 400 VALIDATION_FAILED with the path of each field error and (root) for one of the whole body', () => {
    const pipe = new ZodValidationPipe(
      z
        .object({
          title: z.string().trim().min(1, 'Too short'),
          meta: z.object({ tag: z.string().min(1, 'Expected tag') }),
        })
        .refine(() => false, 'Fields do not match'),
    );

    const error = captureBadRequest(() =>
      pipe.transform({ title: '   ', meta: { tag: '' } }, metadata),
    );

    expect(error.getStatus()).toBe(400);
    expect(error.getResponse()).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      errorCode: 'VALIDATION_FAILED',
      message: [
        'title: Too short',
        'meta.tag: Expected tag',
        '(root): Fields do not match',
      ],
    });
  });
});
