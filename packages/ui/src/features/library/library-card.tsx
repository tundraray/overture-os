'use client';

import { CircleMinus, type LucideIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import {
  adminRecordPath,
  canUseInChat,
  cliExecutorOfRecord,
  formatModel,
  recordPath,
} from '@overture-os/client';
import {
  LanguageSchema,
  type CliExecutor,
  type PluginComposition,
  type RecordKind,
  type RecordSummary,
} from '@overture-os/contracts';

import { useAppPlatform } from '../../app-platform';
import { builtinName } from '../../builtin-name';
import { useCliUnavailable } from '../../cli-readiness';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from '../../dropdown-menu';
import { useAdminRight } from '../../lib/shell/use-admin-right';
import { type LibraryTranslator } from '../../translators';

import { useCopyRecord } from './copy-record';
import { DeleteRecordDialog } from './delete-record-dialog';
import { AddToPluginDialog, useLedPlugins } from './plugin-dialogs';
import { PluginSwitch } from './plugin-page';
import { MenuTrigger, RecordCard } from './record-card';
import { hasHolders } from './record-rules';
import { useInChat, useRecordInChat } from './use-in-chat';

/** Systems a note names before "and {N} more". */
const NAMED_SYSTEMS = 3;

/** The unavailable systems, the first `NAMED_SYSTEMS` by name and "and {N} more" for the rest. */
function systemsText(
  t: LibraryTranslator,
  servers: readonly string[],
  kind: RecordKind,
): string {
  const names = servers.slice(0, NAMED_SYSTEMS).join(', ');
  const rest = Math.max(servers.length - NAMED_SYSTEMS, 0);
  return t('row.systems', { count: servers.length, names, rest, kind });
}

/** "1 agent · 2 skills · Sentry, Jira": the released records by kind, then the plugin's systems. */
function compositionText(
  t: LibraryTranslator,
  composition: PluginComposition,
): string {
  // A record the lead added after the release is not the recipients' yet.
  const released = composition.records.filter(
    (record) => record.draft !== 'new',
  );

  const count = (kind: RecordKind): number =>
    released.filter((record) => record.kind === kind).length;

  const parts = [
    ...(count('agent') > 0
      ? [t('plugin.agents', { count: count('agent') })]
      : []),
    ...(count('deep_agent') > 0
      ? [t('plugin.deepAgents', { count: count('deep_agent') })]
      : []),
    ...(count('skill') > 0
      ? [t('plugin.skills', { count: count('skill') })]
      : []),
  ];

  const servers = composition.servers.map((server) => server.name);
  if (servers.length > 0) {
    parts.push(
      t('plugin.servers', {
        names: servers.slice(0, NAMED_SYSTEMS).join(', '),
        rest: Math.max(servers.length - NAMED_SYSTEMS, 0),
      }),
    );
  }

  return parts.join(' · ');
}

type CardNote = { icon: LucideIcon; text: string };

/** The card's notes: what will happen when the viewer runs the record. */
function cardNotes(t: LibraryTranslator, record: RecordSummary): CardNote[] {
  const notes: CardNote[] = [];

  // The record's and its subagents' systems together: the viewer's run works without each of them.
  const servers = [
    ...new Set(record.missingRights.flatMap((right) => right.servers)),
  ];

  if (servers.length > 0) {
    notes.push({
      icon: CircleMinus,
      text: systemsText(t, servers, record.kind),
    });
  }

  const model = record.missingRights.find(
    (right) => right.subagent === null && right.model !== null,
  )?.model;

  if (model != null) {
    notes.push({
      icon: CircleMinus,
      text: t('row.modelUnavailable', {
        model: formatModel(model),
        kind: record.kind,
      }),
    });
  }

  return notes;
}

type LibraryCardProps = {
  record: RecordSummary;
  /** `false` in "Mine" and in a plugin's group: the source is plain from the group. */
  showSource: boolean;
};

/** One record of the library: a plugin's card, or the card of an agent, a deep agent or a skill. */
export function LibraryCard({ record, showSource }: LibraryCardProps) {
  if (record.kind === 'plugin') return <PluginCard record={record} />;

  return <DefinitionCard record={record} showSource={showSource} />;
}

function CardNotes({ notes }: { notes: CardNote[] }) {
  if (notes.length === 0) return null;

  return (
    <ul className="flex flex-col gap-0.5">
      {notes.map(({ icon: Icon, text }) => (
        <li
          key={text}
          className="text-muted-foreground flex items-start gap-1.5 text-caption"
        >
          <Icon aria-hidden className="mt-px size-3.5 shrink-0" />
          <span className="min-w-0 break-words">{text}</span>
        </li>
      ))}
    </ul>
  );
}

/** Why the CLI of an agent or a plugin cannot start here. */
function CliNote({ record }: { record: RecordSummary }) {
  const executor = cliExecutorOfRecord(record);
  return executor === null ? null : <CliReason executor={executor} />;
}

function CliReason({ executor }: { executor: CliExecutor }) {
  const unavailable = useCliUnavailable()(executor);
  return unavailable === null ? null : (
    <CardNotes notes={[{ icon: CircleMinus, text: unavailable.reason }]} />
  );
}

/**
 * The card of an agent, a deep agent or a skill: the notes, a failed copy's reason and the menu. "Use in chat" is
 * absent where the record cannot start for the viewer; "Delete" exists only on the viewer's own record.
 */
function DefinitionCard({ record, showSource }: LibraryCardProps) {
  const { navigate } = useAppPlatform();
  const inChat = useInChat();
  const copy = useCopyRecord();
  const [deleting, setDeleting] = useState(false);
  const [adding, setAdding] = useState(false);
  const errorId = useId();
  const t = useTranslations('library');
  const locale = LanguageSchema.parse(useLocale());
  const name = builtinName(record, locale);

  // One's own record goes into a plugin the viewer leads; a plugin's record is copied to oneself first.
  const addable =
    useLedPlugins().length > 0 && record.mine && record.plugin === null;

  return (
    <RecordCard
      record={record}
      href={recordPath(record.id)}
      showSource={showSource}
      menu={
        <RecordMenu
          record={record}
          name={name}
          pending={copy.pending}
          describedBy={copy.error === null ? undefined : errorId}
          addable={addable}
          onRefine={() =>
            inChat({ text: t('editor.header.refineTemplate', { name }) })
          }
          onOpen={() => navigate(recordPath(record.id))}
          onOpenInPanel={() => navigate(adminRecordPath('library', record.id))}
          onAddToPlugin={() => setAdding(true)}
          onCopy={() => copy.copy(record)}
          onDelete={() => setDeleting(true)}
        />
      }
    >
      <CardNotes notes={cardNotes(t, record)} />
      <CliNote record={record} />
      {copy.error !== null && (
        <p
          id={errorId}
          role="alert"
          className="text-destructive text-caption break-words"
        >
          {copy.error}
        </p>
      )}
      {copy.dialog}
      {addable && (
        <AddToPluginDialog
          record={record}
          open={adding}
          onOpenChange={setAdding}
        />
      )}
      {record.mine && record.canDelete && (
        <DeleteRecordDialog
          record={record}
          open={deleting}
          onOpenChange={setDeleting}
        />
      )}
    </RecordCard>
  );
}

/**
 * The card of a plugin: what it holds, the notes, the menu — "Open", and to whom may delete it "Delete plugin" — and
 * the switch at the bottom of the card.
 */
function PluginCard({ record }: { record: RecordSummary }) {
  const { navigate } = useAppPlatform();
  const [deleting, setDeleting] = useState(false);
  const t = useTranslations('library');
  const name = builtinName(record, LanguageSchema.parse(useLocale()));

  const composition =
    record.composition === null ? '' : compositionText(t, record.composition);

  return (
    <RecordCard
      record={record}
      href={recordPath(record.id)}
      showSource
      menu={
        <DropdownMenu>
          <MenuTrigger name={name} />
          <DropdownMenuContent align="end" className="w-auto min-w-45">
            <DropdownMenuItem onClick={() => navigate(recordPath(record.id))}>
              {t('open')}
            </DropdownMenuItem>
            {record.canDelete && (
              <DropdownMenuItem
                variant="destructive"
                onClick={() => setDeleting(true)}
              >
                {t('row.deletePlugin')}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      {composition !== '' && (
        <p className="text-muted-foreground text-caption break-words">
          {composition}
        </p>
      )}
      <CardNotes notes={cardNotes(t, record)} />
      <CliNote record={record} />
      <div className="mt-auto pt-1">
        <PluginSwitch plugin={record} />
      </div>
      {record.canDelete && (
        <DeleteRecordDialog
          record={record}
          open={deleting}
          onOpenChange={setDeleting}
        />
      )}
    </RecordCard>
  );
}

type RecordMenuProps = {
  record: RecordSummary;
  /** The record's name as the page shows it. */
  name: string;
  pending: boolean;
  describedBy: string | undefined;
  /** "Add to plugin": the viewer leads a plugin and the record is their own. */
  addable: boolean;
  /** "Refine in chat" of one's own deep agent. */
  onRefine: () => void;
  onOpen: () => void;
  onAddToPlugin: () => void;
  onCopy: () => void;
  onDelete: () => void;
  onOpenInPanel: () => void;
};

function UseInChatItem({
  record,
  name,
}: Pick<RecordMenuProps, 'record' | 'name'>) {
  const t = useTranslations('library');
  const { use, unavailable } = useRecordInChat(record, name);
  return (
    <DropdownMenuItem
      onClick={use}
      disabled={unavailable !== null}
      title={unavailable?.reason}
    >
      {t('row.useInChat')}
    </DropdownMenuItem>
  );
}

function RecordMenu({
  record,
  name,
  pending,
  describedBy,
  addable,
  ...on
}: RecordMenuProps) {
  const t = useTranslations('library');
  // The agent's own item is in its editor.
  const refinable = record.mine && record.kind === 'deep_agent';
  const shared = hasHolders(record.audience);
  // A company record changes only in the panel: an administrator gets the way there.
  const inPanel = useAdminRight() === 'admin' && record.author === null;
  return (
    <DropdownMenu>
      <MenuTrigger name={name} pending={pending} describedBy={describedBy} />
      <DropdownMenuContent align="end" className="w-auto min-w-45">
        {canUseInChat(record) && <UseInChatItem record={record} name={name} />}
        {refinable && (
          // The chat does not change a record others see.
          <DropdownMenuItem
            onClick={on.onRefine}
            disabled={shared}
            title={shared ? t('editor.header.refineShared') : undefined}
          >
            {t('editor.header.refine')}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={on.onOpen}>{t('open')}</DropdownMenuItem>
        {addable && (
          <DropdownMenuItem onClick={on.onAddToPlugin}>
            {t('row.addToPlugin')}
          </DropdownMenuItem>
        )}
        {cliExecutorOfRecord(record) === null && (
          <DropdownMenuItem onClick={on.onCopy}>
            {t('row.copy')}
          </DropdownMenuItem>
        )}
        {record.mine && record.canDelete && (
          <DropdownMenuItem variant="destructive" onClick={on.onDelete}>
            {t('row.delete')}
          </DropdownMenuItem>
        )}
        {inPanel && (
          <DropdownMenuItem onClick={on.onOpenInPanel}>
            {t('row.openInPanel')}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
