'use client';

import { HistoryIcon } from 'lucide-react';
import { useFormatter, useMessages, useTranslations } from 'next-intl';

import {
  scriptNameOf,
  type ActionCall,
  type AdminAction,
} from '@overture-os/contracts';
import {
  cn,
  DataTable,
  formatListTime,
  PageHeader,
  refusalText,
  resourceTableMore,
  resourceTableState,
  toolCallLabels,
  useAdminTitles,
  type DataTableColumn,
  type DataTableRow,
  type Page,
} from '@overture-os/ui';

import { usePagedResource } from '@/hooks/use-resource';
import { adminApi } from '../admin-api';

async function loadActionsPage(
  cursor: string | null,
): Promise<Page<AdminAction>> {
  const page = await adminApi.actions.list(cursor);
  return { items: page.actions, nextCursor: page.nextCursor };
}

/**
 * From 768 px a cell's lines wrap at the width its column gives them, so all seven columns fit the panel at 1280 px;
 * below it they keep to one line and the table scrolls inside its block.
 */
const LINE = 'max-md:truncate md:wrap-anywhere md:whitespace-normal';

/** A cell of a main line and a muted one under it; an empty line is left out. */
function TwoLines({
  main,
  under = null,
  mono,
  width,
}: {
  main: string;
  under?: string | null;
  /** The line of a technical name, in Mono. */
  mono?: 'main' | 'under';
  /** The column's width from 768 px; the shrinking column takes the rest. */
  width?: string;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col py-1.5', width)}>
      {main !== '' && (
        <span className={cn(LINE, mono === 'main' && 'font-mono')} title={main}>
          {main}
        </span>
      )}
      {under !== null && under !== '' && (
        <span
          className={cn(
            LINE,
            'text-muted-foreground',
            mono === 'under' ? 'font-mono text-mono' : 'text-caption',
          )}
          title={under}
        >
          {under}
        </span>
      )}
    </div>
  );
}

/** The name a call's tool reads by: a saved script's, the catalogue's title of a built-in tool, else its own. */
function useToolName(): (call: ActionCall) => string {
  const { tools } = useMessages();
  return ({ tool, server }) =>
    scriptNameOf(tool, server) ?? toolCallLabels(tools, { tool, server }).title;
}

function ToolCell({ call }: { call: ActionCall }) {
  const toolName = useToolName();
  return (
    <TwoLines
      main={toolName(call)}
      under={call.server}
      mono={call.server === null ? undefined : 'main'}
      width="md:w-26"
    />
  );
}

/** What the call was about, and under it the arguments whose content stays hidden: a secret one by its name alone. */
function TargetCell({ call }: { call: ActionCall }) {
  const t = useTranslations('admin.actions');
  return (
    <TwoLines
      main={call.target
        .map(({ name, value }) => `${name}: ${value}`)
        .join(', ')}
      under={call.otherArgs
        .map(({ name, chars }) =>
          chars === null ? name : t('argSize', { name, count: chars }),
        )
        .join(', ')}
    />
  );
}

function OutcomeCell({ call }: { call: ActionCall }) {
  const t = useTranslations('chat.tool.outcome');
  const tErrors = useTranslations('errors');
  return (
    <TwoLines
      main={t(call.outcome ?? 'running')}
      under={
        call.refusalReason === null
          ? null
          : refusalText(tErrors, call.refusalReason, null)
      }
      width="md:w-26"
    />
  );
}

/**
 * The journal of external actions for an administrator: what users' agents sent to outside systems, last sent first,
 * 50 a page with "Show more". The calls of a script stand under the row of its run.
 */
export function ActionsSection() {
  const titles = useAdminTitles();
  const title = titles.section('actions');
  const t = useTranslations('admin.actions');
  const format = useFormatter();
  const toolName = useToolName();
  const list = usePagedResource(loadActionsPage, 'actions');

  const columns: readonly DataTableColumn[] = [
    { header: t('time'), shrinks: false },
    { header: t('user') },
    { header: t('conversation') },
    { header: t('tool') },
    { header: t('target'), shrinks: true },
    { header: t('ground') },
    { header: t('outcome') },
  ];

  const rowOf = (action: AdminAction): DataTableRow => ({
    key: action.id,
    name: toolName(action),
    cells: [
      <TwoLines
        key="time"
        main={formatListTime(format, action.at)}
        width="md:w-14"
      />,
      <TwoLines
        key="user"
        main={action.user.name}
        under={action.user.email}
        width="md:w-26"
      />,
      <TwoLines
        key="conversation"
        main={`${t(`conversationKind.${action.conversation.kind}`)} · ${action.agent}`}
        under={action.conversation.id}
        mono="under"
        width="md:w-28"
      />,
      <ToolCell key="tool" call={action} />,
      <TargetCell key="target" call={action} />,
      <TwoLines
        key="ground"
        main={t(`grounds.${action.ground.kind}`)}
        width="md:w-22"
      />,
      <OutcomeCell key="outcome" call={action} />,
    ],
    nested: action.calls.map((call, index) => ({
      key: `${action.id}:${index}`,
      cells: [
        '',
        '',
        '',
        <ToolCell key="tool" call={call} />,
        <TargetCell key="target" call={call} />,
        '',
        <OutcomeCell key="outcome" call={call} />,
      ],
    })),
  });

  const state = resourceTableState(
    { ...list, data: list.items },
    t('loadFailed'),
    (items) => ({
      rows: items.map(rowOf),
      empty: { Icon: HistoryIcon, title: t('empty') },
      more: resourceTableMore(list, t('loadFailed')),
    }),
  );

  return (
    <>
      <PageHeader area={titles.panel} title={title} />
      <DataTable caption={title} columns={columns} state={state} />
    </>
  );
}
