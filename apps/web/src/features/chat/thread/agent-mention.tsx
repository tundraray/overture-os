'use client';

import {
  useId,
  useLayoutEffect,
  useMemo,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type SyntheticEvent,
  type TextareaHTMLAttributes,
} from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import {
  ComposerPrimitive,
  useAui,
  useAuiState,
  type TriggerAdapter,
  type TriggerCategory,
  type TriggerItem,
  type TriggerMatcher,
} from '@assistant-ui/react';
import { ClockIcon, FoldVerticalIcon } from 'lucide-react';
import type { MentionOptionsResponse } from '@overture-os/contracts';
import {
  useAgentCommands,
  useChatAgents,
  useChatSkills,
  type ComposerCommand,
} from '@/features/chat/thread/composer-actions';
import {
  MENTION_KIND_ICON,
  mentionKey,
} from '@/features/chat/thread/mention-pill';
import { useFeed, useFeedSelector } from '@/features/chat/feed/feed-context';
import { useShellServices } from '@/lib/shell/shell-services';
import { StateBadge } from '@/components/state-badge';
import {
  NEW_THREAD_TARGET,
  type Pill,
  type SeedTarget,
} from '@/lib/shell/composer-seed';
import {
  USER_SEARCH_DELAY_MS,
  useDebouncedValue,
} from '@/hooks/use-debounced-value';
import { useResource } from '@/hooks/use-resource';
import { formatListTime } from '@/i18n/formats';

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
type Group =
  'agents' | 'conversations' | 'documents' | 'tasks' | 'commands' | 'skills';

const MENTION_GROUPS: readonly Group[] = [
  'agents',
  'conversations',
  'documents',
  'tasks',
];

const COMMAND_GROUPS: readonly Group[] = ['commands', 'skills'];

/** The server matched these groups to the text already; the others narrow by name. */
const SERVER_MATCHED: ReadonlySet<string> = new Set<Group>([
  'conversations',
  'documents',
  'tasks',
]);

/**
 * A row of a list — an agent or skill of «+», a conversation, document or task to mention, or a command. Choosing it
 * removes the typed sign with what follows it, then runs `run`.
 */
type Row = ComposerCommand & {
  group: Group;
  /** A plugin's agent names its plugin, as in «+». */
  source?: string | null;
  /** A skill agents do not take by themselves says so, as in «+» (CM-01). */
  mark?: string | null;
  /** The option's accessible name when its text is not it: «{name}, {kind}» of a mention (mention.md). */
  label?: string;
};

