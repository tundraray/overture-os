import { Module } from '@nestjs/common';

import { AccessModule } from '../access/access.module';
import { IdentityModule } from '../identity/identity.module';
import { SettingsModule } from '../settings/settings.module';

import { LibraryPanelService } from './library-panel.service';
import { LibrarySettingsService } from './library-settings';
import { LibraryService } from './library.service';
import { Audiences } from './records/audiences';
import { LibraryRecords } from './records/library-records';
import { LibrarySave } from './records/library-save';
import { LibraryChatService } from './tools/library-chat.service';

/**
 * The library's port module (port-module-split.md, design-library.md KD-6): the services — the
 * user's and the `runtime` part's `LibraryService`, the panel's, the main chat's, over the shared
 * `LibraryRecords` and `LibrarySave` — over `AgentsRepository` of `@overture-os/db`, the only reader and writer of the catalogue tables; `Audiences` keeps the holders, also for the documents and files of `space` and for `projects`. It does not import `AgentsModule`: the agents
 * will import it for the library port, and the routes that need the MCP registry and the default model
 * live in `LibraryApiModule`, which hands those facts to the service as input.
 */
@Module({
  imports: [IdentityModule, AccessModule, SettingsModule],
  providers: [
    Audiences,
    LibraryRecords,
    LibrarySave,
    LibraryService,
    LibraryPanelService,
    LibraryChatService,
    LibrarySettingsService,
  ],
  exports: [
    Audiences,
    LibraryRecords,
    LibrarySave,
    LibraryService,
    LibraryPanelService,
    LibraryChatService,
    LibrarySettingsService,
  ],
})
export class LibraryModule {}
