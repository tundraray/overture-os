import { Module } from '@nestjs/common';
import { DesktopActions } from './desktop-actions';
import { DesktopChannels } from './desktop-channels';
import { DesktopCommandsController } from './desktop-commands.controller';

/** The channel to the users' desktop apps and the actions that run over it, which the agents take as a port. */
@Module({
  controllers: [DesktopCommandsController],
  providers: [DesktopChannels, DesktopActions],
  exports: [DesktopActions],
})
export class DesktopModule {}
