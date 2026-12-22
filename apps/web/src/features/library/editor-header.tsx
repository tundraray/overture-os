'use client';

import { useId, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { LoaderCircle, MoreHorizontalIcon } from 'lucide-react';
import type { RecordAudience, RecordDetail } from '@overture-os/contracts';
import { ShellLink } from '@/components/shell-link';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { builtinName } from '@/i18n/builtin-name';
import { canUseInChat, hasHolders } from '@/features/library/record-rules';
import { adminMemoryPath } from '@/lib/shell-route';
import type { EditorMode } from './agent-fields';
import { DeleteRecordDialog } from './delete-record-dialog';
import { AddToPluginDialog, useLedPlugins } from './plugins/plugin-dialogs';
import { AudienceButton } from './share-dialog';
import { useInChat } from './use-in-chat';

export type EditorHeaderActionsProps = {
  mode: EditorMode;
  /** The record as saved. */
  record: RecordDetail;
  /** The editor's form holds unsaved changes: "Use in chat" and "Refine in chat" wait for a save. */
  changed: boolean;
  copyPending: boolean;
  /** Describes the menu trigger while the last copy's error shows. */
  copyErrorId: string | undefined;
  onCopy: () => void;
  /** The owner saved who sees the record: only that is handed over, the rest of the answer may be newer than the edit. */
  onShared: (audience: RecordAudience) => void;
};

/**
 * The right end of the header of the agent editor and of the deep agent's card (record-editor.md, parts 1–2; UXRD
 * ED-01, AL-02; deep-agents UXRD DA-13): the menu «⋯», each changing item only by its flag (Invariant 3). On the deep
 * agent's card "Use in chat" stands before it. In mode `system` the deep agent has "Memory", and a system record the
 * administrator created has a menu with "Delete" only (record-editor.md, the system variant). One's own record (`canShare`) has "Who can see it: …" first
 * (deep-agents DA-13). A plugin's record (the in-a-plugin variant) is not used in chat from
 * here — its next step is the plugin — and a plugin's deep agent is not refined in chat (AC-10.6).
 */
export function EditorHeaderActions({
  mode,
  record,
  changed,
  copyPending,
  copyErrorId,
  onCopy,
  onShared,
}: EditorHeaderActionsProps) {
  const t = useTranslations('library');
  const [deleting, setDeleting] = useState(false);
  const [adding, setAdding] = useState(false);
  const system = mode === 'system';
  const inChat = useInChat();
  // KD-10: one's own record goes into a plugin the viewer leads (MC-13).
  const addable =
    useLedPlugins().length > 0 &&
    !system &&
    record.mine &&
    record.plugin === null;

  return (
    // One line at any width: "Who can see it" narrows, so «⋯» stays beside the actions.
    <div className="flex min-w-0 items-center gap-2">
      {/* The user's editor has its entry under the "Self-learning" flag instead. */}
      {system && <MemoryButton record={record} />}
      {system && record.canDelete && (
        <SystemMenu record={record} onDelete={() => setDeleting(true)} />
      )}
      {!system && record.canShare && (
        <AudienceButton
          record={record}
          onSaved={({ audience }) => onShared(audience)}
        />
      )}
      {!system &&
        record.kind === 'deep_agent' &&
        record.plugin === null &&
        canUseInChat(record) && (
          <Button
            type="button"
            size="sm"
            onClick={() =>
              inChat({
                record: { id: record.id, kind: record.kind, name: record.name },
              })
            }
          >
            {t('row.useInChat')}
          </Button>
        )}
      {!system && (
        <EditorMenu
          record={record}
          changed={changed}
          copyPending={copyPending}
          copyErrorId={copyErrorId}
          addable={addable}
          onAddToPlugin={() => setAdding(true)}
          onCopy={onCopy}
          onDelete={() => setDeleting(true)}
        />
      )}
      {addable && (
        <AddToPluginDialog
          record={record}
          open={adding}
          onOpenChange={setAdding}
        />
      )}
      {record.canDelete && (
        <DeleteRecordDialog
          record={record}
          mode={mode}
          open={deleting}
          onOpenChange={setDeleting}
          leaveToList
        />
      )}
    </div>
  );
}

/**
 * UXRD MC-7: the panel's entry to the memory screen of a deep agent (AL-02, AL-03), whatever its "Self-learning"
 * flag; an agent has none. A link styled as a button, so `ShellLink` asks MC-11 over unsaved changes.
 */
function MemoryButton({
  record,
}: {
  record: Pick<RecordDetail, 'id' | 'kind'>;
}) {
  const t = useTranslations('library');
  if (record.kind !== 'deep_agent') return null;
  return (
    <ShellLink
      href={adminMemoryPath(record.id)}
      className={buttonVariants({
        variant: 'outline',
        size: 'sm',
      })}
    >
      {t('memory.entry')}
    </ShellLink>
  );
}

function MenuTrigger({
  record,
  describedBy,
  pending,
}: {
  record: RecordDetail;
  describedBy?: string;
  pending?: boolean;
}) {
  const t = useTranslations('library');
  const locale = useLocale();
  return (
    <DropdownMenuTrigger
      render={
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('row.actions', { name: builtinName(record, locale) })}
          aria-describedby={describedBy}
          disabled={pending}
          className="shrink-0"
        />
      }
    >
      {pending ? (
        <LoaderCircle aria-hidden className="animate-spin" />
      ) : (
        <MoreHorizontalIcon aria-hidden />
      )}
    </DropdownMenuTrigger>
  );
}
/** The panel's menu of a system record the administrator created: "Delete"; a built-in record has none. */
function SystemMenu({
  record,
  onDelete,
}: {
  record: RecordDetail;
  onDelete: () => void;
}) {
  const t = useTranslations('library');
  return (
    <DropdownMenu>
      <MenuTrigger record={record} />
      <DropdownMenuContent align="end" className="w-auto min-w-45">
        <DropdownMenuItem variant="destructive" onClick={onDelete}>
          {t('row.delete')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type EditorMenuProps = {
  record: RecordDetail;
  changed: boolean;
  copyPending: boolean;
  copyErrorId: string | undefined;
  addable: boolean;
  onAddToPlugin: () => void;
  onCopy: () => void;
  onDelete: () => void;
};

function EditorMenu({
  record,
  changed,
  copyPending,
  copyErrorId,
  addable,
  onAddToPlugin,
  onCopy,
  onDelete,
}: EditorMenuProps) {
  const t = useTranslations('library');
  const locale = useLocale();
  const inChat = useInChat();
  const reasonId = useId();
  const sharedReasonId = useId();
  const deepAgent = record.kind === 'deep_agent';
  const inPlugin = record.plugin !== null;
  const waitReason = changed ? t('editor.header.saveFirst') : null;
  const waiting = {
    disabled: changed,
    title: waitReason ?? undefined,
    'aria-describedby': changed ? reasonId : undefined,
  };
  // deep-agents KD-9: the chat does not change a record others see (MC-26).
  const sharedReason =
    record.mine && hasHolders(record.audience)
      ? t('editor.header.refineShared')
      : null;
  const refining =
    sharedReason === null
      ? waiting
      : {
          disabled: true,
          title: sharedReason,
          'aria-describedby': sharedReasonId,
        };
  return (
    <DropdownMenu>
      <MenuTrigger
        record={record}
        describedBy={copyErrorId}
        pending={copyPending}
      />
      <DropdownMenuContent align="end" className="w-auto min-w-45">
        {waitReason !== null && (
          <span id={reasonId} className="sr-only">
            {waitReason}
          </span>
        )}
        {sharedReason !== null && (
          <span id={sharedReasonId} className="sr-only">
            {sharedReason}
          </span>
        )}
        {!deepAgent && !inPlugin && canUseInChat(record) && (
          <DropdownMenuItem
            {...waiting}
            onClick={() =>
              inChat({
                record: { id: record.id, kind: record.kind, name: record.name },
              })
            }
          >
            {t('row.useInChat')}
          </DropdownMenuItem>
        )}
        {!(deepAgent && inPlugin) && (
          <DropdownMenuItem
            {...refining}
            onClick={() =>
              inChat({
                text: t('editor.header.refineTemplate', {
                  name: builtinName(record, locale),
                }),
              })
            }
          >
            {t('editor.header.refine')}
          </DropdownMenuItem>
        )}
        {addable && (
          <DropdownMenuItem onClick={onAddToPlugin}>
            {t('row.addToPlugin')}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={onCopy}>{t('row.copy')}</DropdownMenuItem>
        {record.canDelete && (
          <DropdownMenuItem variant="destructive" onClick={onDelete}>
            {t('row.delete')}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
