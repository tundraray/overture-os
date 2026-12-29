'use client';

import { Button } from '../../button';
import { Checkbox } from '../../checkbox';
import { useShellServices } from '../../lib/shell/shell-services';
import { useState } from 'react';
import { useTranslations } from 'use-intl';
import { evaluate } from '@openuidev/lang-core';
import {
  useDataSources,
  useIsStreaming,
  useTriggerAction,
  type DataSources,
  type ParseResult,
} from '@openuidev/react-lang';
import {
  AppStoreDataSchema,
  type AppComponentProps,
  type AppStoreData,
  type AppStoreRecord,
} from '@overture-os/contracts';
import { ConfirmDialog } from '../../confirm-dialog';
import { FormError } from '../../form-feedback';
import { useAppScreen } from './app-screen-context';
import { isActionPlan, useNotSavedText } from './app-controls';
import { failedCall, isFailure, type CallFailure } from './call-outcome';

/** What a row's write does: the operation and data come from the program, the record's id from the row. */
type RowWrite =
  | { operation: 'store_update'; data: AppStoreData }
  | { operation: 'store_delete' };

/**
 * The write a row button's action names: the first Mutation it runs, read with the program's current values. Only a
 * `store_update` or `store_delete` is a row's write; any other action does nothing in a row.
 */
function rowWriteOf(
  action: unknown,
  program: ParseResult | null,
  sources: DataSources | null,
): RowWrite | null {
  if (!isActionPlan(action)) return null;
  const step = action.steps.find(
    (candidate) => candidate.type === 'run' && candidate.refType === 'mutation',
  );
  const mutation =
    step?.type === 'run'
      ? program?.mutationStatements.find(
          (statement) => statement.statementId === step.statementId,
        )
      : undefined;
  if (mutation?.toolAST == null) return null;
  const context = {
    getState: (name: string) => sources?.state[name],
    resolveRef: (name: string) => sources?.queries[name]?.data ?? null,
  };
  const tool = evaluate(mutation.toolAST, context);
  if (tool === 'store_delete') return { operation: 'store_delete' };
  if (tool !== 'store_update' || mutation.argsAST === null) return null;
  const args = evaluate(mutation.argsAST, context);
  const data = AppStoreDataSchema.safeParse(
    typeof args === 'object' && args !== null && 'data' in args
      ? args.data
      : undefined,
  );
  return data.success ? { operation: 'store_update', data: data.data } : null;
}

/**
 * The web's own write of a row (the renderer cannot give a Mutation the row's id): the call, then a re-read of every
 * query listing this collection. A failure is returned for the row to show; the client has logged it.
 */
function useRowWrites(collection: string): {
  write: (id: string, change: RowWrite) => Promise<CallFailure | null>;
  disabled: boolean;
} {
  const { client } = useAppScreen();
  const sources = useDataSources();
  const triggerAction = useTriggerAction();
  const { announcer } = useShellServices();
  const streaming = useIsStreaming();
  return {
    disabled: streaming,
    write: async (id, change) => {
      // A row is drawn only with its data, which the preview never has.
      if (client === null) throw new Error('A row is written in the preview');
      try {
        await client.callTool({
          name: change.operation,
          arguments:
            change.operation === 'store_update'
              ? { collection, id, data: change.data }
              : { collection, id },
        });
      } catch (error) {
        const outcome = failedCall(error);
        // The app gone for the viewer turns the whole screen, not the row.
        return isFailure(outcome) ? outcome : null;
      }
      announcer
        .getState()
        .announce(
          change.operation === 'store_delete'
            ? 'apps.control.deleted'
            : 'apps.control.saved',
        );
      const listing = Object.entries(sources?.queries ?? {}).flatMap(
        ([statementId, query]) =>
          query.toolName === 'store_list' &&
          typeof query.args === 'object' &&
          query.args !== null &&
          'collection' in query.args &&
          query.args.collection === collection
            ? [{ type: 'run' as const, statementId, refType: 'query' as const }]
            : [],
      );
      await triggerAction('', undefined, { steps: listing });
      return null;
    },
  };
}

/** A row's write that failed, rejected for the confirm dialog to show why. */
class RowWriteError extends Error {
  constructor(readonly failure: CallFailure) {
    super('Row write failed');
  }
}

