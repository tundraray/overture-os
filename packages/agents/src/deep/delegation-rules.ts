import {
  type ChildFinishedPayload,
  type FileSummary,
  GENERAL_PURPOSE_SUBAGENT,
} from '@overture-os/contracts';
import { AWAITED_CHILDREN_MAX } from '@overture-os/runtime';

import { reportOf } from '../agent/step/deliver';
import { FILE_NOT_FOUND, givenFiles } from '../files/agent-files';
import { failureTextOf } from '../tools/tool-runner';
import { descriptionLine } from '../start/chat-listing';

/** The longest result table of a list delegation, in characters (deep-agents/design-task.md KD-5). */
export const TASK_TABLE_MAX_CHARS = 20_000;

/** The longest item a row of a cut table shows: the full table keeps every item whole. */
const CUT_ITEM_MAX_CHARS = 100;

/** A field of the answer a delegation asks for (KD-7). */
export interface AnswerField {
  readonly name: string;
  readonly description: string;
}

/** An item of a list call: its text, or its text with the files only its subagent gets (conversation-files KD-6). */
export type TaskItem =
  string | { readonly item: string; readonly files: readonly string[] };

/** The text of an item. */
export function itemText(item: TaskItem): string {
  return typeof item === 'string' ? item : item.item;
}

/** The arguments of a `task` call, as its schema checked them. */
export interface TaskArgs {
  readonly subagentType: string;
  readonly description?: string | undefined;
  readonly instruction?: string | undefined;
  readonly items?: readonly TaskItem[] | undefined;
  readonly answerFields?: readonly AnswerField[] | undefined;
  /** Ids of the caller's files every subagent of the call gets. */
  readonly files?: readonly string[] | undefined;
}

/** A `task` call of the model's answer. */
export interface DelegationCall {
  readonly callId: string;
  readonly args: TaskArgs;
}

/** An item of an accepted list: its text and the files its subagent gets — the call's, then its own. */
export interface DelegationItem {
  readonly text: string;
  readonly files: readonly FileSummary[];
}

/**
 * What one `task` call hands its subagents: one assignment with its files, or one instruction with an item per
 * subagent.
 */
export type DelegationForm =
  | {
      readonly kind: 'single';
      readonly description: string;
      readonly files: readonly FileSummary[];
    }
  | {
      readonly kind: 'list';
      readonly instruction: string;
      readonly items: readonly DelegationItem[];
    };

/** The form the arguments give, before their files are checked. */
type CallForm =
  | { readonly kind: 'single'; readonly description: string }
  | {
      readonly kind: 'list';
      readonly instruction: string;
      readonly items: readonly TaskItem[];
    };

/** A subagent the deep agent may call, with the most single assignments it may get. */
export interface DelegationTeamMember {
  readonly name: string;
  readonly maxRuns: number;
}

export interface DelegationInput {
  /** The `task` calls of one answer, in answer order. */
  readonly calls: readonly DelegationCall[];
  /** The deep agent's subagents and `general-purpose`. */
  readonly team: readonly DelegationTeamMember[];
  /**
   * Single assignments each `subagentType` got before this answer; list items do not count (KD-6). A name
   * outside the team was a temporary subagent: it counts for `general-purpose`.
   */
  readonly singleRuns: ReadonlyMap<string, number>;
  /** A subagent would be deeper than `AGENT_MAX_DEPTH`. */
  readonly childTooDeep: boolean;
  /** The caller's files (conversation-files KD-2): a call may hand only these to its subagents (DC-11). */
  readonly visibleFiles: readonly FileSummary[];
}

/** An accepted call: whom it starts and with what. */
export interface AcceptedDelegation {
  readonly callId: string;
  /** The team member that runs: the named one, or `general-purpose` for a temporary subagent. */
  readonly subagent: string;
  /** The name of the run: the call's `subagentType`. */
  readonly name: string;
  readonly form: DelegationForm;
  readonly answerFields: readonly AnswerField[];
}

/** A refused call: nothing starts; the text names the field and the rule, `rule` goes to the log. */
export interface RefusedDelegation {
  readonly callId: string;
  readonly reason: 'run_limit' | 'invalid_arguments' | 'depth_limit';
  readonly rule: string;
  readonly text: string;
}

