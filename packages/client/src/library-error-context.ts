import type { RecordKind } from '@overture-os/contracts';

/** Where the answer came from: the same code reads differently in different places. */
export type LibraryErrorWhere =
  | 'record_page'
  | 'editor'
  | 'share'
  | 'panel'
  | 'message'
  | 'first_message'
  /** Under «Try again» of a failed reply (trainer-continue TN-02). */
  | 'retry'
  | 'restart'
  /** The script form on the deep agent's card (self-learning MC-15). */
  | 'script'
  /** Under "Train" (self-learning MC-9). */
  | 'train'
  /** In the activation dialog (self-learning MC-12). */
  | 'activate'
  /** Under the message field with the action chip (create-and-test MC-3). */
  | 'test_run'
  /** The "New plugin" dialog (plugins NP-01). */
  | 'new_plugin'
  /** The plugin page's base form and release block, and the rollback dialog of a plugin or an app. */
  | 'plugin_release'
  /** The "Add to plugin" dialog (plugins AP-01). */
  | 'add_to_plugin';

/** What the caller knows about the request that the error alone does not say. */
export type LibraryErrorContext = {
  where: LibraryErrorWhere;
  /** The record's kind: the taken name, an unavailable record, a refused start. */
  kind?: RecordKind;
  /** The name being saved. */
  name?: string;
  /** The model on the form (422 `model_not_allowed`). */
  model?: string;
  /** A server on the form the author has no access to (422 `server_not_allowed`). */
  server?: string;
  /** A refused restart: the record is the viewer's own. */
  own?: boolean;
  /** The conflict's wording for an administrator. */
  admin?: boolean;
  /** The conflict's changed fields, by their form labels. */
  changedFields?: readonly string[];
};
