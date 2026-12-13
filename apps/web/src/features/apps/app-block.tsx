'use client';

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import {
  CircleXIcon,
  InboxIcon,
  LoaderCircleIcon,
  LockIcon,
  TimerOffIcon,
  type LucideIcon,
} from 'lucide-react';
import {
  useDataSources,
  useRendererQuery,
  type BindSource,
} from '@openuidev/react-lang';
import { StatusGlyph } from '@/components/agent-status';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useShellServices } from '@/lib/shell/shell-services';
import { cn } from '@/lib/utils';
import { useAppScreen } from './app-screen-context';
import { callKey } from './call-log';
import {
  blockState,
  type BlockState,
  type CallFailure,
  type FailureCause,
} from './call-outcome';

/** Whether a block stands inside a titled group, where its state line has no frame of its own. */
export const InGroupContext = createContext(false);

/** The id the renderer gives a component's data sources: its statement, or its place inside one. */
const sourceId = (bindSource: BindSource | undefined): string | undefined =>
  bindSource?.()['data-openui-source'];

/**
 * The state of a block from the queries it reads, its sources among them, as the renderer runs them and the call log
 * says they ended. A block that reads no query has its data at once.
 */
function useBlockState(
  bindSource: BindSource | undefined,
  props: Readonly<Record<string, unknown>>,
): BlockState {
  const sources = useDataSources();
  const { client, log, program } = useAppScreen();
  const outcomes = useStore(log, (state) => state.outcomes);
  const [shown, setShown] = useState(false);
  const id = sourceId(bindSource);
  const component =
    sources === null || id === undefined ? undefined : sources.components[id];
  const queries = (component?.queries ?? []).map((name) => {
    const query = sources?.queries[name];
    return {
      loading: query?.loading ?? false,
      outcome:
        query?.toolName === undefined
          ? undefined
          : outcomes[callKey(query.toolName, query.args)],
      interval:
        program?.queryStatements.find((s) => s.statementId === name)
          ?.refreshAST != null,
    };
  });
  const values = Object.entries(component?.props ?? {})
    .filter(([, prop]) => prop.queries.length > 0)
    .map(([prop]) => props[prop]);
  // The preview runs no query: a block with data stands as its skeleton.
  const state: BlockState =
    queries.length === 0
      ? { kind: 'data', reloading: false }
      : client === null
        ? { kind: 'loading' }
        : blockState({ queries, values, shown });
  // The data stays on a re-read once it was shown; after a failure the next read loads afresh.
  const nextShown =
    state.kind === 'data' || state.kind === 'empty'
      ? true
      : state.kind === 'loading'
        ? shown
        : false;
  if (nextShown !== shown) setShown(nextShown);
  return state;
}

export type BlockShape = 'row' | 'rows' | 'area' | 'line';

const ROWS = Array.from({ length: 6 }, (_, row) => row);

/**
 * The loading skeleton repeats the block's look; in the preview it stands without pulsing.
 */
function BlockSkeleton({
  shape,
  still,
}: {
  shape: BlockShape;
  still: boolean;
}) {
  const pulse = still && 'animate-none';
  switch (shape) {
    case 'row':
      return <Skeleton className={cn('h-16', pulse)} />;
    case 'area':
      return <Skeleton className={cn('h-50', pulse)} />;
    case 'line':
      return <Skeleton className={cn('h-8', pulse)} />;
    case 'rows':
      return (
        <div className="flex flex-col">
          {ROWS.map((row) => (
            <div key={row} className="flex h-8 items-center">
              <Skeleton className={cn('h-5 w-full', pulse)} />
            </div>
          ))}
        </div>
      );
  }
}

const CAUSE_KEY = {
  function_not_found: 'functionNotFound',
  function_failed: 'functionFailed',
  server_down: 'serverDown',
  server_account: 'serverAccount',
  invalid_call: 'invalidCall',
  record_gone: 'recordGone',
  network: 'network',
  other: 'other',
} as const satisfies Record<FailureCause, string>;

/** The reason of a failed call in words: the tool's or the function's own text, or the catalogue's. */
export function useFailureReason(): (failure: CallFailure) => string {
  const t = useTranslations('apps.block');
  return (failure) => {
    switch (failure.kind) {
      case 'refused':
        return failure.reason === 'no_access'
          ? t('noAccess', { tool: failure.tool })
          : t('readOnly');
      case 'limit':
        return failure.reason === 'timeout'
          ? t('timeout', { seconds: failure.timeoutSeconds })
          : t('memory');
      case 'error':
        return 'text' in failure.reason
          ? failure.reason.text
          : t(`cause.${CAUSE_KEY[failure.reason.cause]}`);
    }
  };
}

/** A reason longer than this may not fit two lines: «Details» opens it whole. */
const LONG_REASON = 160;

