'use client';

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type ReactNode,
  type SyntheticEvent,
  type TextareaHTMLAttributes,
} from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { useAui, useAuiState } from '@assistant-ui/react';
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
import { threadsApiClient } from '@/features/chat/threads-api-client';
import { useFeed, useFeedSelector } from '@/features/chat/feed/feed-context';
import { useShellServices } from '@/features/shell/shell-actions';
import { StateBadge } from '@/components/state-badge';
import {
  NEW_THREAD_TARGET,
  type Pill,
  type SeedTarget,
} from '@/features/chat/composer-seed';
import {
  EMPLOYEE_SEARCH_DELAY_MS,
  useDebouncedValue,
} from '@/hooks/use-debounced-value';
import { useResource } from '@/hooks/use-resource';
import { formatListTime } from '@/i18n/formats';
import { cn } from '@/lib/utils';

/** GET /api/mentions takes at most this many characters of the text after `@`. */
const MENTION_QUERY_MAX = 200;

/** The sign being typed — `@` of an agent or `/` of a command —, where it stands and what follows it up to the caret. */
type Mention = { sign: '@' | '/'; start: number; query: string };

/**
 * `@` at the start of the field or after whitespace (IM-12), or `/` as the field's first character (SL-01), with no
 * whitespace between it and the caret.
 */
function mentionAt(text: string, caret: number): Mention | null {
  const before = text.slice(0, caret);
  const command = /^\/(\S*)$/.exec(before);
  if (command !== null) return { sign: '/', start: 0, query: command[1] ?? '' };
  const match = /(?:^|\s)@(\S*)$/.exec(before);
  if (match === null) return null;
  const query = match[1] ?? '';
  return { sign: '@', start: caret - query.length - 1, query };
}

/** The groups of the `@` list (UXRD MN-01) and of the `/` list, each in its order. */
type Group =
  'agents' | 'conversations' | 'documents' | 'tasks' | 'commands' | 'skills';

const MENTION_GROUPS: readonly Group[] = [
  'agents',
  'conversations',
  'documents',
  'tasks',
];

const SLASH_GROUPS: readonly Group[] = ['commands', 'skills'];

/**
 * A row of the list — an agent or skill of «+», a conversation, document or task to mention, or a command. Choosing it removes
 * the typed sign, puts `inserted` in its place and runs `run`.
 */
type Row = Omit<ComposerCommand, 'run'> & {
  /** A plugin's agent names its plugin, as in «+». */
  source?: string | null;
  inserted?: string;
  run?: () => void;
  group: Group;
  /** A skill agents do not take by themselves says so, as in «+» (CM-01). */
  mark?: string | null;
  /** The option's accessible name when its text is not it: «{name}, {kind}» of a mention (mention.md). */
  label?: string;
};

/** A mention's row: choosing it puts its pill. */
type MentionRow = Row & {
  group: 'conversations' | 'documents' | 'tasks';
  pill: Pill;
};

/** Where the read of the mentions stands for the text as it is now typed. */
type MentionStatus = 'searching' | 'ready' | 'error';

function matching(rows: Row[], query: string): Row[] {
  const wanted = query.toLocaleLowerCase();
  return rows.filter((row) => row.name.toLocaleLowerCase().includes(wanted));
}

type FieldProps = Pick<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  | 'role'
  | 'aria-expanded'
  | 'aria-controls'
  | 'aria-activedescendant'
  | 'aria-autocomplete'
  | 'onChange'
  | 'onSelect'
  | 'onBlur'
>;

export type AgentMention = {
  /** The field's combobox attributes and the handlers that follow its caret. */
  fieldProps: FieldProps;
  /** Handles the list's keys while it is open; `true` when the key was the list's. */
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  /** The list above the field; `null` while closed. */
  list: ReactNode;
};

/**
 * improvements IM-12, KD-7: `@` in the field of a conversation with «+» opens the rows of "Agents" above it, then the
 * conversations, documents and tasks to mention, read after a pause in typing (composer-context KD-2, MN-01); `/` as
 * the field's first character opens "Commands" (chat-scheduling SL-01, KD-6). The field stays assistant-ui's input and
 * takes the combobox role while the list is open; focus never leaves it. A choice removes the sign with what was typed
 * after it: an agent puts the same chip as «+», replacing the previous one; a conversation, document or task puts its
 * pill after the field's pills (MC-4); "Schedule" starts the phrase "Schedule: " and keeps the chip; "Compact context",
 * offered while the view says `compactable`, compacts the history at once (context-compaction KD-10); the other commands
 * do what their «+» item does; a skill of "Skills", the group after "Commands", puts the same chip as «+». Nothing is
 * sent.
 */
