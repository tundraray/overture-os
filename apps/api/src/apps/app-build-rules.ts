import { mergeStatements } from '@openuidev/lang-core';

import {
  AppBodyContentSchema,
  type AppBodyContent,
  type AppFunction,
  type RecordBody,
  type ToolRefusalReason,
} from '@overture-os/contracts';

import type { Refused } from '../library/library.types';
import { isPersonalOf } from '../library/records/plugin-rules';

/**
 * The decisions of the app build tools of the main chat: which app an `edit_app` call may change, the version its
 * edit makes, and how a refused save reads for the model. Pure rules over a record already read and a save's answer.
 */

interface AppRecordCandidate {
  readonly ownerId: string | null;
  readonly plugin: { readonly id: string } | null;
  readonly body: RecordBody;
}

/** A refusal of a build tool: its reason and the text the model reads after it. */
export interface BuildRefusal {
  readonly reason: ToolRefusalReason;
  readonly text: string;
}

const APP_UNAVAILABLE_TEXT =
  'appId: there is no app with this id that you can see; find it with list_records';

const NOT_OWNER_TEXT = 'appId: the app is not yours; only its owner changes it';

/**
 * The app an `edit_app` call may change: the user's own personal one. Not seen, or a record of another kind, reads as
 * `record_unavailable`; one he sees but may not change is refused `read_only`, before its program is checked or its
 * functions are tried.
 */
export function appEditTarget<Candidate extends AppRecordCandidate>(
  record: Candidate | undefined,
  viewerId: string,
):
  | { readonly kind: 'refused'; readonly refusal: BuildRefusal }
  | {
      readonly kind: 'allowed';
      readonly record: Candidate;
      readonly content: AppBodyContent;
    } {
  if (record?.body.kind !== 'app') {
    return {
      kind: 'refused',
      refusal: { reason: 'record_unavailable', text: APP_UNAVAILABLE_TEXT },
    };
  }
  if (!isPersonalOf(record, viewerId)) {
    return {
      kind: 'refused',
      refusal: { reason: 'read_only', text: NOT_OWNER_TEXT },
    };
  }

  return {
    kind: 'allowed',
    record,
    content: AppBodyContentSchema.parse(record.body.content),
  };
}

/**
 * How a refused save of an app reads for the model: every problem of its program by statement, a taken name, a
 * colleague's app, an app gone or changed meanwhile. A refusal about an agent's content is a defect here: an app has none.
 */
export function buildRefusalOf(refused: Refused, name: string): BuildRefusal {
  if (refused.refusal === 'program_invalid') {
    return {
      reason: 'invalid_arguments',
      text: [
        'program: the program has problems; fix these statements and call again:',
        ...refused.problems.map(
          (problem) =>
            `- ${problem.statement ?? '(program)'}: ${problem.code} — ${problem.message}`,
        ),
      ].join('\n'),
    };
  }

  switch (refused.refusal) {
    case 'name_taken':
      return {
        reason: 'name_taken',
        text: `name: "${name}" is the name of another of your records`,
      };
    case 'system_name':
      return {
        reason: 'name_taken',
        text: `name: "${name}" is the name of a system record`,
      };
    case 'not_found':
      return { reason: 'record_unavailable', text: APP_UNAVAILABLE_TEXT };
    case 'read_only':
      return { reason: 'read_only', text: NOT_OWNER_TEXT };
    case 'version_conflict':
      return {
        reason: 'version_conflict',
        text: 'appId: the app changed while you edited it; read it again with read_record and repeat the edit',
      };
    default:
      throw new Error(`an app save was refused by ${refused.refusal}`);
  }
}

/** The statement every program renders from. */
const ROOT_STATEMENT = 'root';

/** An edit of an app: changed statements of the program, new or replacing functions, names of functions to remove. */
export interface AppEdit {
  readonly patch: string;
  readonly functions: readonly AppFunction[];
  readonly removeFunctions: readonly string[];
}

/**
 * The version an edit makes: statements merge by name, `name = null` removes one and statements the root no
 * longer reaches are dropped; a function replaces the one of its name, a new one is appended, the named ones go.
 */
export function mergeAppEdit({
  current,
  edit,
}: {
  readonly current: AppBodyContent;
  readonly edit: AppEdit;
}): AppBodyContent {
  const replacing = new Map(edit.functions.map((fn) => [fn.name, fn]));
  const removed = new Set(edit.removeFunctions);

  const kept = current.functions
    .filter((fn) => !removed.has(fn.name))
    .map((fn) => replacing.get(fn.name) ?? fn);

  const keptNames = new Set(current.functions.map((fn) => fn.name));
  const added = edit.functions.filter((fn) => !keptNames.has(fn.name));
  return {
    program: mergeStatements(current.program, edit.patch, ROOT_STATEMENT),
    functions: [...kept, ...added],
    actions: [],
  };
}
