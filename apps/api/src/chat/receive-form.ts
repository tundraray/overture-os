import type { Response } from 'express';
import multer, { MulterError } from 'multer';

import { fileLimitBytes } from '@overture-os/agents';
import type { Logger } from '@overture-os/common';

import { httpError } from '../common/api-error';
import type { AuthedRequest } from '../identity/auth-user';

import { fileTooLarge } from './chat.errors';

/** The part of the form that carries the file. */
const FILE_PART = 'file';

/** What a form may carry: the limit of its file and how many text fields besides it. */
export interface FormLimits {
  readonly maxFileMb: number;
  readonly fields: number;
}

/**
 * Reads a `multipart/form-data` body into memory: its one part `file`, the name as UTF-8, and at
 * most `fields` text fields. It stops keeping bytes once the file is larger than `maxFileMb`: 413 FILE_TOO_LARGE; any
 * other file part, a second file, more fields or no file — 400 VALIDATION_FAILED. A body the parser cannot read (a
 * malformed part header, a control character in the file name, a cut-off form) is also 400 VALIDATION_FAILED: with
 * memory storage the parser reports nothing but the request's own faults; the server's failures come after it.
 * Resolves with the file and the text fields; the caller checks the file's name and the fields it expects.
 */
export function receiveForm(
  req: AuthedRequest,
  res: Response,
  { maxFileMb, fields }: FormLimits,
  logger: Logger,
): Promise<{
  file: Express.Multer.File;
  fields: Readonly<Record<string, unknown>>;
}> {
  const accept = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: fileLimitBytes(maxFileMb),
      files: 1,
      fields,
      parts: fields + 1,
    },
    defParamCharset: 'utf8',
  }).single(FILE_PART);

  return new Promise((resolve, reject) => {
    accept(req, res, (error: unknown) => {
      if (error instanceof MulterError) {
        reject(
          error.code === 'LIMIT_FILE_SIZE'
            ? fileTooLarge(maxFileMb)
            : httpError('VALIDATION_FAILED'),
        );
      } else if (error !== undefined) {
        logger.warn('multipart body not readable', {
          ownerId: req.user.id,
          error,
        });

        reject(httpError('VALIDATION_FAILED'));
      } else if (req.file === undefined) {
        reject(httpError('VALIDATION_FAILED'));
      } else {
        resolve({
          file: req.file,
          fields: req.body as Readonly<Record<string, unknown>>,
        });
      }
    });
  });
}
