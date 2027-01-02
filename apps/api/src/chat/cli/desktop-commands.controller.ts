import {
  Body,
  Controller,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Sse,
  type MessageEvent,
} from '@nestjs/common';
import { defer, finalize, switchMap, type Observable } from 'rxjs';

import { CliHistory, type DesktopAddress } from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  DesktopCommandResultSchema,
  DesktopCommandsQuerySchema,
  type DesktopCommandResult,
  type DesktopCommandsQuery,
} from '@overture-os/contracts';

import { ZodValidationPipe } from '../../common';
import { DesktopChannels, DesktopSession } from '../../desktop';

/** The commands of the desktop app: the stream it takes them from and the answers it gives. */
@Controller('desktop/commands')
export class DesktopCommandsController {
  private readonly logger: Logger;

  constructor(
    private readonly channels: DesktopChannels,
    private readonly cliHistory: CliHistory,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'desktop.commands' });
  }

  /** The turns of the CLIs another run of the app left open are closed before the app hears that it is connected. */
  @Sse()
  commands(
    @DesktopSession() address: DesktopAddress,
    @Query(new ZodValidationPipe(DesktopCommandsQuerySchema))
    { runId }: DesktopCommandsQuery,
  ): Observable<MessageEvent> {
    return defer(() => this.cliHistory.closeLostTurns(address, runId)).pipe(
      switchMap(() => {
        this.logger.info('desktop channel opened', { ...address, runId });
        return this.channels.open(address);
      }),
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