/** A mention's row: choosing it puts its pill. */
type MentionRow = Omit<Row, 'run'> & {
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

/**
 * improvements IM-12, KD-7: `@` in the field of a conversation with «+» opens the rows of "Agents" above it, then the
 * conversations, documents and tasks to mention, read after a pause in typing (composer-context KD-2, MN-01); `/` as
 * the field's first character opens "Commands" (chat-scheduling SL-01, KD-6). Both are the library's trigger popovers
 * with the `Action` behaviour; it keeps focus in the field, moves the active row and removes the sign with what was
 * typed after it. A choice then runs its row: an agent puts the same chip as «+» after the field's chips; a
 * conversation, document or task puts its pill after the field's pills (MC-4); "Schedule" starts the phrase
 * "Schedule: " and keeps the chips; "Compact context", offered while the view says `compactable`, compacts the history
 * at once (context-compaction KD-10); the other commands do what their «+» item does; a skill of "Skills", the group
 * after "Commands", puts the same chip as «+». Nothing is sent.
 *
 * The caret is followed here too, with the same matchers the popovers take: the text after `@` keys the read of the
 * mentions, and the field names itself a combobox only while a list is open.
 */
export function useAgentMention(target: SeedTarget): AgentMention {
  const t = useTranslations('chat.composer');
  const tMention = useTranslations('chat.mention');
  const aui = useAui();
  const { composerSeed, announcer } = useShellServices();
  const agents = useChatAgents();
  const agentCommands = useAgentCommands(target);
  const skills = useChatSkills();
  const feed = useFeed();
  const compactable = useFeedSelector(
    (state) => state.view?.kind === 'thread' && state.view.chat.compactable,
    false,
  );
  const text = useAuiState((state) => state.composer.text);
  // The library starts with the caret at the end of the text the field opens with, and follows the field's events.
  const [caret, setCaret] = useState(text.length);
  const [dismissed, setDismissed] = useState(false);
  const at = Math.min(caret, text.length);
  const command = dismissed ? null : COMMAND_MATCHER(text, '/', at);
  const mention =
    dismissed || command !== null ? null : MENTION_MATCHER(text, '@', at);
  const open = command !== null || mention !== null;
  const options = useMentionOptions(target, mention?.query ?? null);
  const mentionRows = useMentionRows(options.data);

  const commandRows: Row[] = [
    {
      key: 'schedule',
      icon: ClockIcon,
      name: t('commands.schedule'),
      hint: t('commands.scheduleHint'),
      group: 'commands',
      // Only a phrase, through `setText`: a text seed would drop the agent chips (KD-6).
      run: () =>
        aui.composer.setText(
          t('commands.scheduleText') + aui.composer.getState().text,
        ),
    },
    // context-compaction KD-10: puts nothing in the field and compacts at once (the exception to FR-08).
    ...(feed !== null && compactable
      ? [
          {
            key: 'compact',
            icon: FoldVerticalIcon,
            name: t('commands.compact'),
            hint: t('commands.compactHint'),
            group: 'commands' as const,
            run: () => {
              // A failure is logged by the store; 409 re-reads the view and the row goes.
              feed.compact().catch(() => undefined);
            },
          },
        ]
      : []),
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
      run: () => composerSeed.put(target, { record: skill.chip }),
    })),
  ];
  const agentRows: Row[] = [
    ...agents.map((agent) => ({
      key: agent.chip.id,
      icon: agent.icon,
      name: agent.chip.name,
      hint: agent.hint,
      source: agent.source,
      group: 'agents' as const,
      run: () => composerSeed.put(target, { record: agent.chip }),
    })),
    ...mentionRows.map((row) => ({
      ...row,
      run: () => {
        composerSeed.addPills(target, [row.pill]);
        announcer
          .getState()
          .announce('announce.mentionAdded', { name: row.pill.title });
      },
    })),
  ];

  const follow = (event: SyntheticEvent<HTMLTextAreaElement>): void => {
    setCaret(event.currentTarget.selectionStart);
    setDismissed(false);
  };

  return {
    fieldProps: {
      ...(open && {
        role: 'combobox',
        'aria-expanded': true,
        'aria-autocomplete': 'list',
      }),
      onChange: follow,
      onSelect: follow,
    },
    onKeyDown: (event) => {
      if (open && event.key === 'Escape') setDismissed(true);
    },
    lists: (
      <>
        <TriggerList
          sign="/"
          matcher={COMMAND_MATCHER}
          label={t('commands.label')}
          groups={COMMAND_GROUPS}
          rows={commandRows}
          lineOf={(count) => (count === 0 ? t('commands.none') : null)}
        />
        <TriggerList
          sign="@"
          matcher={MENTION_MATCHER}
          label={t('agents')}
          groups={MENTION_GROUPS}
          rows={agentRows}
          isLoading={options.status === 'searching'}
          lineOf={(count) =>
            options.status === 'searching'
              ? tMention('searching')
              : options.status === 'error'
                ? tMention('loadFailed')
                : count === 0
                  ? tMention('nothingFound')
                  : null
          }
        />
      </>
    ),
  };
}

const NO_CATEGORIES: readonly TriggerCategory[] = [];
const NO_ITEMS: readonly TriggerItem[] = [];

/** A row's id in its list: the group keeps an agent apart from a skill or command of the same key. */
const itemId = (row: Row): string => `${row.group}:${row.key}`;

/**
 * mention.md, «Список над полем»: the groups are flat, so the list is the adapter's search alone — no category to step
 * into. A group the server matched stays as it is; the others narrow by name.
 */
function listAdapter(items: readonly TriggerItem[]): TriggerAdapter {
  return {
    categories: () => NO_CATEGORIES,
    categoryItems: () => NO_ITEMS,
    search: (query) => {
      const wanted = query.toLocaleLowerCase();
      return items.filter(
        (item) =>
          SERVER_MATCHED.has(item.type) ||
          item.label.toLocaleLowerCase().includes(wanted),
      );
    },
  };
}

const sameItems = (
  a: readonly TriggerItem[],
  b: readonly TriggerItem[],
): boolean =>
  a.length === b.length &&
  a.every(
    (item, index) =>
      item.id === b[index]?.id &&
      item.label === b[index].label &&
      item.description === b[index].description,
  );

/**
 * The list's items, the same array while their rows read the same: a new array is a new list to the library, which
 * makes its first row active again — right after the text or the answer changes, wrong on any other render.
 */
function useStableItems(rows: readonly Row[]): readonly TriggerItem[] {
  const items = rows.map((row) => ({
    id: itemId(row),
    type: row.group,
    label: row.name,
    description: row.hint,
  }));
  const [stable, setStable] = useState<readonly TriggerItem[]>(items);
  if (sameItems(stable, items)) return stable;
  setStable(items);
  return items;
}

/**
 * One list over the field — the `@` or the `/` one (mention.md, «Список над полем»): its rows in `groups`, the line of
 * `lineOf` — searching, the error or nothing found — under the first group.
 */