export interface DelegationDecision {
  readonly accepted: readonly AcceptedDelegation[];
  readonly refused: readonly RefusedDelegation[];
}

/** How many subagents an accepted form starts. */
function taskCountOf(form: DelegationForm): number {
  return form.kind === 'single' ? 1 : form.items.length;
}

function refusal(
  callId: string,
  reason: RefusedDelegation['reason'],
  rule: string,
  text: string,
): RefusedDelegation {
  return { callId, reason, rule, text };
}

/** The form the arguments give, or the refusal of forms mixed, missing or half given. */
function formOf(call: DelegationCall): CallForm | RefusedDelegation {
  const { description, instruction, items } = call.args;
  if (
    description !== undefined &&
    (instruction !== undefined || items !== undefined)
  ) {
    return refusal(
      call.callId,
      'invalid_arguments',
      'forms_mixed',
      'description: give either description for one assignment, or instruction with items for a list, not both.',
    );
  }
  if (description !== undefined) return { kind: 'single', description };
  if (instruction === undefined || items === undefined) {
    return refusal(
      call.callId,
      'invalid_arguments',
      'no_form',
      instruction === undefined && items === undefined
        ? 'description: give description for one assignment, or instruction with items for a list.'
        : 'instruction: instruction and items go together.',
    );
  }
  if (items.length === 0) {
    return refusal(
      call.callId,
      'invalid_arguments',
      'list_empty',
      'items: the list is empty.',
    );
  }
  if (items.length > AWAITED_CHILDREN_MAX) {
    return refusal(
      call.callId,
      'invalid_arguments',
      'list_too_long',
      `items: ${items.length} items, more than the limit of ${AWAITED_CHILDREN_MAX} items in one call.`,
    );
  }
  return { kind: 'list', instruction, items };
}

/**
 * The form with the files of each subagent — the call's `files`, then an item's own — when the caller sees every
 * one; else the refusal of the whole call, so no subagent of it starts (DC-11).
 */
function filedForm(
  call: DelegationCall,
  form: CallForm,
  visible: readonly FileSummary[],
): DelegationForm | RefusedDelegation {
  const callFiles = call.args.files ?? [];
  const notFound = refusal(
    call.callId,
    'invalid_arguments',
    'file_not_found',
    FILE_NOT_FOUND,
  );
  if (form.kind === 'single') {
    const files = givenFiles(visible, callFiles);
    return files === undefined ? notFound : { ...form, files };
  }
  const items: DelegationItem[] = [];
  for (const item of form.items) {
    const own = typeof item === 'string' ? [] : item.files;
    const files = givenFiles(visible, [...callFiles, ...own]);
    if (files === undefined) return notFound;
    items.push({ text: itemText(item), files });
  }
  return { kind: 'list', instruction: form.instruction, items };
}

/** A field name given twice, if any. */
function repeatedField(fields: readonly AnswerField[]): string | undefined {
  const names = fields.map((field) => field.name);
  return names.find((name, index) => names.indexOf(name) !== index);
}

/**
 * The `task` calls of one answer, checked together (deep-agents/design-task.md KD-4 – KD-6, Contract
 * the `task` tool contract; pure-decision.md). A name outside the team starts a temporary subagent: `general-purpose`
 * under that name, its runs counted in the limit of `general-purpose` (data-model design-agents.md, KD-5, rule
 * 2). Each call is refused with a text that names the field and the rule — the member's `maxRuns` of single
 * assignments spent (`run_limit`; list items never count), forms mixed or missing, a list empty or longer than `AWAITED_CHILDREN_MAX`, a file
 * the caller does not see ("file not found", conversation-files DC-11), a repeated answer field, the calls of the answer together over `AWAITED_CHILDREN_MAX`, a subagent past `AGENT_MAX_DEPTH`
 * (`depth_limit`) — or accepted with what it starts. A refused call starts nothing.
 */
