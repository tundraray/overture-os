'use client';
import {
  Fragment,
  useId,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type SyntheticEvent,
  type TextareaHTMLAttributes,
} from 'react';
import { useFormatter, useTranslations } from 'use-intl';
import { ClockIcon } from 'lucide-react';
import type { TriggerMatcher, TriggerItem } from '@assistant-ui/react';
import type { MentionOptionsResponse } from '@overture-os/contracts';
import type { ChatApi, Pill } from '@overture-os/client';
import type { ComposerCommand, ChatRecordRow } from './composer-records';
import { useCompactCommand } from './history-mark';
import { USER_SEARCH_DELAY_MS, useDebouncedValue } from './use-debounced-value';
import { useResource, type ReadErrors } from './use-resource';
import { MENTION_KIND_ICON, mentionKey } from './mention-pill';
import { StateBadge } from './state-badge';
import { formatListTime } from './formats';
import { useConversationName } from './lib/shell/use-assistant';
/** GET /api/mentions takes at most this many characters of the text after `@`. */
const MENTION_QUERY_MAX = 200;

/** `/` as the field's first character, with no whitespace up to the caret (chat-scheduling SL-01, KD-6). */
const COMMAND_MATCHER: TriggerMatcher = (text, _sign, caret) => {
  const typed = /^\/(\S*)$/.exec(text.slice(0, caret));
  return typed === null
    ? null
    : { query: typed[1] ?? '', offset: 0, endOffset: caret };
};

/** `@` at the start of the field or after whitespace, with no whitespace up to the caret (improvements IM-12). */
const MENTION_MATCHER: TriggerMatcher = (text, _sign, caret) => {
  const typed = /(?:^|\s)@(\S*)$/.exec(text.slice(0, caret));
  if (typed === null) return null;
  const query = typed[1] ?? '';
  return { query, offset: caret - query.length - 1, endOffset: caret };
};

/** The groups of the `@` list (UXRD MN-01) and of the `/` list, each in its order. */
export type ComposerGroup =
  'agents' | 'conversations' | 'documents' | 'tasks' | 'commands' | 'skills';

const MENTION_GROUPS: readonly ComposerGroup[] = [
  'agents',
  'conversations',
  'documents',
  'tasks',
];

const COMMAND_GROUPS: readonly ComposerGroup[] = ['commands', 'skills'];

/** The server matched these groups to the text already; the others narrow by name. */
const SERVER_MATCHED: ReadonlySet<string> = new Set<ComposerGroup>([
  'conversations',
  'documents',
  'tasks',
]);

/**
 * A row of a list — an agent or skill of «+», a conversation, document or task to mention, or a command. Choosing it
 * removes the typed sign with what follows it, then runs `run`.
 */
export type ComposerOption = ComposerCommand & {
  group: ComposerGroup;
  /** A plugin's agent names its plugin, as in «+». */
  source?: string | null;
  /** A skill agents do not take by themselves says so, as in «+» (CM-01). */
  mark?: string | null;
  /** The option's accessible name when its text is not it: «{name}, {kind}» of a mention (mention.md). */
  label?: string;
  /** Shown with the reason in its hint and not chosen. */
  disabled?: boolean;
};

/** A mention's row: choosing it puts its pill. */
type MentionRow = Omit<ComposerOption, 'run'> & {
  group: 'conversations' | 'documents' | 'tasks';
  pill: Pill;
};

/** Where the read of the mentions stands for the text as it is now typed. */
type MentionStatus = 'searching' | 'ready' | 'error';

type FieldProps = Pick<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  'role' | 'aria-expanded' | 'aria-autocomplete' | 'onChange' | 'onSelect'
>;

export type AgentMention = {
  /** The field's combobox role while a list is open, and the handlers that follow its caret. */
  fieldProps: FieldProps;
  /** Esc closes the open list until the caret moves again, as the library's own Esc does. */
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  /** The `@` and `/` lists above the field, inside the field's `TriggerPopoverRoot`. */
  lists: ReactNode;
};

