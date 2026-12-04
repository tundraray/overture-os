import { Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { ConversationFiles, FileNameSchema } from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import type { FileSummary } from '@overture-os/contracts';
import type { Response } from 'express';
import { loggedRoute } from '../common/logged-route';
import type { AuthedRequest } from '../identity/auth-user';
import { chatRoute, httpError } from './chat.errors';
import { receiveForm } from './receive-form';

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
          const { file } = await receiveForm(
            req,
            res,
            { maxFileMb: await this.files.maxFileMb(), fields: 0 },
            this.logger,
          );
          const name = FileNameSchema.safeParse(file.originalname);
          if (!name.success) throw httpError('VALIDATION_FAILED');
          return this.files.upload({
            ownerId,
            name: name.data,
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
