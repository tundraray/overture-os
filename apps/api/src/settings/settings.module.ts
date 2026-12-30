import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';

import { AdminAppearanceController } from './admin-appearance.controller';
import { AdminFilesController } from './admin-files.controller';
import { AdminInstructionsController } from './admin-instructions.controller';
import { AdminRunningAgentsController } from './admin-running-agents.controller';
import { SettingsService } from './settings.service';

/**
 * The settings table: `SettingsService` is the one writer of `settings`; the
 * groups of settings — sign-in, library, tool results, default models — read and write through it. The organisation's
 * instruction, the organisation's theme, the limit of running agents and the limit of a conversation file have no
 * group service: their routes write the key directly.
 */
@Module({
  imports: [AuditModule],
  controllers: [
    AdminInstructionsController,
    AdminAppearanceController,
    AdminRunningAgentsController,
    AdminFilesController,
  ],
  providers: [SettingsService],
  exports: [SettingsService],
})
export class SettingsModule {}
