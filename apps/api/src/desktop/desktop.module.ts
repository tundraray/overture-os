import { Module } from '@nestjs/common';

import { DesktopActions } from './desktop-actions';
import { DesktopChannels } from './desktop-channels';
import { DesktopCommandsController } from './desktop-commands.controller';
import { DesktopTurns } from './desktop-turns';
import { DesktopTurnsController } from './desktop-turns.controller';

/** The channel to the users' desktop apps with the actions and the CLI turns that run over it, which the agents take as ports. */
@Module({
  controllers: [DesktopCommandsController, DesktopTurnsController],
  providers: [DesktopChannels, DesktopActions, DesktopTurns],
  exports: [DesktopActions, DesktopChannels, DesktopTurns],
})
export class DesktopModule {}
