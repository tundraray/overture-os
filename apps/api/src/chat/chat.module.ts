import { Module } from '@nestjs/common';

import { AccessModule } from '../access/access.module';
import { AgentsPortsModule } from '../agents/agents-ports.module';
import { AgentsModule } from '../agents/agents.module';
import { DesktopModule } from '../desktop/desktop.module';
import { IdentityModule } from '../identity/identity.module';
import { LibraryModule } from '../library/library.module';
import { PushModule } from '../push/push.module';
import { SpaceModule } from '../space/space.module';
import { TaskReader } from '../tracker/task-reader';
import { TrainingApiModule } from '../training/training-api.module';

import { AgentControlService } from './agent-control.service';
import { AgentsController } from './agents.controller';
import { DecisionsController } from './decisions.controller';
import { DelayedMessagesController } from './delayed/delayed-messages.controller';
import { DelayedMessagesService } from './delayed/delayed-messages.service';
import { ConversationDocumentsService } from './documents/conversation-documents.service';
import { DocumentCommentsController } from './documents/document-comments.controller';
import { DocumentCommentsService } from './documents/document-comments.service';
import { DocumentsController } from './documents/documents.controller';
import { DocumentsService } from './documents/documents.service';
import { ThreadDocumentsController } from './documents/thread-documents.controller';
import { FilesController } from './files.controller';
import { EventsController } from './live/events.controller';
import { LiveHub } from './live/live-hub';
import { MentionsController } from './mentions/mentions.controller';
import { MentionsService } from './mentions/mentions.service';
import { PromptsController } from './prompts/prompts.controller';
import { PromptsService } from './prompts/prompts.service';
import { ScreensService } from './screens/screens.service';
import { ConversationSearchService } from './search/conversation-search.service';
import { SearchController } from './search/search.controller';
import { SectionsController } from './sections/sections.controller';
import { SectionsService } from './sections/sections.service';
import { SpendController } from './spend.controller';
import { ArchiveController } from './threads/archive.controller';
import { ConversationsService } from './threads/conversations.service';
import { ThreadFilesController } from './threads/thread-files.controller';
import { ThreadFilesService } from './threads/thread-files.service';
import { ThreadsController } from './threads/threads.controller';
import { TitleService } from './threads/title.service';

/**
 * The conversations of the agent platform. The root of a conversation starts
 * from the default agent with the key `chat`, a row of the built-in rows migration; `start_deep_agent`, a tool of the
 * root, is a built-in tool of `agents`.
 * A message's record chip is checked through `LibraryModule`, a conversation's model choice through `AccessModule`.
 * `LiveHub` opens its `LISTEN` connection
 * at application bootstrap and closes the streams and the connection before shutdown. `DelayedMessagesService`
 * registers
 * the pass over delayed messages in the runtime's background passes; a disabled owner's
 * delayed message is refused, checked in `IdentityModule` as the runs of tasks do. `LiveHub` hands an attention
 * event of an owner without streams to `PushService`. A send, a retry, the view and the documents of a trainer's
 * conversation ask `TrainingService` of `TrainingApiModule` whether it takes a message.
 * Who may write to a conversation with a CLI is asked of `CliAccessService` of `AgentsPortsModule`.
 * One document, its comments, one file and what the user had open at a send are read through `ItemAccess` of
 * `SpaceModule`.
 * `TaskReader` of the tasks is provided here, for the mentions and for the modules that import this one.
 */
@Module({
  imports: [
    AccessModule,
    AgentsModule,
    AgentsPortsModule,
    DesktopModule,
    IdentityModule,
    LibraryModule,
    PushModule,
    SpaceModule,
    TrainingApiModule,
  ],
  controllers: [
    ThreadsController,
    ThreadDocumentsController,
    DocumentsController,
    DocumentCommentsController,
    ThreadFilesController,
    AgentsController,
    DecisionsController,
    SpendController,
    EventsController,
    SearchController,
    ArchiveController,
    SectionsController,
    FilesController,
    MentionsController,
    PromptsController,
    DelayedMessagesController,
  ],
  providers: [
    TitleService,
    ConversationsService,
    ConversationDocumentsService,
    DocumentsService,
    DocumentCommentsService,
    ThreadFilesService,
    MentionsService,
    ScreensService,
    PromptsService,
    DelayedMessagesService,
    ConversationSearchService,
    SectionsService,
    AgentControlService,
    LiveHub,
    TaskReader,
  ],
  exports: [ConversationsService, LiveHub, TaskReader, TitleService],
})
export class ChatModule {}
