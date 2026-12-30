'use client';
import { useLayoutEffect, useRef, useState, type FocusEvent } from 'react';
import { LockOpen } from 'lucide-react';
import { useMessages, useTranslations } from 'use-intl';
import {
  pluginKeyOf,
  type GrantedTool,
  type ToolPair,
} from '@overture-os/contracts';
import { ApprovalButton } from './approval-card';
import { MoreRows } from './more-rows';
import { nearestSurvivingKey } from './history-focus';
import { pluginActionTitle, pluginName } from './plugin-action';
import { selectedPillElement } from './workspace-panel';
import {
  OverviewWidget,
  PREVIEW_ITEMS,
  rowName,
  type WidgetItems,
} from './overview-widget';

/** A row's own state while its revocation is on its way or after it failed. */
type RowState = 'busy' | 'failed' | undefined;

/** What held the focus when it was on «N more», not on a row's button. */
const MORE = 'more';

const NO_TOOLS: readonly GrantedTool[] = [];

/** Tells a permission from the others: one action may be allowed for several commands. */
export const grantKeyOf = ({ server, tool, command }: ToolPair): string =>
  JSON.stringify([server, tool, command]);

/** The names of a permission; `label` tells it in one phrase from another command of the same action. */
type GrantNames = {
  tool: string;
  server: string;
  command: string | undefined;
  label: string;
};

/** How a permission reads: its tool over its server, or a plugin's action over its plugin and the allowed command. */
function useGrantedNames() {
  const { tools, common } = useMessages();
  return ({ server, tool, command, title }: GrantedTool): GrantNames => {
    const pluginKey = pluginKeyOf(server);
    const names =
      pluginKey === null
        ? { tool: title ?? tool, server }
        : {
            tool: pluginActionTitle(tools, { pluginKey, action: tool, title }),
            server: pluginName(common.builtinNames, {
              key: pluginKey,
              name: pluginKey,
            }),
          };
    return { ...names, command, label: rowName(names.tool, command ?? '') };
  };
}

/**
 * «Allowed in this conversation»: the tools and the plugins' actions the user allowed to the conversation, each with «Revoke», which acts at
 * once. The row leaves with the conversation's re-read. Mounted anew for each conversation, so its state is one
 * conversation's.
 */
export function GrantedToolsView({
  widget,
  revokeTool,
  stillGranted,
  onRevoked,
}: {
  widget: WidgetItems<GrantedTool>;
  revokeTool: (tool: ToolPair) => Promise<void>;
  stillGranted: (tool: ToolPair) => boolean;
  onRevoked: (name: string) => void;
}) {
  const t = useTranslations('shell.panel.overview');
  const namesOf = useGrantedNames();
  const [states, setStates] = useState<Record<string, RowState>>({});
  const tools = widget.status === 'ready' ? widget.items : NO_TOOLS;
  const list = useFocusOfGoneRow(tools);

  // A row that left takes its state along: the same tool allowed again starts clean.
  const shown = new Set(tools.map(grantKeyOf));
  const kept = Object.entries(states).filter(([key]) => shown.has(key));
  if (kept.length < Object.keys(states).length)
    setStates(Object.fromEntries(kept));

  const revoke = async (granted: GrantedTool): Promise<void> => {
    const key = grantKeyOf(granted);
    if (states[key] === 'busy') return;
    const setRow = (state: RowState): void =>
      setStates((all) => ({ ...all, [key]: state }));
    setRow('busy');
    try {
      await revokeTool(granted);
    } catch {
      // Logged by the store's command wrapper. The store has re-read the list by now: only a tool still in it failed.
      setRow(stillGranted(granted) ? 'failed' : undefined);
      return;
    }
    setRow(undefined);
    onRevoked(namesOf(granted).label);
  };

  const rowsOf = (granted: readonly GrantedTool[]) =>
    granted.map((tool) => {
      const key = grantKeyOf(tool);
      return (
        <GrantedToolRow
          key={key}
          rowKey={key}
          names={namesOf(tool)}
          state={states[key]}
          onRevoke={() => void revoke(tool)}
        />
      );
    });

  return (
    <OverviewWidget
      Icon={LockOpen}
      heading={t('granted')}
      widget={widget}
      count={(items) => String(items.length)}
    >
      {(items) => (
        <>
          <p className="text-muted-foreground ps-7 text-caption">
            {t('grantedNote')}
          </p>
          <ul {...list} className="flex min-w-0 flex-col">
            {rowsOf(items.slice(0, PREVIEW_ITEMS))}
            {items.length > PREVIEW_ITEMS && (
              <MoreRows count={items.length - PREVIEW_ITEMS}>
                {rowsOf(items.slice(PREVIEW_ITEMS))}
              </MoreRows>
            )}
          </ul>
        </>
      )}
    </OverviewWidget>
  );
}

