'use client';
import {
  useState,
  useMemo,
  useId,
  useLayoutEffect,
  type ComponentProps,
} from 'react';
import {
  ComposerPrimitive,
  useAui,
  useAuiState,
  type TriggerCategory,
  type TriggerAdapter,
  type TriggerItem,
  type TriggerMatcher,
} from '@assistant-ui/react';
import { isNewChatTarget, type SeedTarget } from '@overture-os/client';
import {
  type AgentMention,
  type ComposerOption,
  type ComposerGroup,
  useComposerTriggers,
  serverMatched,
  ComposerOptionGroups,
  ComposerOptionLabel,
  COMPOSER_LIST_CLASS,
  COMPOSER_OPTION_CLASS,
} from '../../../composer-triggers';
import { useFeed, useFeedSelector } from '../feed/feed-context';
import { useShellServices } from '../../../lib/shell/shell-services';
import { useAgentCommands, useChatRecords } from './composer-actions';
import { useReadErrors } from '../../../read-errors';

export function useAgentMention(target: SeedTarget): AgentMention {
  const aui = useAui();
  const text = useAuiState((s) => s.composer.text);
  const { apiClient, composerSeed, announcer } = useShellServices();
  const feed = useFeed();
  const compactable = useFeedSelector(
    (s) => s.view?.kind === 'thread' && s.view.chat.compactable,
    false,
  );
  const { agents, skills } = useChatRecords(target);
  const triggers = useComposerTriggers({
    enabled: true,
    text,
    threadId: isNewChatTarget(target) ? undefined : target,
    agents,
    skills: skills ?? [],
    agentCommands: useAgentCommands(target),
    mentionOptions: apiClient.mentionOptions,
    errors: useReadErrors(),
    compact:
      feed && compactable
        ? () => {
            void feed.compact().catch(() => undefined);
          }
        : undefined,
    prepend: (prefix) =>
      aui.composer.setText(prefix + aui.composer.getState().text),
    chooseRecord: (record) => composerSeed.put(target, { record }),
    addPill: (pill) => {
      composerSeed.addPills(target, [pill]);
      announcer
        .getState()
        .announce('announce.mentionAdded', { name: pill.title });
    },
  });
  return {
    fieldProps: triggers.fieldProps,
    onKeyDown: (event) => {
      if (triggers.active && event.key === 'Escape') triggers.dismiss();
    },
    lists: (
      <>
        <TriggerList {...triggers.slash} />
        <TriggerList {...triggers.atSign} />
      </>
    ),
  };
}
const NO_CATEGORIES: readonly TriggerCategory[] = [];
const NO_ITEMS: readonly TriggerItem[] = [];

/** A row's id in its list: the group keeps an agent apart from a skill or command of the same key. */
const itemId = (row: ComposerOption): string => `${row.group}:${row.key}`;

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
          serverMatched(item.type) ||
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
function useStableItems(
  rows: readonly ComposerOption[],
): readonly TriggerItem[] {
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
  groups: readonly ComposerGroup[];
  rows: readonly ComposerOption[];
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
      className={COMPOSER_LIST_CLASS}
    >
      <ComposerPrimitive.TriggerPopover.Action
        removeOnExecute
        onExecute={(item) => byId.get(item.id)?.run()}
      />
      {/* The library wraps the rows in a group of its own; the groups of the list are ours. */}
      <ComposerPrimitive.TriggerPopoverItems role="presentation" aria-label="">
        {(shown) => (
          <ComposerOptionGroups
            groups={groups}
            option={(row, item, index) => (
              <Option row={row} item={item} index={index} />
            )}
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

function Option({
  row,
  item,
  index,
}: {
  row: ComposerOption;
  item: TriggerItem;
  index: number;
}) {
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
      className={COMPOSER_OPTION_CLASS}
    >
      <ComposerOptionLabel row={row} hintId={hintId} />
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
