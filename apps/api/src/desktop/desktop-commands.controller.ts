import {
  Body,
  Controller,
  HttpCode,
  Inject,
  Param,
  Post,
  Sse,
  type MessageEvent,
} from '@nestjs/common';
import { defer, finalize, type Observable } from 'rxjs';

import type { DesktopAddress } from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  DesktopCommandResultSchema,
  type DesktopCommandResult,
} from '@overture-os/contracts';

import { ZodValidationPipe } from '../common/zod-validation.pipe';

import { DesktopChannels } from './desktop-channels';
import { DesktopSession } from './desktop-session.decorator';

/** The commands of the desktop app: the stream it takes them from and the answers it gives. */
@Controller('desktop/commands')
export class DesktopCommandsController {
  private readonly logger: Logger;

  constructor(
    private readonly channels: DesktopChannels,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'desktop.commands' });
  }

  @Sse()
  commands(
    @DesktopSession() address: DesktopAddress,
  ): Observable<MessageEvent> {
    return defer(() => {
      this.logger.info('desktop channel opened', { ...address });
      return this.channels.open(address);
    }).pipe(
      finalize(() =>
        this.logger.info('desktop channel closed', { ...address }),
      ),
    );
  }

  @HttpCode(204)
  @Post(':commandId/result')
  answer(
    @DesktopSession() address: DesktopAddress,
    @Param('commandId') commandId: string,
    @Body(new ZodValidationPipe(DesktopCommandResultSchema))
    result: DesktopCommandResult,
  ): void {
    this.channels.answer(address, commandId, result);
  }
}
