import {
  DocumentRefSchema,
  documentLine,
  NOTEPAD_APPEND_TOOL,
  NOTEPAD_CREATE_TOOL,
  NOTEPAD_LIST_TOOL,
  NOTEPAD_PAST_TOOL,
  NOTEPAD_READ_TOOL,
  NOTEPAD_REPLACE_TOOL,
} from '@overture-os/contracts';
import type {
  DocumentsRepository,
  NotepadScope,
  SettingsRepository,
} from '@overture-os/db';
import { z } from 'zod';

import { descriptionLine } from '../../start/chat-listing';
import {
  linesOf,
  PageArgsShape,
  pageAnswer,
  readPage,
} from '../results/large-result';
import { REPORT_BLOCK_RULE } from '../presentation/report-block';
import type { InCommitAgentTool, ToolCaller, ToolRunResult } from '../tool';
import { type DocumentEdit, editDocument } from './edit-document';
import type { NotepadDocuments } from './notepad-documents';

/** The most past documents `notepad_past` lists (KD-6). */
const PAST_DOCUMENTS_MAX = 30;

/** The longest part of a document one call should carry, in characters: well within the answer limit of a model. */
const PART_MAX_CHARS = 12_000;

const documentNumber = DocumentRefSchema.shape.id.describe(
  'The number of the document',
);

const sectionHeading = z.string().min(1).optional();

const CreateArgsSchema = z.object({
  title: z
    .string()
    .overwrite(descriptionLine)
    .min(1)
    .max(200)
    .describe('A short title of the document'),
  description: z
    .string()
    .overwrite(descriptionLine)
    .min(1)
    .max(300)
    .describe('One line saying what the document holds, shown in lists'),
  text: z
    .string()
    .describe('The first part of the text, Markdown; may be empty'),
  report: z
    .boolean()
    .default(false)
    .describe('true — the document is the full result for the user'),
});
type CreateArgs = z.infer<typeof CreateArgsSchema>;

const AppendArgsSchema = z.object({
  document: documentNumber,
  section: sectionHeading.describe(
    'The heading of the section to add the text after; leave it out to add to the end of the document',
  ),
  text: z.string().describe('The text to add'),
});
type AppendArgs = z.infer<typeof AppendArgsSchema>;

const ReplaceArgsSchema = z.object({
  document: documentNumber,
  section: sectionHeading.describe(
    'The heading of the section to replace; give either section or old',
  ),
  old: z
    .string()
    .min(1)
    .optional()
    .describe(
      'For a small change: a fragment copied exactly from the document; it must occur exactly once',
    ),
  new: z
    .string()
    .describe('The new text of the section or the fragment; empty removes it'),
});
type ReplaceArgs = z.infer<typeof ReplaceArgsSchema>;

const ReadArgsSchema = z.object({
  document: documentNumber,
  ...PageArgsShape,
});
type ReadArgs = z.infer<typeof ReadArgsSchema>;

const NoArgsSchema = z.object({});
type NoArgs = z.infer<typeof NoArgsSchema>;

const PART_RULE = `A part is at most ${PART_MAX_CHARS} characters and ends where a section or a paragraph ends.`;

const CREATE_DESCRIPTION = [
  'Create a new document in your notepad, which the user sees in the conversation and the agents working with you share.',
  'Only for a new document: change an existing one with notepad_replace or notepad_append.',
  `One answer cannot hold a long text: write a large document in parts, notepad_create with the first part, then notepad_append. ${PART_RULE}`,
  'The full result for the user is a document with report true.',
  'The answer gives the number and the size of the document, never its text.',
  REPORT_BLOCK_RULE,
].join(' ');

/** How a write behaves when its change waits for a decision. */
const PROPOSAL_RULE =
  'Once a person has edited a document or it is open to other people, a change goes into its proposal, which waits for a decision.';

const APPEND_DESCRIPTION = `Add text to a document of your notepad by its number: to its end, or right after a section with its subsections when section names its heading. ${PART_RULE} The answer gives the new size, never the text. ${PROPOSAL_RULE} ${REPORT_BLOCK_RULE}`;

const REPLACE_DESCRIPTION =
  'Change a document of your notepad by its number. To change a section, name its heading in section and send only the ' +
  'new text in new, never the old text; the section is replaced with its subsections and keeps its heading unless new ' +
  'starts with one. For a small change give old instead: a fragment copied exactly from the document that occurs exactly ' +
  `once. An empty new removes the section or the fragment. The answer gives the new size, never the text. ${PROPOSAL_RULE}`;

const READ_DESCRIPTION =
  'Read a page of a document by its number: lines from offset (1 = first), at most limit lines and one page of a ' +
  'bounded size. Reads the documents of your notepad, and the past documents notepad_past lists when you have it.';

const LIST_DESCRIPTION =
  'List the documents of your notepad in the order of creation: number, title, description, report mark, who wrote ' +
  'last, size and a mark of a pending proposal.';

