import type {
  AppProgramProblem,
  CreateLibraryBody,
  CreateRecordBody,
  LibraryRecordCard,
  LibraryRejectReason,
  PluginAction,
  PluginActions,
  RecordAuthor,
  RecordBody,
  StartableBody,
} from '@overture-os/contracts';
import type { LibraryViewer } from '@overture-os/db';

import type { RefusedField } from './records/save-rules';
import type { StoredRecord } from './records/stored-records';

/**
 * The types the library's services share (design-library.md; deep-agents design-agent-types.md): the
 * record as the services read it, who acts, the facts the callers give, and the refusals of a save and
 * of a chat change.
 */

interface NamedHolder {
  readonly id: string;
  readonly name: string;
}

/** The audience of a record: "everyone", roles and users, each by name, then the id of its row. */
export interface RecordHolders {
  readonly everyone: boolean;
  readonly roles: readonly NamedHolder[];
  readonly users: readonly NamedHolder[];
}

/** A stored record with its author and its audience by name (`LibraryRecords`). */
export interface LibraryRecord extends Omit<StoredRecord, 'holders'> {
  /** `null` — a record without an owner. */
  readonly author: RecordAuthor | null;
  readonly holders: RecordHolders;
}

/** The user of a route: the id from the session, the admin right and the right to lead plugins (`req.user`). */
export interface LibraryActor {
  readonly id: string;
  readonly isAdmin: boolean;
  readonly managePlugins: boolean;
}

/** A shipped plugin with the actions of its one app, as one viewer has it. */
export type ShippedPlugin = Omit<PluginActions, 'actions'> & {
  readonly actions: readonly PluginAction[];
};

/** Facts only the agents package has, given by the caller (KD-4, port-module-split.md): servers usable to the actor. */
export interface ServerFacts {
  readonly usableServers: readonly string[];
}

/** An admin on a system record chooses from the whole MCP registry. */
export interface PanelServerFacts extends ServerFacts {
  readonly registryServers: readonly string[];
}

/** A deep agent whose memory is open to the actor: what the memory routes need. */
export interface MemoryTarget {
  readonly agentId: string;
  /** The flag of the deep agent's last version. */
  readonly selfLearning: boolean;
}

/** A deep agent the actor sees, with what the training rule and routes need (self-learning design-training.md, KD-8). */
export interface TrainingTarget {
  readonly agentId: string;
  readonly name: string;
  readonly description: string;
  readonly builtinKey: string | null;
  /** The actor is the author of a personal agent, or leads the plugin of a plugin's agent (`leadsPlugin`). */
  readonly isAuthor: boolean;
  /**
   * The panel shows it — a built-in agent or a plugin's agent, but not a shipped plugin's; read only for a holder of the right to
   * train any agent, `false` for the others, whom the rule does not ask.
   */
  readonly inPanel: boolean;
  readonly activeVersion: { readonly id: string; readonly number: number };
  /** The flag of the active version. */
  readonly selfLearning: boolean;
}

/** Why a save is refused; each route answers it with its own error. */
export type SaveRefusal =
  | 'not_found'
  | 'read_only'
  | 'version_conflict'
  | 'name_taken'
  | 'system_name'
  | 'invalid'
  | LibraryRejectReason;

/** The body a save writes: a record with content or an app (a plugin's version is its release, not a save). */
export type SaveBody =
  CreateRecordBody | Extract<CreateLibraryBody, { readonly kind: 'app' }>;

/** `plugin` — a record of a plugin, changed by its lead (plugins design-plugins.md, KD-9). */
export type SaveScope = 'user' | 'system' | 'plugin';

interface SaveTarget {
  readonly id: string;
  readonly version: number;
}

interface SaveRequestFields {
  readonly author: LibraryViewer;
  readonly body: SaveBody;
  /** Servers usable to the author (user, plugin) or the MCP registry (system). */
  readonly servers: readonly string[];
  /** The id of a new record chosen before the save (a chat card, deep-agents KD-3); absent — the database's. */
  readonly newId?: string;
  /**
   * The models the author may choose, read before a transaction opened (the chat's save runs in the step's
   * transaction); absent — read here: allowed to the user, or the chat models of the catalogue.
   */
  readonly models?: readonly string[];
}

