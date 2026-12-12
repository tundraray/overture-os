'use client';

import {
  useContext,
  useEffect,
  useRef,
  useState,
  type FC,
  type RefObject,
} from 'react';
import { useMessages, useTranslations } from 'next-intl';
import { z } from 'zod';
import {
  AppWindowIcon,
  CircleXIcon,
  LockIcon,
  Maximize2Icon,
} from 'lucide-react';
import {
  getMcpAppFromToolPart,
  McpAppRenderer,
  McpAppsRemoteHost,
  type McpAppBridgeHandlers,
  type McpAppResourceOutput,
  type ToolCallMessagePartProps,
} from '@assistant-ui/react';
import { resource, useResource } from '@assistant-ui/tap';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  AddressConfirmDialog,
  offeredAddressOf,
  type OfferedAddress,
} from '@/features/chat/content/address-confirm';
import { useFeedSelector, useOpenTab } from '@/features/chat/feed/feed-context';
import { viewSourceKeyOf } from '@/features/chat/feed/feed-store';
import { feedAgentIdOf } from '@/features/chat/feed/to-feed';
import {
  ComposerPlacementContext,
  useThreadComposerPlacement,
} from '@/features/chat/thread/composer-placement';
import { ToolFallback } from '@/features/chat/thread/tool-fallback.aui';
import { toolCallNaming } from '@/features/chat/thread/tool-call-outcome';
import { describeApiError, isApiRequestError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';
import { sourceOfKey } from '@/lib/shell/feed-source';
import { useShellServices } from '@/lib/shell/shell-services';
import {
  fetchThroughApi,
  mcpAppsPath,
  useMcpAppHostContext,
} from './mcp-app-host';

/** The body's height limit in the feed (KD-5, mcp-app-frame.md, Anatomy 2); the lower limit is the body's `min-h-30`. */
const BODY_MAX_HEIGHT = 480;

/** The text a widget's `ui/message` offers: its text blocks, one per line (MCP Apps, `ui/message`). */
const WidgetMessageSchema = z.object({
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
});

function widgetMessageText(params: unknown): string | null {
  const blocks = WidgetMessageSchema.safeParse(params).data?.content ?? [];
  const text = blocks
    .flatMap((block) =>
      block.type === 'text' && block.text !== undefined ? [block.text] : [],
    )
    .join('\n')
    .trim();
  return text === '' ? null : text;
}

/** A failure to load the isolated frame's shell, as `SafeContentFrame` codes it; the page itself never loaded. */
const isFrameLoadError = (error: Error): boolean =>
  'code' in error &&
  (error.code === 'shim-unavailable' || error.code === 'shim-error');

/** A route refusal of the widget's request (KD-6): the MCP server got nothing. */
const refusalOf = (error: unknown) =>
  isApiRequestError(error) && error.code === 'MCP_APP_REFUSED'
    ? (error.reason ?? null)
    : null;

const RequestMethodSchema = z.object({ method: z.string() });

/** «Загрузка»: the 160 px skeleton with the name in its middle, announced once. */
function LoadingBody({ name }: { name: string }) {
  const t = useTranslations('chat.mcpApp');
  return (
    <div
      role="status"
      className="relative flex h-40 items-center justify-center"
    >
      <Skeleton
        aria-hidden
        className="absolute inset-0 rounded-none motion-reduce:animate-none motion-reduce:bg-muted"
      />
      <span className="text-muted-foreground relative text-caption">
        {t('loading', { name })}
      </span>
    </div>
  );
}

/**
 * «Ошибка загрузки» with «Перезагрузить», or «Нет доступа» without it when the route refused the read for want of the
 * right: a repeat would change nothing. Each is announced once by its own text.
 */
function FailedBody({
  noAccess,
  name,
  server,
  onReload,
}: {
  noAccess: boolean;
  name: string;
  server: string;
  onReload: () => void;
}) {
  const t = useTranslations('chat.mcpApp');
  const { announcer } = useShellServices();
  useEffect(() => {
    if (noAccess)
      announcer.getState().announce('chat.mcpApp.noAccess', { server });
    else announcer.getState().announce('chat.mcpApp.failed', { name });
  }, [announcer, noAccess, name, server]);
  if (noAccess)
    return (
      <div className="text-muted-foreground flex h-30 items-center justify-center gap-2 px-3 text-ui">
        <LockIcon aria-hidden className="size-4 shrink-0" />
        <span>{t('noAccess', { server })}</span>
      </div>
    );
  return (
    <div className="flex h-30 flex-col items-center justify-center gap-2 px-3">
      <div className="flex items-center gap-2 text-ui">
        <CircleXIcon aria-hidden className="text-destructive size-4 shrink-0" />
        <span>{t('failed', { name })}</span>
      </div>
      <Button variant="outline" size="sm" onClick={onReload}>
        {t('reload')}
      </Button>
    </div>
  );
}

/** Gives the frame `SafeContentFrame` builds the card's accessible name (mcp-app-frame.md, Accessibility). */
function useFrameTitle(
  body: RefObject<HTMLDivElement | null>,
  title: string,
): void {
  useEffect(() => {
    const element = body.current;
    if (element === null) return;
    const apply = () => {
      for (const frame of element.querySelectorAll('iframe'))
        frame.title = title;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(element, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [body, title]);
}

/** The renderer's frame options that differ between the feed's card and the panel's tab. */
type FrameFit = { maxHeight?: number; className: string };

/**
 * One copy of a call's MCP App widget (mcp-app-frame.md; chat-forms KD-5): the server's page in the isolated frame of
 * `McpAppRenderer`, the refusal line and the address dialog. The page's requests go through `McpAppsRemoteHost` to the
 * `mcp-apps` route of the feed's agent; the bridge's link, message and error handlers are ours, and a display mode or
 * model context request is not offered. Each copy loads the page itself and keeps its own state.
 */
function useMcpAppWidget({
  part,
  serverId,
  agentId,
  fit,
}: {
  part: ToolCallMessagePartProps;
  serverId: string;
  agentId: string;
  fit: FrameFit;
}) {
  const t = useTranslations('chat.mcpApp');
  const { tools } = useMessages();
  const name = toolCallNaming(tools, part.toolName, part.artifact).name;
  const { announcer } = useShellServices();
  const placeText = useContext(ComposerPlacementContext)?.text ?? null;
  const hostContext = useMcpAppHostContext();
  const [attempt, setAttempt] = useState(0);
  const [frameFailed, setFrameFailed] = useState(false);
  const [refused, setRefused] = useState(false);
  const [address, setAddress] = useState<OfferedAddress | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const label = t('label', { name, server: serverId });
  useFrameTitle(rootRef, label);

  const where = {
    server: serverId,
    tool: part.toolName,
    callId: part.toolCallId,
  };

  // Every request of the page: a refused change puts the refusal line under the widget until the next call succeeds.
  const watchedFetch: typeof fetch = async (input, init) => {
    const method = RequestMethodSchema.safeParse(JSON.parse(String(init?.body)))
      .data?.method;
    try {
      const answer = await fetchThroughApi(input, init);
      if (method === 'tools/call') setRefused(false);
      return answer;
    } catch (error) {
      const reason = refusalOf(error);
      if (reason === null) {
        logger.error('mcp-app: request failed', {
          ...where,
          request: method,
          ...describeApiError(error),
        });
      } else {
        logger.info('mcp-app: request refused', {
          ...where,
          request: method,
          reason,
        });
        if (method === 'tools/call' && reason === 'not_read_only') {
          setRefused(true);
          announcer.getState().announce('chat.mcpApp.refused', { name });
        }
      }
      throw error;
    }
  };

  const handlers: McpAppBridgeHandlers = {
    openLink: ({ url }) => {
      const offered = offeredAddressOf(url);
      if (offered === null)
        throw new Error(
          'The widget asked to open an address a link may not open',
        );
      // One offered while the dialog is open is dropped.
      setAddress((current) => current ?? offered);
      return {};
    },
    sendMessage: (params) => {
      const text = widgetMessageText(params);
      if (text === null) throw new Error('The widget message has no text');
      if (placeText === null)
        throw new Error('This conversation takes no message now');
      placeText(text);
      announcer.getState().announce('chat.mcpApp.textInserted', { name });
      logger.info('mcp-app: text put in the message field', where);
      return {};
    },
    onError: (error) => {
      // A refused or failed request is logged where it is answered, in `watchedFetch`.
      if (isApiRequestError(error)) return;
      if (isFrameLoadError(error)) {
        logger.error('mcp-app: frame failed to load', { ...where, error });
        setFrameFailed(true);
        return;
      }
      // The page's own error text is its data: only that it happened is logged.
      logger.warn('mcp-app: widget reported an error', where);
    },
  };

  const reload = () => {
    setFrameFailed(false);
    setAttempt((current) => current + 1);
  };

  // The React Compiler keeps these values while their inputs stay, so the frame is not handed new options each render.
  const renderer = useResource(
    McpAppRenderer({
      host: McpAppsRemoteHost({
        url: mcpAppsPath(agentId),
        fetch: watchedFetch,
      }),
      handlers,
      hostContext,
      maxHeight: fit.maxHeight,
      // The shell writes the widget into its own document: its default, a jump to a `blob:` address, is a framing that
      // the app's `frame-src` (only the shell's domain) blocks.
      sandbox: { className: fit.className, unsafeDocumentWrite: true },
      loadingFallback: <LoadingBody name={name} />,
      errorFallback: (error: Error) => (
        <FailedBody
          noAccess={refusalOf(error) === 'no_access'}
          name={name}
          server={serverId}
          onReload={reload}
        />
      ),
    }),
  );
  const Frame = renderer.render;

  return {
    name,
    label,
    rootRef,
    body: frameFailed ? (
      <FailedBody
        noAccess={false}
        name={name}
        server={serverId}
        onReload={reload}
      />
    ) : (
      <Frame key={attempt} {...part} />
    ),
    refusal: refused && (
      <p className="text-muted-foreground mt-1 flex items-center gap-1.5 text-caption">
        <CircleXIcon
          aria-hidden
          className="text-destructive size-3.5 shrink-0"
        />
        {t('refused', { name })}
      </p>
    ),
    dialog: (
      <AddressConfirmDialog
        address={address}
        onClose={() => setAddress(null)}
        title={t('confirmTitle', { name })}
        source="mcp-app"
        returnFocus={rootRef}
      />
    ),
  };
}

/**
 * The body in the feed (KD-5, Anatomy 2): filled with the card's colour until the page paints, and the page fades in
 * over it; the height the page asks for changes over 150 ms within 120–480 px (mcp-app-frame.md, States).
 */
const CARD_FIT: FrameFit = {
  maxHeight: BODY_MAX_HEIGHT,
  className:
    'min-h-30 overflow-hidden transition-[height] duration-(--duration-fast) ease-(--ease-out) [&_iframe]:block [&_iframe]:animate-in [&_iframe]:fade-in [&_iframe]:duration-(--duration-fast) [&_iframe]:ease-(--ease-out)',
};

/** The body in the panel tab (mcp-app-frame.md, «Во вкладке панели»): the tab body's whole height, whatever the page asks. */
const TAB_FIT: FrameFit = {
  className:
    'min-h-0 flex-1 h-auto! overflow-hidden [&_iframe]:block [&_iframe]:size-full [&_iframe]:animate-in [&_iframe]:fade-in [&_iframe]:duration-(--duration-fast) [&_iframe]:ease-(--ease-out)',
};

/**
 * The widget of one call in the feed (mcp-app-frame.md, «В ленте»): the card with its header — the widget's name, its
 * server and ⤢ «Открыть в панели» where the feed can open a tab — the body and the refusal line under the card.
 */
function McpAppCard({
  part,
  serverId,
  agentId,
  onOpen,
}: {
  part: ToolCallMessagePartProps;
  serverId: string;
  agentId: string;
  onOpen: ((name: string, button: HTMLElement) => void) | null;
}) {
  const t = useTranslations('chat.mcpApp');
  const { name, label, rootRef, body, refusal, dialog } = useMcpAppWidget({
    part,
    serverId,
    agentId,
    fit: CARD_FIT,
  });
  return (
    <div className="my-3">
      <div
        ref={rootRef}
        role="group"
        aria-label={label}
        className="bg-card overflow-hidden rounded-lg border has-[iframe:focus]:outline-2 has-[iframe:focus]:outline-offset-1 has-[iframe:focus]:outline-ring"
      >
        <div className="flex h-8 min-w-0 items-center gap-1.5 border-b px-3 text-caption max-md:h-10">
          <AppWindowIcon
            aria-hidden
            className="text-subtle-foreground size-3.5 shrink-0"
          />
          <span
            title={name}
            className="text-foreground min-w-0 truncate font-medium"
          >
            {name}
          </span>
          <span aria-hidden className="text-muted-foreground shrink-0">
            ·
          </span>
          <span className="text-muted-foreground shrink-0">{serverId}</span>
          {onOpen !== null && (
            <TooltipIconButton
              tooltip={t('openInPanel')}
              aria-label={t('openNamedInPanel', { name })}
              className="text-muted-foreground ml-auto size-7 shrink-0 p-0 max-md:size-10 [&_svg]:size-3.5"
              onClick={(event) => onOpen(name, event.currentTarget)}
            >
              <Maximize2Icon aria-hidden />
            </TooltipIconButton>
          )}
        </div>
        {body}
      </div>
      {refusal}
      {dialog}
    </div>
  );
}

/**
 * The tab's copy of the widget (mcp-app-frame.md, «Во вкладке панели»): no card and no header — the pill names it —
 * and the page on the tab body's whole height. A widget's text goes into the field of the conversation on screen.
 */
export function McpAppTabBody({
  part,
  serverId,
  agentId,
}: {
  part: ToolCallMessagePartProps;
  serverId: string;
  agentId: string;
}) {
  const placement = useThreadComposerPlacement();
  return (
    <ComposerPlacementContext value={placement}>
      <McpAppTabWidget part={part} serverId={serverId} agentId={agentId} />
    </ComposerPlacementContext>
  );
}

function McpAppTabWidget({
  part,
  serverId,
  agentId,
}: {
  part: ToolCallMessagePartProps;
  serverId: string;
  agentId: string;
}) {
  const { label, rootRef, body, refusal, dialog } = useMcpAppWidget({
    part,
    serverId,
    agentId,
    fit: TAB_FIT,
  });
  return (
    <div
      ref={rootRef}
      role="group"
      aria-label={label}
      className="flex min-h-0 flex-1 flex-col"
    >
      {body}
      {refusal}
      {dialog}
    </div>
  );
}

/**
 * The slot's renderer: a call part with `mcp.app` and no record by its name (feed-widget.md). A part whose feed has no
 * agent yet, or whose `mcp.app` names no server, is the general call row.
 */
const McpAppPart: FC<ToolCallMessagePartProps> = (part) => {
  const serverId = getMcpAppFromToolPart(part)?.serverId;
  const agentId = useFeedSelector(
    (state) => (state.view === null ? null : feedAgentIdOf(state.view)),
    null,
  );
  const sourceKey = useFeedSelector(
    (state) => viewSourceKeyOf(state.view),
    null,
  );
  const openTab = useOpenTab('mcp_app');
  if (serverId === undefined || agentId === null)
    return <ToolFallback {...part} />;
  const onOpen =
    openTab === null || sourceKey === null
      ? null
      : (name: string, button: HTMLElement) =>
          openTab(
            {
              kind: 'mcp_app',
              source: sourceOfKey(sourceKey),
              callId: part.toolCallId,
              name,
              server: serverId,
            },
            button,
          );
  return (
    <McpAppCard
      part={part}
      serverId={serverId}
      agentId={agentId}
      onOpen={onOpen}
    />
  );
};

const MCP_APP_SLOT: McpAppResourceOutput = { render: McpAppPart };

/**
 * The MCP App slot the shell passes to the library's `Tools` next to the registry's `Toolkit` (chat-forms KD-5,
 * feed-widget.md): class `answer`, no record by tool name, since MCP tool names are arbitrary. Each card builds its own
 * `McpAppRenderer`, so its host knows the feed's agent and its handlers know the card.
 */
export const McpAppSlot = resource((): McpAppResourceOutput => MCP_APP_SLOT);