type TriggerProps = {
  enabled: boolean;
  text: string;
  threadId?: string;
  agents: readonly ChatRecordRow[];
  skills: readonly ChatRecordRow[];
  agentCommands: readonly ComposerCommand[];
  chooseRecord: (row: ChatRecordRow) => void;
  addPill: (pill: Pill) => void;
  prepend: (text: string) => void;
  compact?: () => void;
  /** The `/` list has no other command: the message goes to a CLI. */
  compactOnly?: boolean;
  mentionOptions: ChatApi['mentionOptions'];
  errors?: ReadErrors;
};
export function useComposerTriggers({
  enabled,
  text,
  threadId,
  agents,
  skills,
  agentCommands,
  chooseRecord,
  addPill,
  prepend,
  compact,
  compactOnly = false,
  mentionOptions,
  errors,
}: TriggerProps) {
  const t = useTranslations('chat.composer');
  const tMention = useTranslations('chat.mention');
  const compactCommand = useCompactCommand();
  // The library starts with the caret at the end of the text the field opens with, and follows the field's events.
  const [caret, setCaret] = useState(text.length);
  const [dismissed, setDismissed] = useState(false);
  const at = Math.min(caret, text.length);
  const command = !enabled || dismissed ? null : COMMAND_MATCHER(text, '/', at);
  const mention =
    !enabled || dismissed || command !== null
      ? null
      : MENTION_MATCHER(text, '@', at);
  const open = command !== null || mention !== null;
  const options = useMentionOptions(
    threadId,
    mention?.query ?? null,
    mentionOptions,
    errors,
  );
  const mentionRows = useMentionRows(options.data);

  // context-compaction KD-10: puts nothing in the field and compacts at once (the exception to FR-08).
  const compactRows: ComposerOption[] =
    compact === undefined
      ? []
      : [
          {
            ...compactCommand,
            group: 'commands',
            // A failure is logged by the store; 409 re-reads the view and the row goes.
            run: compact,
          },
        ];
  const commandRows: ComposerOption[] = compactOnly
    ? compactRows
    : [
        {
          key: 'schedule',
          icon: ClockIcon,
          name: t('commands.schedule'),
          hint: t('commands.scheduleHint'),
          group: 'commands',
          // Only a phrase, through `setText`: a text seed would drop the agent chips (KD-6).
          run: () => prepend(t('commands.scheduleText')),
        },
        ...compactRows,
        ...agentCommands.map((agentCommand) => ({
          ...agentCommand,
          group: 'commands' as const,
        })),
        ...skills.map((skill) => ({
          key: skill.chip.id,
          icon: skill.icon,
          name: skill.chip.name,
          hint: skill.hint,
          source: skill.source,
          mark: skill.manual ? t('manual') : null,
          group: 'skills' as const,
          run: () => chooseRecord(skill),
        })),
      ];
  const agentRows: ComposerOption[] = [
    ...agents.map((agent) => ({
      key: agent.chip.id,
      icon: agent.icon,
      name: agent.chip.name,
      hint: agent.hint,
      source: agent.source,
      group: 'agents' as const,
      disabled: agent.cli?.unavailable != null,
      run: () => chooseRecord(agent),
    })),
    ...mentionRows.map((row) => ({
      ...row,
      run: () => addPill(row.pill),
    })),
  ];

  const follow = (event: SyntheticEvent<HTMLTextAreaElement>): void => {
    setCaret(event.currentTarget.selectionStart);
    setDismissed(false);
  };

  const fieldProps = {
    ...(open && {
      role: 'combobox',
      'aria-expanded': true as const,
      'aria-autocomplete': 'list' as const,
    }),
    onChange: follow,
    onSelect: follow,
  };
  const dismiss = () => setDismissed(true);
  const slash = {
    sign: '/' as const,
    label: t('commands.label'),
    groups: COMMAND_GROUPS,
    matcher: COMMAND_MATCHER,
    rows: commandRows,
    lineOf: (count: number) => (count === 0 ? t('commands.none') : null),
  };
  const atSign = {
    sign: '@' as const,
    label: t('agents'),
    groups: MENTION_GROUPS,
    matcher: MENTION_MATCHER,
    rows: agentRows,
    isLoading: options.status === 'searching',
    lineOf: (count: number) =>
      options.status === 'searching'
        ? tMention('searching')
        : options.status === 'error'
          ? tMention('loadFailed')
          : count === 0
            ? tMention('nothingFound')
            : null,
  };
  return {
    fieldProps,
    dismiss,
    active: command
      ? { match: command, list: slash }
      : mention
        ? { match: mention, list: atSign }
        : null,
    slash,
    atSign,
  };
}

function useMentionOptions(
  threadId: string | undefined,
  typed: string | null,
  read: ChatApi['mentionOptions'],
  errors?: ReadErrors,
): { data: MentionOptionsResponse | null; status: MentionStatus } {
  const query = typed?.slice(0, MENTION_QUERY_MAX) ?? null;
  const searched = useDebouncedValue(query, USER_SEARCH_DELAY_MS);
  const closed = query === null || searched === null;
  const resource = useResource<MentionOptionsResponse | null>(
    () => (closed ? Promise.resolve(null) : read({ q: searched, threadId })),
    closed ? 'closed' : `${threadId ?? ''}:${searched}`,
    'chat',
    errors,
  );
  // Rows of an older text never show: the groups wait for the text as it stands (MN-01, «Загрузка»).
  if (searched !== query || resource.status === 'loading')
    return { data: null, status: 'searching' };
  if (resource.status === 'error') return { data: null, status: 'error' };
  return { data: resource.data ?? null, status: 'ready' };
}

