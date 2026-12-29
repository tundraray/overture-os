'use client';

import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { LoaderCircle, RotateCwIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'use-intl';
import { toast } from 'sonner';
import { useStore } from 'zustand';
import type { McpConnection } from '@overture-os/contracts';
import {
  describeApiError,
  MCP_SERVER_PARAM,
  mcpConnectReturnOf,
  withoutMcpReturn,
  type McpConnectReturn,
} from '@overture-os/client';
import { useAppPlatform, useLogger } from '../../app-platform';
import { Button, buttonVariants } from '../../button';
import { settingsHeading } from '../../focus';
import { useShellServices } from '../../lib/shell/shell-services';
import { useReadErrors } from '../../read-errors';
import { Skeleton } from '../../skeleton';
import { StateBadge, type StateBadgeState } from '../../state-badge';
import { TokenField } from '../../token-field';
import { useResource } from '../../use-resource';
import { cn } from '../../utils';

type Load =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; connections: readonly McpConnection[] };

const hostOf = (url: string): string => new URL(url).host;

const firstAction = (row: HTMLElement): HTMLElement | null =>
  row.querySelector<HTMLElement>('a[href], button:not(:disabled)');

/**
 * A row per personal-OAuth or personal-token server the user may use, read when the page
 * opens (read-on-open). Where the sign-in takes the page, "Connect" is a link to the connect route, and the return
 * lands here with `connected` or `error=connect_failed` in the address; where it runs beside the app, the row waits
 * and the outcome comes from the store. A personal-token row opens one token form at a time.
 * An address with `server` alone, from a notification about a connection, leads the focus to that server's row.
 */
