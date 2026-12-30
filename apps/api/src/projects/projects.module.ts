import { Module } from '@nestjs/common';

import { ChatModule } from '../chat/chat.module';
import { LibraryModule } from '../library/library.module';
import { SpaceModule } from '../space/space.module';

import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';

/** Projects: their list, name, holders and the settings a user keeps in each, with its conversations and documents. */
@Module({
  imports: [ChatModule, LibraryModule, SpaceModule],
  controllers: [ProjectsController],
  providers: [ProjectsService],
  exports: [ProjectsService],
})
export class ProjectsModule {}
