import {
  useId,
  useLayoutEffect,
  useState,
  type KeyboardEvent,
  type RefObject,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { useTranslations } from 'use-intl';
import {
  type CurrentUser,
  type RecordSummary,
  type ChipRecord,
  type MessageTool,
} from '@overture-os/contracts';
import {
  isActionChip,
  isRecordChip,
  TEST_RUN_ACTION,
  withChips,
  withPills,
  type Pill,
  type SeedChip,
} from '@overture-os/client';
import {
  useComposerRecords,
  useRecordCommands,
  useComposerTriggers,
  serverMatched,
  ComposerOptionGroups,
  ComposerOptionLabel,
  COMPOSER_OPTION_CLASS,
  COMPOSER_LIST_CLASS,
  type ComposerOption,
  RecordChoices,
  FieldPill,
  mentionKey,
  Chip,
  TEST_RUN_ICON,
  RECORD_KIND_ICON,
} from '@overture-os/ui';

export function useDesktopChoices({
  records,
  user,
  threadId,
  input,
  setInput,
  plan,
  field,
  enabled,
  compact,
  initial,
}: {
  records: readonly RecordSummary[];
  user: CurrentUser;
  threadId?: string;
  input: string;
  setInput: Dispatch<SetStateAction<string>>;
  plan: boolean;
  field: RefObject<HTMLTextAreaElement | null>;
  enabled: boolean;
  compact?: () => void;
  initial?: { chips?: readonly SeedChip[]; pills?: readonly Pill[] };
}) {
  const t = useTranslations('chat');
  const [chips, setChips] = useState<readonly SeedChip[]>(initial?.chips ?? []);
  const [pills, setPills] = useState<readonly Pill[]>(initial?.pills ?? []);
  const { agents, skills } = useComposerRecords(records);
  const chooseRecord = (record: ChipRecord) =>
    setChips((prev) => withChips(prev, [record]));
  const commands = useRecordCommands(
    user,
    (text) => {
      setChips([]);
      setInput(text);
    },
    () => setChips([{ action: TEST_RUN_ACTION }]),
  );
  const testRun = chips.some(isActionChip);
  const chosen = chips.filter(isRecordChip);
  const tools: MessageTool[] = testRun
    ? [{ kind: 'trainer' }]
    : [...chosen, ...(plan ? [{ kind: 'plan' as const }] : [])];
  const triggers = useComposerTriggers({
    enabled,
    text: input,
    threadId,
    agents,
    skills,
    agentCommands: commands,
    chooseRecord,
    compact,
    mentionOptions: window.desktop.mentionOptions,
    addPill: (pill) => setPills((prev) => withPills(prev, [pill])),
    prepend: (prefix) => setInput((prev) => prefix + prev),
  });
  const { active, dismiss, fieldProps } = triggers;
  const listId = useId();
  const options = active
    ? active.list.rows.filter(
        (row) =>
          serverMatched(row.group) ||
          row.name
            .toLocaleLowerCase()
            .includes(active.match.query.toLocaleLowerCase()),
      )
    : [];
  const [selected, setSelected] = useState<{ query: string; key: string }>();
  const index = Math.max(
    0,
    options.findIndex(
      (row) =>
        selected?.query === active?.match.query && selected?.key === row.key,
    ),
  );
  const selectedId =
    active && options.length ? `${listId}-${index}` : undefined;
  useLayoutEffect(() => {
    if (selectedId)
      document
        .getElementById(selectedId)
        ?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedId]);
  const choose = (row: ComposerOption) => {
    if (!active || !field.current) return;
    const { value } = field.current;
    const { offset, endOffset } = active.match;
    setInput(value.slice(0, offset) + value.slice(endOffset));
    dismiss();
    row.run();
    field.current.focus();
  };
  return {
    chips,
    pills,
    testRun,
    tools,
    clear: () => {
      setChips([]);
      setPills([]);
    },
    fieldProps: {
      ...fieldProps,
      'aria-controls': active ? listId : undefined,
      'aria-activedescendant': selectedId,
      onBlur: dismiss,
    },
    placeholder: testRun
      ? t(
          threadId
            ? 'composer.testRun.placeholderThread'
            : 'composer.testRun.placeholderNew',
        )
      : plan
        ? t('composer.plan.placeholder')
        : chosen.length === 1 && chosen[0]
          ? t('chipPlaceholder', { kind: chosen[0].kind, name: chosen[0].name })
          : t('placeholder'),
    onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
      if (event.nativeEvent.isComposing || !enabled) return;
      if (!active) {
        if (event.key === 'Backspace' && !input) {
          if (pills.length) setPills((prev) => prev.slice(0, -1));
          else if (chips.length) setChips((prev) => prev.slice(0, -1));
        }
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        dismiss();
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const n = options.length;
        if (!n) return;
        const next =
          options[(index + (event.key === 'ArrowDown' ? 1 : -1) + n) % n];
        if (next) setSelected({ query: active.match.query, key: next.key });
      }
      if (
        (event.key === 'Enter' || event.key === 'Tab') &&
        !event.shiftKey &&
        options[index]
      ) {
        event.preventDefault();
        choose(options[index]);
      }
    },
    menu: (
      <RecordChoices
        agents={agents}
        skills={skills}
        commands={commands}
        chooseRecord={chooseRecord}
      />
    ),
    list: active && (
      <div
        role="listbox"
        id={listId}
        aria-label={active.list.label}
        className={COMPOSER_LIST_CLASS}
      >
        <ComposerOptionGroups
          groups={active.list.groups}
          line={active.list.lineOf(options.length)}
          entries={options.map((row) => ({
            row,
            item: {
              id: row.group + ':' + row.key,
              type: row.group,
              label: row.name,
            },
          }))}
          option={(row, _item, ix) => (
            <button
              type="button"
              role="option"
              tabIndex={-1}
              id={`${listId}-${ix}`}
              aria-label={row.label}
              aria-describedby={row.label ? `${listId}-hint-${ix}` : undefined}
              aria-selected={ix === index}
              className={COMPOSER_OPTION_CLASS}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(row)}
            >
              <ComposerOptionLabel row={row} hintId={`${listId}-hint-${ix}`} />
            </button>
          )}
        />
      </div>
    ),
    labels: (chips.length > 0 || pills.length > 0) && (
      <div className="order-1 flex flex-wrap items-start gap-1.5 px-3 pt-3">
        {chips.map((chip) => {
          const remove = () => {
            setChips((prev) => prev.filter((c) => c !== chip));
            field.current?.focus();
          };
          if (isActionChip(chip))
            return (
              <Chip
                key={chip.action}
                icon={TEST_RUN_ICON}
                name={t('composer.testRun.name')}
                onRemove={remove}
              />
            );
          return (
            <Chip
              key={chip.id}
              icon={RECORD_KIND_ICON[chip.kind]}
              name={chip.name}
              plugin={records.find((r) => r.id === chip.id)?.plugin?.name}
              onRemove={remove}
            />
          );
        })}
        {pills.map((pill) => (
          <FieldPill
            key={mentionKey(pill.ref)}
            pill={pill}
            onRemove={() => {
              setPills((prev) => prev.filter((p) => p !== pill));
              field.current?.focus();
            }}
          />
        ))}
      </div>
    ),
  };
}