export function ConnectionsSection() {
  const t = useTranslations('account');
  const logger = useLogger();
  const { address, replaceAddress, useSearch } = useAppPlatform();
  const headingId = useId();
  const { mcpConnections } = useShellServices();
  const read = useResource(
    mcpConnections.read,
    'mcp-connections',
    'account: mcp connections',
    useReadErrors(),
  );
  // The read on open gives the loading and error states; the rows come from the store, which keeps them current.
  const rows = useStore(mcpConnections, (state) => state.rows);
  const signIns = useStore(mcpConnections, (state) => state.signIns);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState<string | null>(null);
  const [failedServers, setFailedServers] = useState<readonly string[]>([]);
  const [failedUnknown, setFailedUnknown] = useState(false);
  const [focusServer, setFocusServer] = useState<string | null>(null);
  /** The row whose token form is open: one at a time, so opening another drops what was typed in the first. */
  const [tokenForm, setTokenForm] = useState<string | null>(null);
  const [savingToken, setSavingToken] = useState<string | null>(null);
  const [tokenFailed, setTokenFailed] = useState<string | null>(null);
  const returned = useRef<McpConnectReturn | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const rowElements = useRef(new Map<string, HTMLElement>());
  const addressServer = useSearch().get(MCP_SERVER_PARAM);

  const cleanAddress = useEffectEvent((): void => {
    const current = address();
    const clean = withoutMcpReturn(current);
    if (clean !== current) replaceAddress(clean);
  });
  // Read before the first load; a second run of the effect finds the address already clean and keeps the outcome.
  const takeReturn = useEffectEvent((): void => {
    const { searchParams } = new URL(address(), window.location.origin);
    const outcome = mcpConnectReturnOf(searchParams);
    if (outcome === null) return;
    returned.current = outcome;
    cleanAddress();
  });
  useEffect(() => takeReturn(), []);

  // An effect event: a change of the interface language must not read the connections again.
  const noticeConnected = useEffectEvent((server: string) =>
    toast.success(t('connections.connectedNotice', { server })),
  );

  const forgetFailure = (server: string): void =>
    setFailedServers((failed) => failed.filter((name) => name !== server));

  const applyReturn = useEffectEvent((outcome: McpConnectReturn): void => {
    if (outcome.server === null) {
      // The return matched no connection request: the failure goes above the list instead of under a row.
      logger.warn('account: mcp connect returned without a server', {
        kind: outcome.kind,
      });
      setFailedUnknown(true);
      return;
    }
    logger.info('account: mcp connect returned', {
      kind: outcome.kind,
      server: outcome.server,
    });
    if (outcome.kind === 'connected') noticeConnected(outcome.server);
    else {
      const { server } = outcome;
      setFailedServers((failed) => [...failed, server]);
    }
    setFocusServer(outcome.server);
  });
  /** An outcome from the address names a server of the list, or none. */
  const applyAddressReturn = useEffectEvent(
    (outcome: McpConnectReturn): void => {
      if (
        outcome.server === null ||
        rows.some((row) => row.server === outcome.server)
      )
        applyReturn(outcome);
    },
  );
  // Each outcome applies once, when the list is read. A layout effect: it shows in the same paint as the list.
  useLayoutEffect(() => {
    if (read.status !== 'ready') return;
    const outcome = returned.current;
    returned.current = null;
    if (outcome !== null) applyAddressReturn(outcome);
    mcpConnections.takeSignInOutcomes().forEach(applyReturn);
  }, [read.status, signIns, mcpConnections]);

  const load: Load =
    read.status === 'ready'
      ? { status: 'ready', connections: rows }
      : { status: read.status === 'error' ? 'error' : 'loading' };

  // The focus goes to the row's first button, or to the section's heading when the row or the list is not there. A frame
  // later than the page's own focus on its `h1` or this heading, which is also deferred by a frame, so the row wins.
  const focusTarget = focusServer ?? addressServer;
  useEffect(() => {
    if (focusTarget === null || load.status === 'loading') return;
    const frame = requestAnimationFrame(() => {
      const row = rowElements.current.get(focusTarget);
      const action = row === undefined ? null : firstAction(row);
      (action ?? headingRef.current)?.focus();
      setFocusServer(null);
      cleanAddress();
    });
    return () => cancelAnimationFrame(frame);
  }, [focusTarget, load.status]);

  async function handleDisconnect(row: McpConnection): Promise<void> {
    const { server } = row;
    setDisconnecting(server);
    try {
      await mcpConnections.disconnect(server);
      logger.info('account: mcp account disconnected', {
        server,
        mode: row.mode,
      });
      forgetFailure(server);
      // The focused "Disconnect" is replaced by "Connect": focus follows to it instead of falling to the body.
      setFocusServer(server);
      toast.success(
        t(
          // An ended connection has no token left to remove.
          row.mode === 'token' && row.status === 'connected'
            ? 'connections.tokenRemoved'
            : 'connections.disconnectedNotice',
          { server },
        ),
      );
    } catch (error) {
      logger.error('account: mcp account disconnect failed', {
        server,
        ...describeApiError(error),
      });
      toast.error(t('connections.disconnectFailed', { server }));
    } finally {
      setDisconnecting(null);
    }
  }

  /** MA-04: the token left the field when "Save" was pressed; it lives only in this call. */
  async function handleSaveToken(server: string, token: string): Promise<void> {
    setSavingToken(server);
    setTokenFailed(null);
    try {
      await mcpConnections.saveToken(server, token);
      logger.info('account: mcp token saved', { server });
      setTokenForm(null);
      setFocusServer(server);
      toast.success(t('connections.tokenSaved', { server }));
    } catch (error) {
      // The log names the server and the refusal, never the token.
      logger.error('account: mcp token save failed', {
        server,
        ...describeApiError(error),
      });
      setTokenFailed(server);
    } finally {
      setSavingToken(null);
    }
  }

  const setRowElement = (server: string) => (element: HTMLElement | null) => {
    if (element === null) rowElements.current.delete(server);
    else rowElements.current.set(server, element);
  };

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2
          ref={headingRef}
          id={headingId}
          {...settingsHeading('connections')}
          className="text-heading font-semibold outline-none"
        >
          {t('connections.title')}
        </h2>
        <p className="text-body text-muted-foreground">
          {t('connections.caption')}
        </p>
      </div>

      {failedUnknown && (
        <p role="alert" className="text-caption font-medium text-destructive">
          {t('connections.connectFailedUnknown')}
        </p>
      )}

      {load.status === 'loading' && (
        <div
          role="status"
          aria-label={t('connections.title')}
          className="flex flex-col gap-3"
        >
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-3/4" />
        </div>
      )}

      {load.status === 'error' && (
        <div className="flex flex-col items-start gap-3 text-ui">
          <p role="alert">{t('connections.loadFailed')}</p>
          <Button variant="outline" size="sm" onClick={read.reload}>
            <RotateCwIcon aria-hidden />
            {t('retry')}
          </Button>
        </div>
      )}

      {load.status === 'ready' && load.connections.length === 0 && (
        <div className="flex flex-col gap-1 text-ui">
          <p className="font-medium text-foreground">
            {t('connections.empty')}
          </p>
          <p className="text-caption font-medium text-muted-foreground">
            {t('connections.emptyCaption')}
          </p>
        </div>
      )}

      {load.status === 'ready' && load.connections.length > 0 && (
        <ul className="flex flex-col divide-y divide-border">
          {load.connections.map((row) => (
            <ConnectionRow
              key={row.server}
              row={row}
              connecting={connecting === row.server}
              disconnecting={disconnecting === row.server}
              failed={failedServers.includes(row.server)}
              elementRef={setRowElement(row.server)}
              onConnect={() => {
                setConnecting(row.server);
                forgetFailure(row.server);
              }}
              onCancelConnect={() => setFocusServer(row.server)}
              onDisconnect={() => void handleDisconnect(row)}
              tokenForm={
                tokenForm === row.server ? (
                  <TokenForm
                    server={row.server}
                    saving={savingToken === row.server}
                    failed={tokenFailed === row.server}
                    onSave={(token) => void handleSaveToken(row.server, token)}
                    onCancel={() => {
                      setTokenForm(null);
                      setTokenFailed(null);
                      setFocusServer(row.server);
                    }}
                  />
                ) : null
              }
              onOpenTokenForm={() => {
                setTokenForm(row.server);
                setTokenFailed(null);
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

const actionClass = 'touch:h-10';

type ConnectionRowProps = {
  row: McpConnection;
  connecting: boolean;
  disconnecting: boolean;
  failed: boolean;
  elementRef: (element: HTMLElement | null) => void;
  onConnect: () => void;
  onCancelConnect: () => void;
  onDisconnect: () => void;
  /** The open token form under a personal-token row; null when closed. */
  tokenForm: ReactNode;
  onOpenTokenForm: () => void;
};

/** The badge of each status. */
const BADGES = {
  needs_auth: { state: 'action', label: 'needsAuth' },
  connected: { state: 'ok', label: 'connected' },
  ended: { state: 'action', label: 'ended' },
} as const satisfies Record<
  McpConnection['status'],
  { state: StateBadgeState; label: string }
>;

/**
 * Name and host on the left, the badge and the `outline` `sm` buttons on the right, under the badge when they do not
 * fit; below 768 px both go under the name. Under the row: its end, the schedules, the token form, the failed sign-in.
 */
function ConnectionRow({
  row,
  connecting,
  disconnecting,
  failed,
  elementRef,
  onConnect,
  onCancelConnect,
  onDisconnect,
  tokenForm,
  onOpenTokenForm,
}: ConnectionRowProps) {
  const t = useTranslations('account.connections');
  const nameId = useId();
  const badge = BADGES[row.status];
  const connected = row.status === 'connected';
  // A connection that renews itself has nothing to sign in for again.
  const signIn =
    row.mode === 'oauth' &&
    (row.status !== 'connected' || row.expiresAt !== null);

  // A new state of the row may take away the button in focus; a removed element sends no blur, so it is still held here.
  const focused = useRef<{ element: HTMLElement; row: HTMLElement } | null>(
    null,
  );
  useLayoutEffect(() => {
    const held = focused.current;
    if (held === null || held.element.isConnected) return;
    focused.current = null;
    firstAction(held.row)?.focus();
  }, [row]);

  return (
    <li
      ref={elementRef}
      aria-labelledby={nameId}
      className="flex flex-col gap-2 py-3"
      onFocus={(event) => {
        focused.current = { element: event.target, row: event.currentTarget };
      }}
      onBlur={() => {
        focused.current = null;
      }}
    >
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between md:gap-4">
        <div className="flex min-w-0 flex-col md:max-w-1/2 md:shrink-0">
          <span id={nameId} className="text-ui font-medium break-words">
            {row.server}
          </span>
          <span className="text-caption font-medium break-all text-muted-foreground">
            {hostOf(row.url)}
            {row.mode === 'token' && t('tokenSuffix')}
          </span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 md:justify-end">
          <StateBadge state={badge.state}>{t(badge.label)}</StateBadge>
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 md:justify-end">
            {row.mode === 'token' && (connected || tokenForm === null) && (
              <Button
                variant="outline"
                size="sm"
                className={actionClass}
                aria-expanded={tokenForm !== null}
                disabled={tokenForm !== null}
                onClick={onOpenTokenForm}
              >
                {connected ? t('replaceToken') : t('enterToken')}
              </Button>
            )}
            {signIn && (
              <SignInAction
                row={row}
                connecting={connecting}
                onConnect={onConnect}
                onCancel={onCancelConnect}
              />
            )}
            {row.status !== 'needs_auth' && (
              <Button
                variant="outline"
                size="sm"
                className={actionClass}
                disabled={disconnecting}
                onClick={onDisconnect}
              >
                {disconnecting && (
                  <LoaderCircle className="animate-spin" aria-hidden />
                )}
                {t('disconnect')}
              </Button>
            )}
          </div>
        </div>
      </div>
      {row.status !== 'needs_auth' && <ConnectionTerm row={row} />}
      {tokenForm}
      {failed && (
        <p role="alert" className="text-caption font-medium text-destructive">
          {t('connectFailed', { server: row.server })}
        </p>
      )}
    </li>
  );
}

/** "Connect" or "Connect again": a link that takes the page, or a sign-in beside the app that can be cancelled. */
function SignInAction({
  row: { server, status },
  connecting,
  onConnect,
  onCancel,
}: {
  row: McpConnection;
  /** The link was followed, and the page is about to leave. */
  connecting: boolean;
  onConnect: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations('account.connections');
  const { useMcpSignIn } = useAppPlatform();
  const signIn = useMcpSignIn({ from: 'account', server });
  const pending = 'begin' in signIn ? signIn.pending : connecting;
  const label = (
    <>
      {pending && <LoaderCircle className="animate-spin" aria-hidden />}
      {pending
        ? t('connecting', { server })
        : t(status === 'needs_auth' ? 'connect' : 'connectAgain')}
    </>
  );

  if ('href' in signIn)
    return (
      <a
        href={signIn.href}
        // `cn` as in `Button`: without the merge the base `border-transparent` wins over the outline border.
        className={cn(
          buttonVariants({
            variant: 'outline',
            size: 'sm',
            className: actionClass,
          }),
        )}
        onClick={() => {
          signIn.onSignIn?.();
          onConnect();
        }}
      >
        {label}
      </a>
    );
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className={cn(actionClass, 'aria-disabled:opacity-50')}
        // It keeps the focus while it waits, so it is not `disabled`.
        aria-disabled={pending || undefined}
        onClick={() => {
          if (pending) return;
          onConnect();
          void signIn.begin();
        }}
      >
        {label}
      </Button>
      {pending && (
        <Button
          variant="outline"
          size="sm"
          className={actionClass}
          aria-label={t('cancelSignIn', { server })}
          onClick={() => {
            signIn.cancel();
            onCancel();
          }}
        >
          {t('cancel')}
        </Button>
      )}
    </>
  );
}

/** When the connection ended or will end, and the schedules that may use the server; nothing when neither is known. */
function ConnectionTerm({
  row,
}: {
  row: Exclude<McpConnection, { status: 'needs_auth' }>;
}) {
  const t = useTranslations('account.connections');
  const format = useFormatter();
  const at = row.status === 'ended' ? row.endedAt : row.expiresAt;
  if (at === null && row.schedules.length === 0) return null;
  const names = row.schedules
    .map((name) => t('scheduleName', { name }))
    .join(', ');
  return (
    <div className="flex flex-col text-caption font-medium break-words text-muted-foreground">
      {at !== null && (
        <p>
          {t(row.status === 'ended' ? 'endedAt' : 'validUntil', {
            time: format.dateTime(new Date(at), 'dayTime'),
          })}
        </p>
      )}
      {row.schedules.length > 0 && (
        <p>{t('schedules', { count: row.schedules.length, names })}</p>
      )}
    </div>
  );
}

/**
 * MA-04: the personal token's form under its row. The value lives only in the field's state and leaves it the moment
 * "Save" is pressed, whatever the outcome (KD-14); a failure keeps the form open with the field empty.
 */
function TokenForm({
  server,
  saving,
  failed,
  onSave,
  onCancel,
}: {
  server: string;
  saving: boolean;
  failed: boolean;
  onSave: (token: string) => void;
  onCancel: () => void;
}) {
  const t = useTranslations('account.connections');
  const id = useId();
  const [token, setToken] = useState('');
  const fieldRef = useRef<HTMLInputElement>(null);
  const empty = token === '';

  // The form opens with the focus in its field (MA-04, «Форма открыта»), and a failure puts it back there.
  useEffect(() => {
    if (!saving) fieldRef.current?.focus();
  }, [saving]);

  const save = (): void => {
    if (saving || empty) return;
    const sent = token;
    setToken('');
    onSave(sent);
  };

  return (
    <div className="flex flex-col gap-2">
      <TokenField
        id={`${id}-token`}
        label={t('tokenLabel')}
        name={t('tokenName', { server })}
        hint={t('tokenHint', { server })}
        placeholder={t('tokenPlaceholder')}
        value={token}
        onChange={setToken}
        error={failed ? t('tokenSaveFailed', { server }) : undefined}
        disabled={saving}
        onEnter={save}
        inputRef={fieldRef}
      />
      {empty && !saving && (
        <p id={`${id}-reason`} className="sr-only">
          {t('tokenUnavailable')}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          className="touch:h-10 aria-disabled:opacity-50"
          disabled={saving}
          aria-disabled={(empty && !saving) || undefined}
          aria-describedby={empty && !saving ? `${id}-reason` : undefined}
          onClick={save}
        >
          {saving && <LoaderCircle className="animate-spin" aria-hidden />}
          {saving ? t('saving') : t('save')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="touch:h-10"
          disabled={saving}
          onClick={onCancel}
        >
          {t('cancel')}
        </Button>
      </div>
    </div>
  );
}
