import { Module } from '@nestjs/common';

import { AgentsModule } from '../agents/agents.module';
import { IdentityModule } from '../identity/identity.module';
import { SettingsModule } from '../settings/settings.module';

import { AdminLibraryController } from './admin-library.controller';
import { LibraryController } from './library.controller';
import { LibraryModule } from './library.module';
import { PersonalInstructionsTool } from './tools/personal-instructions-tool';
import { RecordTools } from './tools/record-tools';

/**
 * The library's routes: the controllers import `AgentsModule` for the MCP registry and the default model, which
 * `LibraryModule` may not import because the agents import it for the library port. The main chat's five record tools
 * (`RecordTools`) and `set_personal_instructions` (`PersonalInstructionsTool`) are provided here.
 */
@Module({
  imports: [LibraryModule, AgentsModule, IdentityModule, SettingsModule],
  controllers: [LibraryController, AdminLibraryController],
  providers: [RecordTools, PersonalInstructionsTool],
})
export class LibraryApiModule {}