export function decideDelegations(input: DelegationInput): DelegationDecision {
  const accepted: AcceptedDelegation[] = [];
  const refused: RefusedDelegation[] = [];
  const memberOf = (name: string): DelegationTeamMember => {
    const member =
      input.team.find((candidate) => candidate.name === name) ??
      input.team.find(
        (candidate) => candidate.name === GENERAL_PURPOSE_SUBAGENT,
      );
    if (member === undefined)
      throw new Error(`The team has no ${GENERAL_PURPOSE_SUBAGENT}`);
    return member;
  };
  const singleRuns = new Map<string, number>();
  for (const [name, runs] of input.singleRuns) {
    const member = memberOf(name).name;
    singleRuns.set(member, (singleRuns.get(member) ?? 0) + runs);
  }
  let tasksStarted = 0;

  for (const call of input.calls) {
    const decision = decideOne(call);
    if ('reason' in decision) refused.push(decision);
    else {
      accepted.push(decision);
      tasksStarted += taskCountOf(decision.form);
      if (decision.form.kind === 'single') {
        singleRuns.set(
          decision.subagent,
          (singleRuns.get(decision.subagent) ?? 0) + 1,
        );
      }
    }
  }
  return { accepted, refused };

  function decideOne(
    call: DelegationCall,
  ): AcceptedDelegation | RefusedDelegation {
    const { subagentType: name } = call.args;
    if (input.childTooDeep) {
      return refusal(
        call.callId,
        'depth_limit',
        'depth_limit',
        'A subagent here would be deeper than agents may go.',
      );
    }
    const member = memberOf(name);
    const subagent = member.name;
    const given = formOf(call);
    if ('reason' in given) return given;
    const form = filedForm(call, given, input.visibleFiles);
    if ('reason' in form) return form;
    const runs = singleRuns.get(subagent) ?? 0;
    if (form.kind === 'single' && runs >= member.maxRuns) {
      return refusal(
        call.callId,
        'run_limit',
        'max_runs',
        `subagentType: ${subagent} got ${runs} single assignments, the most it may get (${member.maxRuns}); give the work to another subagent.`,
      );
    }
    const answerFields = call.args.answerFields ?? [];
    const repeated = repeatedField(answerFields);
    if (repeated !== undefined) {
      return refusal(
        call.callId,
        'invalid_arguments',
        'field_repeated',
        `answerFields: the field "${descriptionLine(repeated)}" is named twice.`,
      );
    }
    if (tasksStarted + taskCountOf(form) > AWAITED_CHILDREN_MAX) {
      return refusal(
        call.callId,
        'invalid_arguments',
        'answer_too_many_tasks',
        `items: the task calls of one answer start at most ${AWAITED_CHILDREN_MAX} subagents together; this one would make ${tasksStarted + taskCountOf(form)}.`,
      );
    }
    return {
      callId: call.callId,
      subagent,
      name,
      form,
      answerFields,
    };
  }
}

/** How a subagent of a sent `task` call stands at the step that closes the call. */
export type SubagentStatus = 'completed' | 'failed' | 'stopped' | 'running';

/** A subagent of a closing call: its status, the answer of a completed one, the line of any other. */
export interface SubagentEnd {
  readonly status: SubagentStatus;
  /** The subagent's last message of a completed task. */
  readonly answer: string | null;
  /** What the model reads instead of an answer (the `task` tool contract). */
  readonly line: string | null;
}

/**
 * How a subagent of a call stands, from its `child_finished` delivered in the closing step (data-model
 * design-runtime.md, the `task` tool contract; KD-2, KD-6): `completed` — its report; `failed` — the reason
 * and the failure's text cut for the model; `stopped`; without a `child_finished` in this step — still
 * running, its report coming later as a message.
 */
export function subagentEnd(
  finished: ChildFinishedPayload | undefined,
): SubagentEnd {
  if (finished === undefined)
    return {
      status: 'running',
      answer: null,
      line: 'The subagent is still running; its report will arrive as a message.',
    };
  switch (finished.status) {
    case 'completed':
      return {
        status: 'completed',
        answer: reportOf(finished.result),
        line: null,
      };
    case 'failed': {
      const reason = finished.failure?.reason ?? 'unknown';
      const message = failureTextOf(finished.failure?.message ?? '');
      return {
        status: 'failed',
        answer: null,
        line: `The subagent failed: ${reason}: ${message}.`,
      };
    }
    case 'stopped':
      return {
        status: 'stopped',
        answer: null,
        line: 'The subagent was stopped.',
      };
  }
}