export function useAgentMention(target: SeedTarget): AgentMention {
  const t = useTranslations('chat.composer');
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
  const tMention = useTranslations('chat.mention');
  const text = useAuiState((state) => state.composer.text);
  const listId = useId();
  const field = useRef<HTMLTextAreaElement | null>(null);
  // The caret the person put; `null` while the field is not theirs to type in (blurred, or text set by code).
  const [caret, setCaret] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  // Esc closes the list of this `@` only: a new `@` opens it again.
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const restoreCaret = useRef<number | null>(null);

  useLayoutEffect(() => {
    const at = restoreCaret.current;
    const element = field.current;
    if (at === null || element === null || element.value !== text) return;
    restoreCaret.current = null;
    element.setSelectionRange(at, at);
  }, [text]);

  const mention =
    caret === null ? null : mentionAt(text, Math.min(caret, text.length));
  const open = mention !== null && mention.start !== dismissedAt;
  const options = useMentionOptions(
    target,
    open && mention.sign === '@' ? mention.query : null,
  );
  const mentionRows = useMentionRows(options.data);
  const shown: Row[] = !open
    ? []
    : mention.sign === '/'
      ? matching(
          [
            {
              key: 'schedule',
              icon: ClockIcon,
              name: t('commands.schedule'),
              hint: t('commands.scheduleHint'),
              group: 'commands',
              // Only a phrase, through `setText`: a text seed would drop the agent chip (KD-6).
              inserted: t('commands.scheduleText'),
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
            ...agentCommands.map((command) => ({
              ...command,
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
          ],
          mention.query,
        )
      : [
          ...matching(
            agents.map((agent) => ({
              key: agent.chip.id,
              icon: agent.icon,
              name: agent.chip.name,
              hint: agent.hint,
              source: agent.source,
              group: 'agents',
              run: () => composerSeed.put(target, { record: agent.chip }),
            })),
            mention.query,
          ),
          // The server has matched these to the text already.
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
  const activeIndex = Math.min(active, Math.max(shown.length - 1, 0));
  const optionId = (index: number): string => `${listId}-${index}`;
  const activeId = open && shown.length > 0 ? optionId(activeIndex) : null;

  // ↑ ↓ past the visible rows keep the active row in view.
  useLayoutEffect(() => {
    if (activeId === null) return;
    document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);

  const follow = (event: SyntheticEvent<HTMLTextAreaElement>): void => {
    field.current = event.currentTarget;
    setCaret(event.currentTarget.selectionStart);
  };

  const choose = (row: Row): void => {
    if (mention === null || caret === null) return;
    const inserted = row.inserted ?? '';
    restoreCaret.current = mention.start + inserted.length;
    setCaret(restoreCaret.current);
    aui.composer.setText(
      text.slice(0, mention.start) + inserted + text.slice(caret),
    );
    row.run?.();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || event.nativeEvent.isComposing) return false;
    const chosen = shown[activeIndex];
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        if (shown.length === 0) return false;
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setActive((activeIndex + step + shown.length) % shown.length);
        break;
      }
      case 'Enter':
      case 'Tab':
        if (chosen === undefined || event.shiftKey) return false;
        choose(chosen);
        break;
      case 'Escape':
        setDismissedAt(mention.start);
        break;
      default:
        return false;
    }
    event.preventDefault();
    return true;
  };

  const optionOf = (row: Row, index: number): ReactNode => (
    <Option
      key={row.key}
      row={row}
      id={optionId(index)}
      selected={index === activeIndex}
      onChoose={() => choose(row)}
    />
  );

  return {
    fieldProps: {
      ...(open && {
        role: 'combobox',
        'aria-expanded': true,
        'aria-controls': listId,
        'aria-autocomplete': 'list',
        'aria-activedescendant': activeId ?? undefined,
      }),
      onChange: (event: ChangeEvent<HTMLTextAreaElement>) => {
        follow(event);
        setActive(0);
        const { value, selectionStart } = event.currentTarget;
        if (mentionAt(value, selectionStart) === null) setDismissedAt(null);
      },
      onSelect: follow,
      onBlur: () => setCaret(null),
    },
    onKeyDown,
    list: open && (
      <div
        id={listId}
        role="listbox"
        aria-label={t(mention.sign === '/' ? 'commands.label' : 'agents')}
        className="bg-popover text-popover-foreground ring-foreground/10 absolute bottom-full left-0 z-20 mb-2 max-h-80 w-max max-w-full min-w-80 overflow-y-auto rounded-lg p-1 shadow-lg ring-1 max-[480px]:w-full max-[480px]:min-w-0"
      >
        {mention.sign === '/' ? (
          <MentionGroups
            groups={SLASH_GROUPS}
            rows={shown}
            line={shown.length === 0 ? t('commands.none') : null}
            optionOf={optionOf}
          />
        ) : (
          <MentionGroups
            groups={MENTION_GROUPS}
            rows={shown}
            line={
              options.status === 'searching'
                ? tMention('searching')
                : options.status === 'error'
                  ? tMention('loadFailed')
                  : shown.length === 0
                    ? tMention('nothingFound')
                    : null
            }
            optionOf={optionOf}
          />
        )}
      </div>
    ),
  };
}

/**
 * The conversations, documents and tasks for the text after `@` (`typed`; `null` — the `@` list is closed): read once
 * the text has stayed unchanged for `EMPLOYEE_SEARCH_DELAY_MS`, an answer to an older text dropped (KD-2); an error
 * reads again on the next change of the text.
 */
function useMentionOptions(
  target: SeedTarget,
  typed: string | null,
): { data: MentionOptionsResponse | null; status: MentionStatus } {
  const query = typed?.slice(0, MENTION_QUERY_MAX) ?? null;
  const searched = useDebouncedValue(query, EMPLOYEE_SEARCH_DELAY_MS);
  const threadId = target === NEW_THREAD_TARGET ? undefined : target;
  const closed = query === null || searched === null;
  const resource = useResource<MentionOptionsResponse | null>(
    () =>
      closed
        ? Promise.resolve(null)
        : threadsApiClient.mentionOptions({ q: searched, threadId }),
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

/**
 * UXRD MN-01: the rows of the list in `groups`, a group without rows not shown; `line` — searching, the error or
 * nothing found — stands under the first group.
 */
function MentionGroups({
  groups,
  rows,
  line,
  optionOf,
}: {
  groups: readonly Group[];
  rows: readonly Row[];
  line: string | null;
  optionOf: (row: Row, index: number) => ReactNode;
}) {
  const t = useTranslations('chat');
  const groupId = useId();
  const [first, ...rest] = groups.map((group) => ({
    group,
    rows: rows.flatMap((row, index) =>
      row.group === group ? [{ row, index }] : [],
    ),
  }));
  const groupOf = ({
    group,
    rows: grouped,
  }: {
    group: Group;
    rows: { row: Row; index: number }[];
  }): ReactNode =>
    grouped.length > 0 && (
      <div key={group} role="group" aria-labelledby={`${groupId}-${group}`}>
        <div
          id={`${groupId}-${group}`}
          role="presentation"
          className="text-muted-foreground px-1.5 pt-1.5 pb-1 text-xs leading-4"
        >
          {t(GROUP_TITLE[group])}
        </div>
        {grouped.map(({ row, index }) => optionOf(row, index))}
      </div>
    );
  return (
    <>
      {first !== undefined && groupOf(first)}
      {line !== null && <ListLine>{line}</ListLine>}
      {rest.map(groupOf)}
    </>
  );
}

/** A line of the list that is not a row: searching, the error, nothing found. */
function ListLine({ children }: { children: ReactNode }) {
  return (
    <p className="text-muted-foreground px-1.5 py-1 text-sm">{children}</p>
  );
}

function Option({
  row,
  id,
  selected,
  onChoose,
}: {
  row: Row;
  id: string;
  selected: boolean;
  onChoose: () => void;
}) {
  const Icon = row.icon;
  const hintId = `${id}-hint`;
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      aria-label={row.label}
      aria-describedby={row.label === undefined ? undefined : hintId}
      // The field keeps focus: a press must not blur it before the choice.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onChoose}
      className={cn(
        'flex cursor-default items-start gap-1.5 rounded-md px-1.5 py-1.5 text-sm select-none',
        selected && 'bg-accent text-accent-foreground',
      )}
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
          className="text-muted-foreground truncate text-xs leading-4 max-[480px]:whitespace-normal"
        >
          {row.hint}
        </span>
      </span>
      {row.mark != null && <StateBadge variant="source">{row.mark}</StateBadge>}
    </div>
  );
}