function TriggerList({
  sign,
  matcher,
  label,
  groups,
  rows,
  isLoading = false,
  lineOf,
}: {
  sign: '@' | '/';
  matcher: TriggerMatcher;
  label: string;
  groups: readonly Group[];
  rows: readonly Row[];
  isLoading?: boolean;
  lineOf: (count: number) => string | null;
}) {
  const byId = new Map(rows.map((row) => [itemId(row), row]));
  const items = useStableItems(rows);
  const adapter = useMemo(() => listAdapter(items), [items]);
  return (
    <ComposerPrimitive.TriggerPopover
      char={sign}
      matcher={matcher}
      adapter={adapter}
      isLoading={isLoading}
      aria-label={label}
      className="bg-popover text-popover-foreground ring-foreground/10 absolute bottom-full left-0 z-20 mb-2 max-h-80 w-max max-w-full min-w-80 overflow-y-auto rounded-lg p-1 shadow-lg ring-1 max-[480px]:w-full max-[480px]:min-w-0"
    >
      <ComposerPrimitive.TriggerPopover.Action
        removeOnExecute
        onExecute={(item) => byId.get(item.id)?.run()}
      />
      {/* The library wraps the rows in a group of its own; the groups of the list are ours. */}
      <ComposerPrimitive.TriggerPopoverItems role="presentation" aria-label="">
        {(shown) => (
          <ListGroups
            groups={groups}
            entries={shown.flatMap((item) => {
              const row = byId.get(item.id);
              return row === undefined ? [] : [{ row, item }];
            })}
            line={lineOf(shown.length)}
          />
        )}
      </ComposerPrimitive.TriggerPopoverItems>
    </ComposerPrimitive.TriggerPopover>
  );
}

/**
 * The conversations, documents and tasks for the text after `@` (`typed`; `null` — the `@` list is closed): read once
 * the text has stayed unchanged for `USER_SEARCH_DELAY_MS`, an answer to an older text dropped (KD-2); an error
 * reads again on the next change of the text.
 */
function useMentionOptions(
  target: SeedTarget,
  typed: string | null,
): { data: MentionOptionsResponse | null; status: MentionStatus } {
  const query = typed?.slice(0, MENTION_QUERY_MAX) ?? null;
  const { apiClient } = useShellServices();
  const searched = useDebouncedValue(query, USER_SEARCH_DELAY_MS);
  const threadId = target === NEW_THREAD_TARGET ? undefined : target;
  const closed = query === null || searched === null;
  const resource = useResource<MentionOptionsResponse | null>(
    () =>
      closed
        ? Promise.resolve(null)
        : apiClient.mentionOptions({ q: searched, threadId }),
    closed ? 'closed' : `${target}:${searched}`,
    'chat',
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
  const tThread = useTranslations('shell.thread');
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
          title: conversation.title ?? tThread('untitled'),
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
          conversation: document.threadTitle ?? tThread('untitled'),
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
} as const satisfies Record<Group, string>;

/** A row with the library's item it stands for; its place in the list is its index. */
type Entry = { row: Row; item: TriggerItem };

/**
 * UXRD MN-01: the entries in `groups`, a group without rows not shown; `line` — searching, the error or nothing found —
 * stands under the first group.
 */
function ListGroups({
  groups,
  entries,
  line,
}: {
  groups: readonly Group[];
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
    group: Group;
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
          <Option key={item.id} row={row} item={item} index={index} />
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

function Option({
  row,
  item,
  index,
}: {
  row: Row;
  item: TriggerItem;
  index: number;
}) {
  const Icon = row.icon;
  const hintId = `${useId()}-hint`;
  return (
    <ComposerPrimitive.TriggerPopoverItem
      item={item}
      index={index}
      render={<OptionButton />}
      aria-label={row.label}
      aria-describedby={row.label === undefined ? undefined : hintId}
      // The field keeps focus: a press must not blur it before the choice.
      onMouseDown={(event) => event.preventDefault()}
      className="aria-selected:bg-accent aria-selected:text-accent-foreground flex w-full cursor-default items-start gap-1.5 rounded-md px-1.5 py-1.5 text-left text-ui outline-none select-none"
    >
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
    </ComposerPrimitive.TriggerPopoverItem>
  );
}

/** The option's button: ↑ ↓ past the visible rows keep the active one, which the library marks selected, in view. */
function OptionButton(props: ComponentProps<'button'>) {
  const { id, 'aria-selected': selected } = props;
  useLayoutEffect(() => {
    if (selected !== true || id === undefined) return;
    document.getElementById(id)?.scrollIntoView?.({ block: 'nearest' });
  }, [id, selected]);
  return <button {...props} />;
}