const PAST_DESCRIPTION = `List up to ${PAST_DOCUMENTS_MAX} documents of your earlier runs for this user, most recently changed first; read one with notepad_read.`;

/**
 * The notepad the caller works in (design-notepad.md KD-3; document-coediting KD-6): the whole tree for a
 * conversation's root, the deep agent's run for itself and for the subagent it started. Only from the caller, never
 * from the arguments.
 */
function scopeOf(caller: ToolCaller): NotepadScope {
  if (caller.root) return { rootId: caller.rootId };
  if (caller.run.subagent === null) return { runId: caller.agentId };
  if (caller.parentId === null)
    throw new Error(
      `Subagent ${caller.agentId} has no parent deep agent to keep a notepad`,
    );
  return { runId: caller.parentId };
}

/** Past documents are the deep agent's only (design-notepad.md KD-6), never a subagent's or the chat agent's. */
function readsPast(caller: ToolCaller): boolean {
  return !caller.root && caller.run.subagent === null;
}

/** The log fields of a call's arguments, as the model wrote them: the number, the title, whether a section is named and lengths, never texts. */
function loggedNotepadArgs(
  args: Record<string, unknown>,
): Record<string, unknown> {
  const lengthOf = (value: unknown) =>
    typeof value === 'string' ? value.length : null;
  return {
    document: typeof args.document === 'number' ? args.document : null,
    bySection: typeof args.section === 'string',
    title: typeof args.title === 'string' ? args.title : null,
    textLength: lengthOf(args.text),
    oldLength: lengthOf(args.old),
    newLength: lengthOf(args.new),
  };
}

/** The change a `notepad_replace` call asks for; null — it names both a section and a fragment, or neither. */
function replacementOf({
  section,
  old,
  new: text,
}: ReplaceArgs): DocumentEdit | null {
  if (section !== undefined && old === undefined)
    return { kind: 'replace_section', section, new: text };
  if (old !== undefined && section === undefined)
    return { kind: 'replace', old, new: text };
  return null;
}

function refused(text: string): ToolRunResult {
  return { kind: 'refused', reason: 'invalid_arguments', text };
}

function notFound(document: number): ToolRunResult {
  return refused(
    `There is no document ${document}; call notepad_list to see the documents and their numbers.`,
  );
}

/** The size line of a text in a write's answer. */
function sizeOf(text: string): string {
  return `${text.length} characters, ${linesOf(text).length} lines`;
}

function written(
  document: { id: number; title: string },
  text: string,
): ToolRunResult {
  return {
    kind: 'done',
    outcome: 'success',
    text: `${documentLine(document)}\nSize: ${sizeOf(text)}`,
  };
}

/** The answer of a write that landed in the proposal (DC-3): the same first line, then what happened. */
function proposed(
  document: { id: number; title: string },
  text: string,
): ToolRunResult {
  return {
    kind: 'done',
    outcome: 'success',
    text: [
      documentLine(document),
      'A person has edited this document, it is open to other people, or a proposal already waits, so the change waits ' +
        "in its proposal for the user's decision; the saved text did not change. Further changes go into " +
        'the same proposal.',
      `Proposal size: ${sizeOf(text)}`,
    ].join('\n'),
  };
}

/**
 * The six notepad tools (design-notepad.md KD-2, KD-3, KD-5, KD-6; Contract). Each runs
 * in the step's commit, so a document changes with the call's `tool_result` or not at all. The notepad comes from
 * the caller; a document number of the arguments is looked up only in that notepad or under the KD-6 rule of past
 * documents. A write lands only when the document is unchanged since the tool read it.
 */