/** The permission's names (`useGrantedNames`), one under the other; «Revoke» on the right, a failure underneath. */
function GrantedToolRow({
  rowKey,
  names: { tool, server, command, label },
  state,
  onRevoke,
}: {
  rowKey: string;
  names: GrantNames;
  state: RowState;
  onRevoke: () => void;
}) {
  const t = useTranslations('shell.panel.overview');
  const busy = state === 'busy';
  return (
    <li
      data-granted-tool={rowKey}
      className="relative flex min-w-0 flex-col ps-7"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="sr-only">{rowName(label, server)}</span>
        <span aria-hidden className="flex min-w-0 flex-1 flex-col">
          <span
            title={tool}
            className="text-foreground truncate text-ui leading-7"
          >
            {tool}
          </span>
          <span
            title={server}
            className="text-muted-foreground truncate text-caption"
          >
            {server}
          </span>
          {command !== undefined && (
            <span
              title={command}
              className="text-muted-foreground truncate font-mono text-mono"
            >
              {command}
            </span>
          )}
        </span>
        <ApprovalButton
          label={
            <>
              <span aria-hidden>{t('revoke')}</span>
              <span className="sr-only">
                {t('revokeName', { tool: label, server })}
              </span>
            </>
          }
          variant="ghost"
          pressed={busy}
          busy={false}
          unavailable={busy}
          onClick={onRevoke}
          // The spinner alone says it is on its way: the button is not dimmed.
          className="focus-inset -me-2 h-7 px-2 aria-disabled:opacity-100"
        />
      </div>
      {state === 'failed' && (
        <p role="alert" className="text-destructive text-caption">
          {t('revokeFailed')}
        </p>
      )}
    </li>
  );
}

/**
 * Keeps the focus in the list when the row or «N more» that held it goes, whoever revoked the tool: the same row where it
 * moved, else the next one, else the previous one; the Overview pill after the last row. A focus that was elsewhere is
 * not taken. Returns the list's props.
 */
function useFocusOfGoneRow(tools: readonly GrantedTool[]) {
  const ref = useRef<HTMLUListElement>(null);
  const order = useRef<readonly string[]>([]);
  /** The row whose button has the focus, or `MORE`; null while the focus is outside the list. */
  const focused = useRef<string | null>(null);

  useLayoutEffect(() => {
    const before = order.current;
    order.current = tools.map(grantKeyOf);
    const held = focused.current;
    if (held === null || document.activeElement !== document.body) return;
    focused.current = null;
    const buttons = new Map(
      Array.from(
        ref.current?.querySelectorAll<HTMLElement>('[data-granted-tool]') ?? [],
        (row) => [row.dataset.grantedTool, row.querySelector('button')],
      ),
    );
    const isThere = (key: string): boolean => buttons.has(key);
    // From «N more» the nearest row is the last one; a row that only moved keeps the focus itself.
    const key =
      held === MORE
        ? before.findLast(isThere)
        : isThere(held)
          ? held
          : nearestSurvivingKey(before, held, isThere);
    const target = key === undefined ? null : buttons.get(key);
    (target ?? selectedPillElement())?.focus();
  }, [tools]);

  return {
    ref,
    onFocus: ({ target }: FocusEvent<HTMLElement>) => {
      const row = target.closest<HTMLElement>('[data-granted-tool]');
      focused.current = row?.dataset.grantedTool ?? MORE;
    },
    onBlur: ({ target }: FocusEvent<HTMLElement>) => {
      // When the browser tab loses the focus, the button stays the active element and gets it back.
      if (document.activeElement !== target) focused.current = null;
    },
  };
}