/** The rows of the three mention groups with their notes (MC-3); none before the first answer. */
function useMentionRows(data: MentionOptionsResponse | null): MentionRow[] {
  const t = useTranslations('chat.mention');
  const conversationName = useConversationName();
  const tStatus = useTranslations('tracker.status');
  const format = useFormatter();
  if (data === null) return [];
  const row = (
    group: MentionRow['group'],
    pill: Pill,
    hint: string,
  ): MentionRow => ({
    key: mentionKey(pill.ref),
    icon: MENTION_KIND_ICON[pill.ref.kind],
    name: pill.title,
    hint,
    group,
    label: t('option', {
      name: pill.title,
      kind: t('kind', { kind: pill.ref.kind }),
    }),
    pill,
  });
  return [
    ...data.conversations.map((conversation) =>
      row(
        'conversations',
        {
          ref: { kind: 'conversation', id: conversation.id },
          // mention.md, Content Rules: a conversation without a title as in the conversation list.
          title: conversationName(conversation),
        },
        t('conversationNote', {
          time: formatListTime(format, conversation.updatedAt),
        }),
      ),
    ),
    ...data.documents.map((document) =>
      row(
        'documents',
        {
          ref: {
            kind: 'document',
            id: document.id,
            threadId: document.threadId,
          },
          title: document.title,
        },
        t('documentNote', {
          conversation: conversationName({
            id: document.threadId,
            title: document.threadTitle,
          }),
        }),
      ),
    ),
    ...data.tasks.map((task) =>
      row(
        'tasks',
        { ref: { kind: 'task', id: task.id }, title: task.title },
        t('taskNote', { status: tStatus(task.status) }),
      ),
    ),
  ];
}

/** The heading of each group: agents, commands and skills keep the titles of «+». */
const GROUP_TITLE = {
  agents: 'composer.agents',
  commands: 'composer.commands.label',
  skills: 'composer.skills',
  conversations: 'mention.groups.conversations',
  documents: 'mention.groups.documents',
  tasks: 'mention.groups.tasks',
} as const satisfies Record<ComposerGroup, string>;

/** A row with the library's item it stands for; its place in the list is its index. */
type Entry = { row: ComposerOption; item: TriggerItem };

/**
 * UXRD MN-01: the entries in `groups`, a group without rows not shown; `line` — searching, the error or nothing found —
 * stands under the first group.
 */
export function ComposerOptionGroups({
  option,
  groups,
  entries,
  line,
}: {
  option: (row: ComposerOption, item: TriggerItem, index: number) => ReactNode;
  groups: readonly ComposerGroup[];
  entries: readonly Entry[];
  line: string | null;
}) {
  const t = useTranslations('chat');
  const groupId = useId();
  const [first, ...rest] = groups.map((group) => ({
    group,
    entries: entries.flatMap((entry, index) =>
      entry.row.group === group ? [{ ...entry, index }] : [],
    ),
  }));
  const groupOf = ({
    group,
    entries: grouped,
  }: {
    group: ComposerGroup;
    entries: (Entry & { index: number })[];
  }): ReactNode =>
    grouped.length > 0 && (
      <div key={group} role="group" aria-labelledby={`${groupId}-${group}`}>
        <div
          id={`${groupId}-${group}`}
          role="presentation"
          className="text-muted-foreground px-1.5 pt-1.5 pb-1 text-caption"
        >
          {t(GROUP_TITLE[group])}
        </div>
        {grouped.map(({ row, item, index }) => (
          <Fragment key={item.id}>{option(row, item, index)}</Fragment>
        ))}
      </div>
    );
  return (
    <>
      {first !== undefined && groupOf(first)}
      {line !== null && (
        <p role="status" className="text-muted-foreground px-1.5 py-1 text-ui">
          {line}
        </p>
      )}
      {rest.map(groupOf)}
    </>
  );
}

export function ComposerOptionLabel({
  row,
  hintId,
}: {
  row: ComposerOption;
  hintId: string;
}) {
  const Icon = row.icon;
  return (
    <>
      <Icon
        aria-hidden
        className="text-muted-foreground mt-0.5 size-4 shrink-0"
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 gap-1">
          <span className="truncate">{row.name}</span>
          {row.source != null && (
            <span className="text-muted-foreground max-w-1/2 shrink-0 truncate">
              · {row.source}
            </span>
          )}
        </span>
        {/* SL-01, 360 px: the hints wrap in a list as wide as the field. */}
        <span
          id={hintId}
          className="text-muted-foreground truncate text-caption max-[480px]:whitespace-normal"
        >
          {row.hint}
        </span>
      </span>
      {row.mark != null && <StateBadge variant="source">{row.mark}</StateBadge>}
    </>
  );
}

export const COMPOSER_LIST_CLASS =
  'bg-popover text-popover-foreground ring-foreground/10 absolute bottom-full left-0 z-20 mb-2 max-h-80 w-max max-w-full min-w-80 overflow-y-auto rounded-lg p-1 shadow-lg ring-1 max-[480px]:w-full max-[480px]:min-w-0';
export const COMPOSER_OPTION_CLASS =
  'aria-selected:bg-accent aria-selected:text-accent-foreground aria-disabled:opacity-50 flex w-full cursor-default items-start gap-1.5 rounded-md px-1.5 py-1.5 text-left text-ui outline-none select-none';
export const serverMatched = (group: string) => SERVER_MATCHED.has(group);
