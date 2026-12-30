import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { AgentsModule } from '../agents/agents.module';
import { DesktopModule } from '../desktop/desktop.module';
import { IdentityModule } from '../identity/identity.module';
import { LibraryModule } from '../library/library.module';
import { PushModule } from '../push/push.module';
import { SpaceModule } from '../space/space.module';
import { TrainingApiModule } from '../training/training-api.module';
import { AgentControlService } from './agent-control.service';
import { AgentsController } from './agents.controller';
import { CliAccessService } from './cli/cli-access.service';
import { ConversationSearchService } from './search/conversation-search.service';
import { ConversationsService } from './threads/conversations.service';
import { MentionsController } from './mentions/mentions.controller';
import { MentionsService } from './mentions/mentions.service';
import { PromptsController } from './prompts/prompts.controller';
import { PromptsService } from './prompts/prompts.service';
import { DecisionsController } from './decisions.controller';
import { ConversationDocumentsService } from './documents/conversation-documents.service';
import { DocumentCommentsController } from './documents/document-comments.controller';
import { DocumentCommentsService } from './documents/document-comments.service';
import { DocumentsController } from './documents/documents.controller';
import { DocumentsService } from './documents/documents.service';
import { ThreadDocumentsController } from './documents/thread-documents.controller';
import { DelayedMessagesController } from './delayed/delayed-messages.controller';
import { DelayedMessagesService } from './delayed/delayed-messages.service';
import { EventsController } from './live/events.controller';
import { FilesController } from './files.controller';
import { LiveHub } from './live/live-hub';
import { ScreensService } from './screens/screens.service';
import { SearchController } from './search/search.controller';
import { SectionsController } from './sections/sections.controller';
import { SectionsService } from './sections/sections.service';
import { SpendController } from './spend.controller';
import { ArchiveController } from './threads/archive.controller';
import { ThreadFilesController } from './threads/thread-files.controller';
import { ThreadFilesService } from './threads/thread-files.service';
import { ThreadsController } from './threads/threads.controller';
import { TitleService } from './threads/title.service';

/**
 * The conversations of the agent platform (design-chat.md, C3 `api`). The root of a conversation starts
 * from the default agent with the key `chat`, a row of the built-in rows migration (data-model
 * design-agents.md, KD-4); `start_deep_agent`, a tool of the root, is a built-in tool of `agents`.
 * A message's record chip is checked through `LibraryModule`, a conversation's model choice through `AccessModule`. `LiveHub` opens its `LISTEN` connection
 * at application bootstrap and closes the streams and the connection before shutdown. `DelayedMessagesService` registers
 * the pass over delayed messages in the runtime's background passes (composer-context KD-6); a disabled owner's
 * delayed message is refused, checked in `IdentityModule` as the schedules' triggers do. `LiveHub` hands an attention
 * event of an owner without streams to `PushService` (attention-push KD-1). A send, a retry, the view and the documents of a trainer's
 * conversation ask `TrainingService` of `TrainingApiModule` whether it takes a message (trainer-continue KD-1).
 * Who may write to a conversation with a CLI is asked of `CliAccessService`, which sees the computers through
 * `DesktopModule`.
 * One document, its comments, one file and what the user had open at a send are read through `ItemAccess` of `SpaceModule`.
 */
@Module({
  imports: [
    AccessModule,
    AgentsModule,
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
    CliAccessService,
    LiveHub,
  ],
  exports: [ConversationsService, LiveHub],
})
export class ChatModule {}