/** A record's field as one column of its row: text as it is, any other value as its JSON. */
function cellText(value: unknown): string {
  if (value == null) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

type RowButton = { label: string; change: RowWrite | null };

function RecordRow({
  row,
  columns,
  check,
  buttons,
  writes,
}: {
  row: AppStoreRecord;
  columns: readonly string[];
  check: string | undefined;
  buttons: readonly RowButton[];
  writes: ReturnType<typeof useRowWrites>;
}) {
  const t = useTranslations('apps.control');
  const notSaved = useNotSavedText();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<CallFailure | null>(null);
  const [deleting, setDeleting] = useState(false);
  // The check mark stands in its new place from the toggle until the re-read rows say the same.
  const [toggled, setToggled] = useState<boolean | null>(null);
  const cells = columns.map((column) => cellText(row[column]));
  const text = cells.join(' · ');
  const name =
    cells.find((cell) => cell.trim() !== '') ?? t('record', { id: row.id });
  const stored = check === undefined ? false : row[check] === true;
  if (toggled !== null && toggled === stored) setToggled(null);

  const run = async (change: RowWrite): Promise<CallFailure | null> => {
    setBusy(true);
    setFailure(null);
    const failed = await writes.write(row.id, change);
    setBusy(false);
    setFailure(failed);
    return failed;
  };

  return (
    <li className="flex flex-col">
      <div className="flex min-h-8 items-center gap-2">
        {check !== undefined && (
          <Checkbox
            aria-label={name}
            checked={toggled ?? stored}
            disabled={writes.disabled || busy}
            onCheckedChange={(next) => {
              setToggled(next);
              void run({
                operation: 'store_update',
                data: { [check]: next },
              }).then((failed) => {
                if (failed !== null) setToggled(null);
              });
            }}
          />
        )}
        <span
          className="text-ui text-foreground min-w-0 flex-1 truncate"
          title={text}
        >
          {text}
        </span>
        {buttons.map(({ label, change }, index) =>
          change?.operation === 'store_delete' ? (
            <Button
              key={index}
              type="button"
              variant="ghost"
              size="sm"
              className="text-muted-foreground hover:text-destructive"
              aria-label={t('deleteRow', { row: name })}
              disabled={writes.disabled || busy}
              onClick={() => setDeleting(true)}
            >
              {t('delete')}
            </Button>
          ) : (
            <Button
              key={index}
              type="button"
              variant="ghost"
              size="sm"
              aria-label={t('rowAction', { label, row: name })}
              disabled={writes.disabled || busy || change === null}
              onClick={() => change !== null && void run(change)}
            >
              {label}
            </Button>
          ),
        )}
      </div>
      {failure !== null && (
        <p className="text-destructive text-caption break-words">
          {notSaved(failure)}
        </p>
      )}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('deleteTitle')}
        body={t('deleteBody')}
        confirmLabel={t('delete')}
        onConfirm={async () => {
          const failed = await writes.write(row.id, {
            operation: 'store_delete',
          });
          if (failed !== null) throw new RowWriteError(failed);
        }}
        renderError={(cause) =>
          cause instanceof RowWriteError ? (
            <FormError>{notSaved(cause.failure)}</FormError>
          ) : null
        }
      />
    </li>
  );
}

/**
 * The rows of a record list: a check mark, the columns, the row buttons. A toggle and
 * a row button write the record at once; «Delete» asks first. A failed write is shown under its row, and a toggled
 * mark returns to its place.
 */
export function RecordRows({
  props,
}: {
  props: AppComponentProps['RecordList'];
}) {
  const { program } = useAppScreen();
  const sources = useDataSources();
  const writes = useRowWrites(props.collection);
  const buttons = (props.actions ?? []).map(({ label, action }) => ({
    label,
    change: rowWriteOf(action, program, sources),
  }));
  return (
    <ul className="divide-border divide-y">
      {props.rows.map((row) => (
        <RecordRow
          key={row.id}
          row={row}
          columns={props.columns}
          check={props.check}
          buttons={buttons}
          writes={writes}
        />
      ))}
    </ul>
  );
}
