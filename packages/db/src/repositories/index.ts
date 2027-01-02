import { AccessGrantsRepository } from './access-grants.repository';
import { AgentsRepository } from './agents.repository';
import { AppConsentsRepository } from './app-consents.repository';
import { AppRecordsRepository } from './app-records.repository';
import { AssistantActivitiesRepository } from './assistant-activities.repository';
import { AuditEventsRepository } from './audit-events.repository';
import { CodeCallsRepository } from './code-calls.repository';
import { ConversationSearchRepository } from './conversation-search.repository';
import { ConversationSectionsRepository } from './conversation-sections.repository';
import { ConversationTasksRepository } from './conversation-tasks.repository';
import { ConversationsRepository } from './conversations.repository';
import { DelayedMessagesRepository } from './delayed-messages.repository';
import { DocumentCommentsRepository } from './document-comments.repository';
import { DocumentsRepository } from './documents.repository';
import { FilesRepository } from './files.repository';
import { IdentityProvidersRepository } from './identity-providers.repository';
import { IdentityRolesRepository } from './identity-roles.repository';
import { IdentitySessionsRepository } from './identity-sessions.repository';
import { IdentityUsersRepository } from './identity-users.repository';
import { McpAccountsRepository } from './mcp-accounts.repository';
import { McpServersRepository } from './mcp-servers.repository';
import { MemoriesRepository } from './memories.repository';
import { MemoryVectorsRepository } from './memory-vectors.repository';
import { MessageStarsRepository } from './message-stars.repository';
import { MessagesRepository } from './messages.repository';
import { ModelProvidersRepository } from './model-providers.repository';
import { ModelsRepository } from './models.repository';
import { ProjectsRepository } from './projects.repository';
import { PushSubscriptionsRepository } from './push-subscriptions.repository';
import { RuntimeInboxRepository } from './runtime-inbox.repository';
import { RuntimeModelCallsRepository } from './runtime-model-calls.repository';
import { RuntimeTasksRepository } from './runtime-tasks.repository';
import { SendKeysRepository } from './send-keys.repository';
import { SettingsRepository } from './settings.repository';
import { SharesRepository } from './shares.repository';
import { SpaceRepository } from './space.repository';
import { ToolResultsRepository } from './tool-results.repository';
import { TrackerTaskRunsRepository } from './tracker-task-runs.repository';
import { TrackerTasksRepository } from './tracker-tasks.repository';
import { TrainingChecksRepository } from './training-checks.repository';
import { TrainingsRepository } from './trainings.repository';

export * from './access-grants.repository';
export { isCliTurnRunning } from './cli-turn';
export * from './app-consents.repository';
export * from './app-records.repository';
export * from './assistant-activities.repository';
export * from './models.repository';
export * from './code-calls.repository';
export * from './memories.repository';
export * from './memory-vectors.repository';
export * from './documents.repository';
export * from './files.repository';
export * from './mcp-accounts.repository';
export * from './mcp-servers.repository';
export * from './delayed-messages.repository';
export * from './message-stars.repository';
export * from './messages.repository';
export * from './model-providers.repository';
export * from './conversation-tasks.repository';
export * from './conversation-sections.repository';
export * from './conversation-search.repository';
export * from './conversations.repository';
export * from './tool-results.repository';
export * from './audit-events.repository';
export * from './identity-providers.repository';
export * from './identity-roles.repository';
export * from './identity-sessions.repository';
export * from './identity-users.repository';
export * from './agents.repository';
export * from './runtime-inbox.repository';
export * from './runtime-model-calls.repository';
export * from './runtime-tasks.repository';
export * from './projects.repository';
export * from './push-subscriptions.repository';
export * from './send-keys.repository';
export * from './settings.repository';
export * from './shares.repository';
export * from './space.repository';
export * from './document-comments.repository';
export * from './tracker-task-runs.repository';
export * from './tracker-tasks.repository';
export * from './training-checks.repository';
export * from './trainings.repository';

/** Every repository class: `DbModule` provides and exports them all. */
export const REPOSITORIES = [
  AccessGrantsRepository,
  AppConsentsRepository,
  AppRecordsRepository,
  AssistantActivitiesRepository,
  ModelsRepository,
  CodeCallsRepository,
  MemoriesRepository,
  MemoryVectorsRepository,
  DocumentsRepository,
  FilesRepository,
  McpAccountsRepository,
  McpServersRepository,
  DelayedMessagesRepository,
  MessageStarsRepository,
  MessagesRepository,
  ModelProvidersRepository,
  ConversationTasksRepository,
  ConversationSectionsRepository,
  ConversationSearchRepository,
  ConversationsRepository,
  ToolResultsRepository,
  AuditEventsRepository,
  IdentityProvidersRepository,
  IdentityRolesRepository,
  IdentitySessionsRepository,
  IdentityUsersRepository,
  AgentsRepository,
  RuntimeInboxRepository,
  RuntimeModelCallsRepository,
  RuntimeTasksRepository,
  ProjectsRepository,
  PushSubscriptionsRepository,
  SendKeysRepository,
  SettingsRepository,
  SharesRepository,
  SpaceRepository,
  DocumentCommentsRepository,
  TrackerTaskRunsRepository,
  TrackerTasksRepository,
  TrainingChecksRepository,
  TrainingsRepository,
];
