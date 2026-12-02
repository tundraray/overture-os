import { Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import {
  ConversationFiles,
  FileNameSchema,
  fileLimitBytes,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import type { FileSummary } from '@overture-os/contracts';
import type { Response } from 'express';
import multer, { MulterError } from 'multer';
import { loggedRoute } from '../common/logged-route';
import type { AuthedRequest } from '../identity/auth-user';
import { chatRoute, fileTooLarge, httpError } from './chat.errors';

/** The part of the form that carries the file. */
const FILE_PART = 'file';

/**
 * Reads the one part `file` of a `multipart/form-data` body into memory, its name as UTF-8, and stops keeping bytes
 * once the file is larger than `maxFileMb` (binary-route.md): 413 FILE_TOO_LARGE; any other part, a second file, no
 * file or a name `FileNameSchema` refuses — 400 VALIDATION_FAILED. A body the parser cannot read (a malformed part
 * header, a control character in the file name, a cut-off form) is also 400 VALIDATION_FAILED: with memory storage
 * the parser reports nothing but the request's own faults; the server's failures come after it, in the upload.
 * Resolves with the file and its checked name.
 */
function receiveFile(
  req: AuthedRequest,
  res: Response,
  maxFileMb: number,
  logger: Logger,
): Promise<{ file: Express.Multer.File; name: string }> {
  const accept = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: fileLimitBytes(maxFileMb),
      files: 1,
      fields: 0,
      parts: 1,
    },
    defParamCharset: 'utf8',
  }).single(FILE_PART);
  return new Promise((resolve, reject) => {
    accept(req, res, (error: unknown) => {
      if (error instanceof MulterError)
        reject(
          error.code === 'LIMIT_FILE_SIZE'
            ? fileTooLarge(maxFileMb)
            : httpError('VALIDATION_FAILED'),
        );
      else if (error !== undefined) {
        logger.warn('file upload body not readable', {
          ownerId: req.user.id,
          error,
        });
        reject(httpError('VALIDATION_FAILED'));
      } else {
        const name = FileNameSchema.safeParse(req.file?.originalname);
        if (req.file === undefined || !name.success)
          reject(httpError('VALIDATION_FAILED'));
        else resolve({ file: req.file, name: name.data });
      }
    });
  });
}

/**
 * Upload of a conversation file (conversation-files design-server.md, KD-1, KD-3, Flow 1): before any message and any
 * conversation, owned by the employee of the session. The limit of `file_settings` is read for this request. The log
 * record holds the file's id, name, kind and size, never its bytes (NFR-01).
 */
@Controller('files')
export class FilesController {
  private readonly logger: Logger;

  constructor(
    @Inject(ConversationFiles) private readonly files: ConversationFiles,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'chat.files' });
  }

  /** 201 with the summary of the file. */
  @Post()
  @HttpCode(201)
  upload(
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<FileSummary> {
    const ownerId = req.user.id;
    return loggedRoute(
      this.logger,
      {
        route: 'POST /files',
        fields: { ownerId },
        work: async () => {
          const { file, name } = await receiveFile(
            req,
            res,
            await this.files.maxFileMb(),
            this.logger,
          );
          return this.files.upload({
            ownerId,
            name,
            bytes: file.buffer,
            declaredType: file.mimetype,
          });
        },
        outcomeOf: ({ id, name, kind, size }) => ({
          fileId: id,
          name,
          kind,
          size,
        }),
      },
      chatRoute(),
    );
  }
}
