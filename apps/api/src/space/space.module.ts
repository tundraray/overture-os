import { Module } from '@nestjs/common';

import { IdentityModule } from '../identity/identity.module';
import { LibraryModule } from '../library/library.module';

import { ItemAccess } from './item-access';
import { SpaceController } from './space.controller';
import { SpaceService } from './space.service';

/**
 * Space and the access to one document or file. The chat's routes of a document, its comments and a file take
 * `ItemAccess` from here, a project's view its documents; nothing of the chat is imported.
 */
@Module({
  imports: [IdentityModule, LibraryModule],
  controllers: [SpaceController],
  providers: [ItemAccess, SpaceService],
  exports: [ItemAccess, SpaceService],
})
export class SpaceModule {}
