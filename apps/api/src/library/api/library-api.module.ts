import { Module } from '@nestjs/common';

import { AgentsModule } from '../../agents';
import { IdentityModule } from '../../identity';
import { SettingsModule } from '../../settings';
import { LibraryModule } from '../index';

import { AdminLibraryController } from './admin-library.controller';
import { LibraryController } from './library.controller';
import { PersonalInstructionsTool } from './personal-instructions-tool';
import { RecordTools } from './record-tools';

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
