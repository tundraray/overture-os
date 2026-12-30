import { Module } from '@nestjs/common';
import { AgentsModule } from '../agents/agents.module';
import { IdentityModule } from '../identity/identity.module';
import { LibraryModule } from '../library/library.module';
import { ProjectsModule } from '../projects/projects.module';
import { AppsController } from './apps.controller';
import { AppsService } from './apps.service';
import { PluginActionsController } from './plugin-actions.controller';
import { PluginActionsService } from './plugin-actions.service';
import { BuildToolsRegistration } from './build-tools';

/**
 * The apps' module (port-module-split.md): it imports `AgentsModule` for the tools library, the app's store and the MCP bridge, and
 * `LibraryModule` for the save and the visibility of an app, and gives no port. It registers the main chat's app
 * build tools and serves the routes of an open app and of the shipped plugins' actions.
 */
@Module({
  imports: [IdentityModule, LibraryModule, AgentsModule, ProjectsModule],
  controllers: [AppsController, PluginActionsController],
  providers: [BuildToolsRegistration, AppsService, PluginActionsService],
})
export class AppsModule {}
