'use client';

import { Button } from '../../button';
import { cn } from '../../utils';
import { Skeleton } from '../../skeleton';
import { StatusGlyph } from '../../status-glyph';
import { useShellServices } from '../../lib/shell/shell-services';
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslations } from 'use-intl';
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

import { FixFailureButton } from './app-fix';
import { useAppScreen } from './app-screen-context';
import { callKey } from './call-log';
import {
  blockState,
  type BlockState,
  type PlacedFailure,
} from './call-outcome';
import { failureReason } from './failure-reason';

/** Whether a block stands inside a titled group, where its state line has no frame of its own. */
export const InGroupContext = createContext(false);

/** The id the renderer gives a component's data sources: its statement, or its place inside one. */
export const sourceId = (
  bindSource: BindSource | undefined,
): string | undefined => bindSource?.()['data-openui-source'];

/**
 * The state of a block from the queries it reads, its sources among them, as the renderer runs them and the call log
 * says they ended. A block that reads no query has its data at once.
 */
export function useBlockState(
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
    const call = query?.toolName;
    const outcome =
      call === undefined ? undefined : outcomes[callKey(call, query?.args)];
    return {
      loading: query?.loading ?? false,
      outcome:
        call === undefined || outcome === undefined
          ? undefined
          : { ...outcome, statement: name, call },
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

/** A reason longer than this may not fit two lines: «Details» opens it whole. */
const LONG_REASON = 160;

/** The line of a block's state in place of its data: its icon, its text, its note and what can be done about it. */
export function StateLine({
  Icon,
  danger = false,
  text,
  note,
  failure,
  onRetry,
}: {
  Icon: LucideIcon;
  danger?: boolean;
  text: string;
  note?: string;
  failure?: PlacedFailure;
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
      <div className="mt-2 ml-6 flex flex-wrap gap-2 empty:hidden">
        {onRetry !== undefined && (
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            {t('retry')}
          </Button>
        )}
        {failure !== undefined && <FixFailureButton failure={failure} />}
      </div>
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
  const t = useTranslations('apps');
  switch (state.kind) {
    case 'empty':
      return <StateLine Icon={InboxIcon} text={t('block.noData')} />;
    case 'refused':
      return (
        <StateLine
          Icon={LockIcon}
          text={failureReason(t, state)}
          note={
            state.reason === 'no_access'
              ? t('block.noAccessNote')
              : t('block.readOnlyNote', { tool: state.tool })
          }
          failure={state}
        />
      );
    case 'plugin_action':
      return <StateLine Icon={LockIcon} text={state.text} onRetry={onRetry} />;
    case 'limit':
      return (
        <StateLine
          Icon={TimerOffIcon}
          text={failureReason(t, state)}
          failure={state}
          onRetry={onRetry}
        />
      );
    case 'error':
      return (
        <StateLine
          Icon={CircleXIcon}
          danger
          text={t('block.failed')}
          note={failureReason(t, state)}
          failure={state}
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
  const t = useTranslations('apps');
  const retrying = useRef(false);

  const settledText =
    state.kind === 'loading' || state.kind === 'data'
      ? null
      : state.kind === 'empty'
        ? t('block.noData')
        : failureReason(t, state);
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