/** How one subagent of a list stands, as its row shows it. */
export interface TableRow extends SubagentEnd {
  readonly item: string;
}

/** A table cell: one line, without the column bar. */
function cell(text: string): string {
  return descriptionLine(text).replaceAll('|', '¦');
}

/** A cell cut to `max` characters, the cut marked. */
function cutCell(text: string, max: number): string {
  if (text.length <= max) return text;
  return max <= 0 ? '' : `${text.slice(0, max - 1)}…`;
}

/** A field's value as a cell reads it: a string as is, anything else as JSON. */
function valueText(value: unknown): string {
  if (value === undefined || value === null) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** The answer's cells: the whole answer, or the value of each field of its JSON object. */
function answerCells(row: TableRow, fields: readonly string[]): string[] {
  if (fields.length === 0) return [cell(row.answer ?? row.line ?? '')];
  if (row.answer === null)
    return [...fields.map(() => ''), cell(row.line ?? '')];
  try {
    const parsed: unknown = JSON.parse(row.answer);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      const values = parsed as Record<string, unknown>;
      return [...fields.map((field) => cell(valueText(values[field]))), ''];
    }
  } catch {
    // Not an object of the fields: the whole answer stands in the first field's cell.
  }
  return [cell(row.answer), ...fields.slice(1).map(() => ''), ''];
}

function line(cells: readonly string[]): string {
  return `| ${cells.join(' | ')} |`;
}

function render(
  header: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  return [line(header), line(header.map(() => '---')), ...rows.map(line)].join(
    '\n',
  );
}

/**
 * The result of a list delegation (KD-5, the `task` tool contract; pure-decision.md): a table of number,
 * item, status and the answer or the reason — with answer fields, a column per field and one for the reason.
 * A table longer than `maxChars` keeps every row: each answer cell is cut to an equal share and the items to
 * a line, and a last line says the full table is read with `read_tool_result` by the call's id. `full` is the
 * whole table, stored when it is cut.
 */
export function resultTable(input: {
  readonly rows: readonly TableRow[];
  readonly answerFields: readonly string[];
  readonly callId: string;
  readonly maxChars: number;
}): { readonly text: string; readonly full: string; readonly cut: boolean } {
  const { rows, answerFields, callId, maxChars } = input;
  const header = [
    '#',
    'Item',
    'Status',
    ...(answerFields.length === 0
      ? ['Answer or reason']
      : [...answerFields.map(cell), 'Reason']),
  ];
  const lead = (row: TableRow, index: number, item: string) => [
    String(index + 1),
    item,
    row.status,
  ];
  const answers = rows.map((row) => answerCells(row, answerFields));
  const full = render(
    header,
    rows.map((row, index) => [
      ...lead(row, index, cell(row.item)),
      ...(answers[index] ?? []),
    ]),
  );
  if (full.length <= maxChars) return { text: full, full, cut: false };

  const footer = `The table is cut to ${maxChars} characters: each answer is shortened. Read the full table with read_tool_result (callId "${callId}").`;
  const items = rows.map((row) => cutCell(cell(row.item), CUT_ITEM_MAX_CHARS));
  const skeleton = render(
    header,
    rows.map((row, index) => [
      ...lead(row, index, items[index] ?? ''),
      ...(answers[index] ?? []).map(() => ''),
    ]),
  );
  const cells = answers.reduce((sum, row) => sum + row.length, 0);
  const share = Math.max(
    0,
    Math.floor(
      (maxChars - skeleton.length - footer.length - 1) / Math.max(1, cells),
    ),
  );
  const table = render(
    header,
    rows.map((row, index) => [
      ...lead(row, index, items[index] ?? ''),
      ...(answers[index] ?? []).map((text) => cutCell(text, share)),
    ]),
  );
  return { text: `${table}\n${footer}`, full, cut: true };
}