export function createNotepadTools(deps: {
  readonly documentRows: DocumentsRepository;
  readonly documents: NotepadDocuments;
  readonly settingsRows: Pick<SettingsRepository, 'read'>;
}): [
  InCommitAgentTool<CreateArgs>,
  InCommitAgentTool<AppendArgs>,
  InCommitAgentTool<ReplaceArgs>,
  InCommitAgentTool<ReadArgs>,
  InCommitAgentTool<NoArgs>,
  InCommitAgentTool<NoArgs>,
] {
  const { documentRows, documents, settingsRows } = deps;

  /** A notepad tool: its call runs on the caller's notepad. */
  function notepadTool<Args extends Record<string, unknown>>(tool: {
    readonly name: string;
    readonly description: string;
    readonly argsSchema: z.ZodType<Args>;
    readonly readOnly?: true;
    run(
      args: Args,
      scope: NotepadScope,
      caller: ToolCaller,
    ): Promise<ToolRunResult>;
  }): InCommitAgentTool<Args> {
    return {
      name: tool.name,
      description: tool.description,
      argsSchema: tool.argsSchema,
      ...(tool.readOnly === undefined ? {} : { readOnly: tool.readOnly }),
      mode: 'in_commit',
      loggedArgs: loggedNotepadArgs,
      async execute({ args, caller }) {
        return tool.run(args, scopeOf(caller), caller);
      },
    };
  }

  /** Reads the notepad's document and writes the edit through the one rule of changing a document (KD-5). */
  async function edit(
    document: number,
    change: DocumentEdit,
    scope: NotepadScope,
    caller: ToolCaller,
  ): Promise<ToolRunResult> {
    const row = await documentRows.findInNotepad(scope, document);
    if (row === undefined) return notFound(document);
    const write = await documents.writeByAgent(row, change, caller.agentId);
    if (write.kind === 'refused') return refused(write.text);
    if (write.kind === 'stale')
      return refused(
        `Document ${document} changed in a parallel step since it was read; repeat the change.`,
      );
    if (write.kind === 'proposed') return proposed(row, write.text);
    return written(row, write.text);
  }

  const create = notepadTool({
    name: NOTEPAD_CREATE_TOOL,
    description: CREATE_DESCRIPTION,
    argsSchema: CreateArgsSchema,
    async run(args, scope, caller) {
      const decision = editDocument('', { kind: 'append', text: args.text });
      if (decision.kind === 'refused') return refused(decision.text);
      // The chat agent's document belongs to the conversation's root (KD-6).
      const row = await documents.create({
        conversationId: 'runId' in scope ? scope.runId : scope.rootId,
        title: args.title,
        description: args.description,
        text: decision.text,
        report: args.report,
        authorId: caller.agentId,
      });
      return written(row, decision.text);
    },
  });

  const append = notepadTool({
    name: NOTEPAD_APPEND_TOOL,
    description: APPEND_DESCRIPTION,
    argsSchema: AppendArgsSchema,
    run: (args, scope, caller) =>
      edit(
        args.document,
        args.section === undefined
          ? { kind: 'append', text: args.text }
          : {
              kind: 'insert_after_section',
              section: args.section,
              text: args.text,
            },
        scope,
        caller,
      ),
  });

  const replace = notepadTool({
    name: NOTEPAD_REPLACE_TOOL,
    description: REPLACE_DESCRIPTION,
    argsSchema: ReplaceArgsSchema,
    async run(args, scope, caller) {
      const change = replacementOf(args);
      return change === null
        ? refused('Give exactly one of section and old.')
        : edit(args.document, change, scope, caller);
    },
  });

  const read = notepadTool({
    name: NOTEPAD_READ_TOOL,
    readOnly: true,
    description: READ_DESCRIPTION,
    argsSchema: ReadArgsSchema,
    async run(args, scope, caller) {
      // Past documents are read without a proposal (AC-02.4).
      const own = await documentRows.findInNotepad(scope, args.document);
      const row =
        own ??
        (readsPast(caller)
          ? await documentRows.findPast(
              { runId: caller.agentId, ownerId: caller.ownerId },
              args.document,
            )
          : undefined);
      if (row === undefined) return notFound(args.document);
      const proposal = own?.proposalText ?? null;
      const page = await readPage(settingsRows, proposal ?? row.text, args);
      return pageAnswer(page, args.offset, [
        documentLine(row),
        ...(proposal === null
          ? []
          : [
              "This is the text with the pending proposal, which waits for the user's decision; the saved " +
                'text has no proposal.',
            ]),
      ]);
    },
  });

  const list = notepadTool({
    name: NOTEPAD_LIST_TOOL,
    readOnly: true,
    description: LIST_DESCRIPTION,
    argsSchema: NoArgsSchema,
    async run(_args, scope) {
      const rows = await documentRows.listNotepad(scope);
      if (rows.length === 0)
        return { kind: 'done', outcome: 'empty', text: 'The notepad is empty' };
      const text = rows
        .map(
          (row) =>
            `${row.id}. ${row.title}${row.report ? ' [report]' : ''}${row.proposalAt === null ? '' : ' [pending proposal]'} — ${row.description} (last written by ${row.writer ?? 'the user'}, ${row.chars} characters)`,
        )
        .join('\n');
      return { kind: 'done', outcome: 'success', text };
    },
  });

  const past = notepadTool({
    name: NOTEPAD_PAST_TOOL,
    readOnly: true,
    description: PAST_DESCRIPTION,
    argsSchema: NoArgsSchema,
    async run(_args, _scope, caller) {
      const rows = await documentRows.past(
        { runId: caller.agentId, ownerId: caller.ownerId },
        PAST_DOCUMENTS_MAX,
      );
      if (rows.length === 0)
        return {
          kind: 'done',
          outcome: 'empty',
          text: 'There are no past documents; a temporary deep agent never has any.',
        };
      const text = rows
        .map(
          (row) =>
            `${row.id}. ${row.title} — ${row.description} (changed ${row.updatedAt.toISOString()})`,
        )
        .join('\n');
      return { kind: 'done', outcome: 'success', text };
    },
  });

  return [create, append, replace, read, list, past];
}
