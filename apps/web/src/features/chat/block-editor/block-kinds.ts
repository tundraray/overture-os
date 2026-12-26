import type { Node } from '@milkdown/kit/prose/model';
import { REPORT_FENCE_LANGUAGE } from '@overture-os/contracts';
import {
  INLINE_VIS_LANGUAGE,
  MERMAID_LANGUAGE,
} from '@/features/chat/inline-vis/fence';
import type { AnnouncementKey } from '@/lib/live/announcer-store';

/** The kinds of a text block, in the order of the menu that turns one into another. */
export const TEXT_KINDS = [
  'text',
  'heading1',
  'heading2',
  'heading3',
  'bulletList',
  'numberedList',
  'taskList',
  'quote',
  'code',
] as const;
export type TextKind = (typeof TEXT_KINDS)[number];

/** What the menu of a table does at a cell, in the order of the menu. */
export const TABLE_EDITS = [
  'rowAbove',
  'rowBelow',
  'columnLeft',
  'columnRight',
  'deleteRow',
  'deleteColumn',
] as const;
export type TableEdit = (typeof TABLE_EDITS)[number];

/** A block the editor does not edit inside; `asIs` is markup it cannot format. */
type VerbatimKind = 'visualization' | 'report' | 'diagram' | 'formula' | 'asIs';

/** `heading` is a heading below level 3, which the menu does not offer. */
export type BlockKind =
  TextKind | VerbatimKind | 'heading' | 'table' | 'divider';

/** The catalogue key of each kind's name. */
export const BLOCK_KIND_NAMES = {
  text: 'agents.documents.editor.blocks.text',
  heading1: 'agents.documents.editor.blocks.heading1',
  heading2: 'agents.documents.editor.blocks.heading2',
  heading3: 'agents.documents.editor.blocks.heading3',
  heading: 'agents.documents.editor.insert.heading',
  bulletList: 'agents.documents.editor.insert.bulletList',
  numberedList: 'agents.documents.editor.insert.numberedList',
  taskList: 'agents.documents.editor.insert.taskList',
  quote: 'agents.documents.editor.insert.quote',
  code: 'agents.documents.editor.insert.code',
  table: 'agents.documents.editor.insert.table',
  divider: 'agents.documents.editor.insert.divider',
  visualization: 'chat.inlineVis.untitled',
  report: 'chat.caption.report',
  diagram: 'chat.diagram.untitled',
  formula: 'agents.documents.editor.blocks.formula',
  asIs: 'agents.documents.editor.blocks.asIs',
} as const satisfies Record<BlockKind, AnnouncementKey>;

const FENCE_KINDS: Readonly<Record<string, VerbatimKind>> = {
  [INLINE_VIS_LANGUAGE]: 'visualization',
  [REPORT_FENCE_LANGUAGE]: 'report',
  [MERMAID_LANGUAGE]: 'diagram',
  math: 'formula',
};

/** What a verbatim block's source is; `info` is its fence line after the language and `code` the lines inside. */
export function readVerbatim(raw: string): {
  kind: VerbatimKind;
  info: string;
  code: string;
} {
  const [first = '', ...rest] = raw.split(/\r?\n/);
  const fence = /^(?:`{3,}|~{3,})\s*(\S*)(.*)$/.exec(first);
  if (fence !== null)
    return {
      kind: FENCE_KINDS[fence[1]] ?? 'asIs',
      info: fence[2].trim(),
      code: rest.slice(0, -1).join('\n'),
    };
  return {
    kind: raw.startsWith('<') ? 'asIs' : 'formula',
    info: '',
    code: raw,
  };
}

/** The kind of a block of the document. */
export function blockKind(node: Node): BlockKind {
  switch (node.type.name) {
    case 'heading': {
      const { level } = node.attrs;
      return level === 1
        ? 'heading1'
        : level === 2
          ? 'heading2'
          : level === 3
            ? 'heading3'
            : 'heading';
    }
    case 'bullet_list':
    case 'ordered_list':
      if (typeof node.firstChild?.attrs.checked === 'boolean')
        return 'taskList';
      return node.type.name === 'ordered_list' ? 'numberedList' : 'bulletList';
    case 'blockquote':
      return 'quote';
    case 'code_block':
      return 'code';
    case 'hr':
      return 'divider';
    case 'table':
      return 'table';
    case 'verbatim':
      return readVerbatim(node.attrs.raw).kind;
    default:
      return 'text';
  }
}

/** Whether the editor does not edit inside a block of the kind. */
export const isVerbatimKind = (kind: BlockKind): kind is VerbatimKind =>
  kind === 'asIs' || Object.values(FENCE_KINDS).some((one) => one === kind);
