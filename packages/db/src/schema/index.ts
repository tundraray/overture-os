// `app` (./app.ts) is not exported: the migrator creates the schema, and an exported one makes drizzle-kit emit a CREATE SCHEMA that fails on every database.

// ---------------------------------------------------------------------------------------------
// Runtime tables (agent-platform/design-runtime.md, Data Model).
// ---------------------------------------------------------------------------------------------
export * from './runtime-tasks';
export * from './runtime-inbox';
export * from './runtime-model-calls';

// ---------------------------------------------------------------------------------------------
// Conversation tables (agent-platform/design-agents.md, Data Model). The conversation key is the
// runtime task id and cascades from it; a deleted conversation is marked on its tasks
// (`runtime_tasks.deleted_at`), the cascade stays for a future retention purge.
// ---------------------------------------------------------------------------------------------
export * from './conversations';
export * from './messages';
export * from './tool-results';
export * from './code-calls';
export * from './conversation-tasks';
export * from './conversation-sections';

// ---------------------------------------------------------------------------------------------
// Projects: a named group of conversations its owner opens to others
// through `agent_shares`, and the settings a user keeps the same on his computers in a project.
// ---------------------------------------------------------------------------------------------
export * from './projects';
export * from './project-preferences';

// ---------------------------------------------------------------------------------------------
// MCP registry and user accounts (enterprise-access/design-mcp-connect.md, Data Model, KD-1).
// Owned by the `agents` package (ADR-0014). Tokens and the client secret are stored as is.
// ---------------------------------------------------------------------------------------------
export * from './mcp-servers';
export * from './mcp-accounts';

// ---------------------------------------------------------------------------------------------
// Model providers (model-providers/design-core.md, Data Model, KD-1). Owned by the `agents` package.
// The key is stored as is.
// ---------------------------------------------------------------------------------------------
export * from './model-providers';

// ---------------------------------------------------------------------------------------------
// Identity (enterprise-access/design-identity.md, Data Model). Read only by the `identity` module
// of `apps/api`. Email and login are stored normalized (trimmed, lower case), so a plain unique
// index makes them unique regardless of case.
// ---------------------------------------------------------------------------------------------
export * from './identity-users';
export * from './identity-roles';
export * from './identity-role-members';
export * from './identity-providers';
export * from './identity-login-requests';
export * from './identity-sessions';

// ---------------------------------------------------------------------------------------------
// Access (enterprise-access/design-access.md, Data Model, KD-1, KD-3). Read and written only by the
// `access` module of `apps/api` (ADR-0015).
// ---------------------------------------------------------------------------------------------
export * from './models';
export * from './access-grants';

// ---------------------------------------------------------------------------------------------
// Catalogue of agents (custom-agents/design-library.md; data-model/design-agents.md, KD-1). Read and written only
// by the `library` module of `apps/api` (ADR-0016). An agent points to its active version; a version is an
// immutable `content` in the form of the agent's kind, checked by the kind's schema in `@overture-os/contracts`.
// A holder is a role or a user with FK and cascade, as in `access_grants`, or "everyone"; the `space` module of
// `apps/api` reads and writes the holders of documents and files in the same table, which holds those of projects too.
// ---------------------------------------------------------------------------------------------
export * from './agents';
export * from './agent-versions';
export * from './agent-shares';
export * from './plugin-enablements';

// ---------------------------------------------------------------------------------------------
// App stores: one row per record of an app's collection, and a viewer's consents to run another's app by
// version; both go with the app by cascade.
// ---------------------------------------------------------------------------------------------
export * from './app-records';
export * from './app-consents';

// ---------------------------------------------------------------------------------------------
// Memory of self-learning deep agents (self-learning/design-memory.md, KD-1): a record belongs to an agent or
// a user and goes with it by cascade. Its texts live in immutable versions, which go with the record by
// cascade (schedules-search-memory/design-memory-hygiene.md, KD-1).
// ---------------------------------------------------------------------------------------------
export * from './memories';
export * from './memory-versions';
// The vectors of memory records for memory search, when the vector store is Postgres.
export * from './memory-vectors';

// ---------------------------------------------------------------------------------------------
// Notepad documents (self-learning/design-notepad.md, KD-1): a document belongs to a conversation of the tree and
// goes with it by cascade. Its texts live in immutable versions, which go with the document by cascade
// (document-coediting/design-server.md, KD-1).
// ---------------------------------------------------------------------------------------------
export * from './documents';
export * from './document-versions';
// People's comments on a document and the replies to them; they go with the document by cascade.
export * from './document-comments';

// ---------------------------------------------------------------------------------------------
// Conversation files (conversation-files/design-server.md, KD-1): the bytes of an upload or of a file an agent
// saved; owned by the user, never changed; the owner may delete one an agent saved. History entries refer to them by their summary.
// ---------------------------------------------------------------------------------------------
export * from './files';

// ---------------------------------------------------------------------------------------------
// Training of a deep agent (self-learning/design-training.md, KD-6): one row per training, its id is the
// training's conversation; the comparison list lives in the row.
// ---------------------------------------------------------------------------------------------
export * from './trainings';

// ---------------------------------------------------------------------------------------------
// Schedules (schedules-search-memory/design-schedules.md, Data Model): a user's schedules and the
// history of their terms, one row per term; both go with the user and the schedule by cascade.
// ---------------------------------------------------------------------------------------------
export * from './schedules';
export * from './schedule-runs';

// ---------------------------------------------------------------------------------------------
// Task tracker (task-tracker/design-server.md, Data Model): a user's tasks, their links with the
// conversations their delegations opened and their feed; links and feed go with the task by cascade,
// the conversations stay.
// ---------------------------------------------------------------------------------------------
export * from './tracker-tasks';
export * from './tracker-task-conversations';
export * from './tracker-task-events';

// ---------------------------------------------------------------------------------------------
// Send keys (runtime-fixes/design-send.md, Data Model, KD-1): one row per accepted send of a user
// with a key; goes with the user by cascade, never expires.
// ---------------------------------------------------------------------------------------------
export * from './send-keys';

// ---------------------------------------------------------------------------------------------
// Message stars (composer-context/design-server.md, Data Model, KD-4): one row per starred message of
// a user, going with the message by cascade; the starred thing is the text.
// ---------------------------------------------------------------------------------------------
export * from './message-stars';

// ---------------------------------------------------------------------------------------------
// Delayed messages (composer-context/design-server.md, Data Model, KD-6): one row per message a user
// delayed to a term, until it is sent or deleted; goes with the conversation and the user by cascade.
// ---------------------------------------------------------------------------------------------
export * from './delayed-messages';

// ---------------------------------------------------------------------------------------------
// Push subscriptions (attention-push/design-server.md, Data Model, KD-2): one row per browser with a unique
// endpoint, going with the user by cascade; deleted by sign-out on the device, disabling the account
// and the push service's 404 or 410.
// ---------------------------------------------------------------------------------------------
export * from './push-subscriptions';

// ---------------------------------------------------------------------------------------------
// Settings (data-model/design-schema.md, KD-3): one row per key, the value checked by the key's schema
// in `@overture-os/contracts`. Written only by the settings service of `apps/api`.
// ---------------------------------------------------------------------------------------------
export * from './settings';

// ---------------------------------------------------------------------------------------------
// Audit (enterprise-access/design-identity.md, KD-7). Written only by `AuditLog` of `apps/api`;
// kinds are open: every part adds its own.
// ---------------------------------------------------------------------------------------------
export * from './audit-events';