/** The line of a block's state in place of its data: its icon, its text and its note. */
function StateLine({
  Icon,
  danger = false,
  text,
  note,
  onRetry,
}: {
  Icon: LucideIcon;
  danger?: boolean;
  text: string;
  note?: string;
  onRetry?: () => void;
}) {
  const t = useTranslations('apps.block');
  const inGroup = useContext(InGroupContext);
  return (
    <div
      className={cn(
        'flex min-h-18 flex-col justify-center gap-1 p-3',
        !inGroup && 'border-border rounded-lg border',
      )}
    >
      <p className="text-ui text-foreground flex items-start gap-2">
        <Icon
          aria-hidden
          className={cn(
            'mt-0.5 size-4 shrink-0',
            danger ? 'text-destructive' : 'text-muted-foreground',
          )}
        />
        <span className="min-w-0 break-words">{text}</span>
      </p>
      {note !== undefined && (
        <div className="text-muted-foreground text-caption pl-6">
          <p className="line-clamp-2 break-words">{note}</p>
          {note.length > LONG_REASON && (
            <details>
              <summary className="focus-visible:ring-ring w-fit cursor-pointer rounded-sm focus-visible:ring-2 focus-visible:outline-none">
                {t('details')}
              </summary>
              <p className="break-words whitespace-pre-wrap">{note}</p>
            </details>
          )}
        </div>
      )}
      {onRetry !== undefined && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-2 ml-6 self-start"
          onClick={onRetry}
        >
          {t('retry')}
        </Button>
      )}
    </div>
  );
}

/** The block's state in place of its data: empty, refused, stopped by a limit, or failed. */
function StateView({
  state,
  onRetry,
}: {
  state: Exclude<BlockState, { kind: 'loading' | 'data' }>;
  onRetry: () => void;
}) {
  const t = useTranslations('apps.block');
  const reasonOf = useFailureReason();
  switch (state.kind) {
    case 'empty':
      return <StateLine Icon={InboxIcon} text={t('noData')} />;
    case 'refused':
      return (
        <StateLine
          Icon={LockIcon}
          text={reasonOf(state)}
          note={
            state.reason === 'no_access'
              ? t('noAccessNote')
              : t('readOnlyNote', { tool: state.tool })
          }
        />
      );
    case 'limit':
      return (
        <StateLine
          Icon={TimerOffIcon}
          text={reasonOf(state)}
          onRetry={onRetry}
        />
      );
    case 'error':
      return (
        <StateLine
          Icon={CircleXIcon}
          danger
          text={t('failed')}
          note={reasonOf(state)}
          onRetry={onRetry}
        />
      );
  }
}

/**
 * The place of a block with data: its skeleton while the data loads, the data, or its state in their
 * place. «Try again» repeats every failed query of the screen — the renderer's retry is one for the screen — and its
 * outcome is announced once.
 */
export function Block({
  bindSource,
  props,
  title,
  shape,
  children,
}: {
  bindSource: BindSource | undefined;
  props: Readonly<Record<string, unknown>>;
  /** The block's title and its group's name: the data view draws it itself, the other states draw it here. */
  title: string | undefined;
  shape: BlockShape;
  /** The data view, drawn only when the props hold the queries' data. */
  children: () => ReactNode;
}) {
  const state = useBlockState(bindSource, props);
  const { client } = useAppScreen();
  const { retry } = useRendererQuery();
  const { announcer } = useShellServices();
  const reasonOf = useFailureReason();
  const t = useTranslations('apps.block');
  const retrying = useRef(false);

  const settledText =
    state.kind === 'loading' || state.kind === 'data'
      ? null
      : state.kind === 'empty'
        ? t('noData')
        : reasonOf(state);
  useEffect(() => {
    if (!retrying.current || state.kind === 'loading') return;
    retrying.current = false;
    if (settledText !== null)
      announcer.getState().announce('apps.block.announce', {
        text: settledText,
      });
  }, [announcer, settledText, state.kind]);

  const reloading =
    (state.kind === 'data' || state.kind === 'empty') && state.reloading;
  return (
    <div
      {...bindSource?.()}
      role="group"
      aria-label={title}
      aria-busy={state.kind === 'loading' || reloading || undefined}
      className="relative min-w-0"
    >
      {reloading && (
        <span className="text-muted-foreground absolute top-0 right-0 flex size-4 items-center justify-center">
          <StatusGlyph Icon={LoaderCircleIcon} spinning />
        </span>
      )}
      {state.kind === 'loading' ? (
        <BlockSkeleton shape={shape} still={client === null} />
      ) : state.kind === 'data' ? (
        children()
      ) : (
        <div className="flex flex-col gap-3">
          {title !== undefined && (
            <h4 className="font-medium break-words">{title}</h4>
          )}
          <StateView
            state={state}
            onRetry={() => {
              retrying.current = true;
              retry();
            }}
          />
        </div>
      )}
    </div>
  );
}