/**
 * A save: a personal record made or edited, a system record made or edited by an administrator (design-library
 * KD-11), or an edit of a plugin's record with the rights of the one who leads it.
 */
export type SaveRequest = SaveRequestFields &
  (
    | {
        readonly scope: 'user';
        readonly target: SaveTarget | null;
        /**
         * The target as the author sees it, when the caller has already read it in this operation: the save checks
         * it without reading it again.
         */
        readonly seen?: LibraryRecord;
      }
    | {
        readonly scope: 'system';
        /** `null` — a new system record, written without an owner. */
        readonly target: SaveTarget | null;
      }
    | {
        readonly scope: 'plugin';
        readonly target: SaveTarget;
        readonly lead: LibraryActor;
      }
  );

/**
 * A refusal of the save: with the part of the record the rule is about when a rule of the content decided, or with
 * every problem of an app's program.
 */
export type Refused =
  | {
      readonly outcome: 'refused';
      readonly refusal: Exclude<SaveRefusal, 'program_invalid'>;
      readonly field?: RefusedField;
    }
  | {
      readonly outcome: 'refused';
      readonly refusal: 'program_invalid';
      readonly problems: readonly AppProgramProblem[];
    };

export type SaveResult =
  { readonly outcome: 'saved'; readonly record: LibraryRecord } | Refused;

/** What the checks before the write decided: the stored record an edit changes, or the refusal. */
export type SaveCheck =
  | {
      readonly outcome: 'allowed';
      readonly previous: LibraryRecord | null;
      /** The content the save writes: the body's, its skills pinned to versions. */
      readonly content: RecordBody['content'];
    }
  | Refused;

/** A record's name, description and kind with its content, as a chat change names it. */
export interface ChatRecordInput {
  readonly name: string;
  readonly description: string;
  readonly body: StartableBody;
}

/**
 * A change the main chat asks for (deep-agents KD-3). The self-learning flag in `body` is not the
 * chat's: the service sets it — off on create, the stored one on edit.
 */
export type ChatChange =
  | {
      readonly action: 'create';
      readonly record: ChatRecordInput;
      /** A system record without an owner; only an administrator's (design-library KD-11). */
      readonly system: boolean;
    }
  | {
      readonly action: 'edit';
      readonly recordId: string;
      readonly record: ChatRecordInput;
    }
  | { readonly action: 'delete'; readonly recordId: string };

/** The facts a chat call is decided with, read before any transaction (`LibraryChatService.chatContext`). */
export interface ChatContext {
  readonly viewer: LibraryViewer;
  readonly servers: PanelServerFacts;
  readonly allowedModels: readonly string[];
  /** An administrator edits a built-in record by the panel's rules (deep-agents KD-3). */
  readonly isAdmin: boolean;
  /** The chat models of the catalogue a built-in record chooses from; none for a user who is not an administrator. */
  readonly catalogueModels: readonly string[];
}

/**
 * Why a chat change is refused: a refusal of the save, or a rule only the chat has — an edit that leaves a
 * saved script without its owner (`script_owner`), a built-in record changed by a user who is not an
 * administrator — or a system record he creates — (`admin_only`), the user's own record that has holders (`shared`).
 */
export type ChatRefusalCode =
  | Exclude<SaveRefusal, 'program_invalid'>
  | 'script_owner'
  | 'procedure_reference'
  | 'admin_only'
  | 'shared';

/** A refused chat change, with the part of the record the rule is about when one is. */
export interface ChatRefusal {
  readonly outcome: 'refused';
  readonly refusal: ChatRefusalCode;
  readonly field?: RefusedField;
  /** The servers usable to the user, when a rule of the content refused. */
  readonly allowedServers?: readonly string[];
}

/** The answer of the check before the card: the refusal, or the card's content. */
export type ChatReview =
  ChatRefusal | { readonly outcome: 'card'; readonly card: LibraryRecordCard };

/** The answer of the save of an approved card; `version` `null` — the record was deleted. */
export type ChatSaveResult =
  | ChatRefusal
  | {
      readonly outcome: 'saved';
      readonly recordId: string;
      readonly version: number | null;
    };
