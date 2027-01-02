import { Module } from '@nestjs/common';

import { DesktopActions } from './desktop-actions';
import { DesktopChannels } from './desktop-channels';
import { DesktopCli } from './desktop-cli';

/** The channel to the users' desktop apps with the actions and the words to the CLIs that go over it, which the agents take as ports. */
@Module({
  providers: [DesktopChannels, DesktopActions, DesktopCli],
  exports: [DesktopActions, DesktopChannels, DesktopCli],
})
export class DesktopModule {}
