'use client';

import { INTERNAL, useAuiState } from '@assistant-ui/react';
import type {
  CodeHeaderProps,
  MarkdownTextPrimitiveProps,
  SyntaxHighlighterProps,
} from '@assistant-ui/react-markdown';
import {
  CircleXIcon,
  CodeXmlIcon,
  LoaderCircleIcon,
  PanelRightOpenIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FC,
  type RefObject,
} from 'react';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { StatusGlyph } from '@/components/agent-status';
import { PlainCodeBlock } from '@/features/chat/content/markdown-text';
import { REPORT_FENCE_LANGUAGE } from '@overture-os/contracts';
import { ReportFence } from '@/features/chat/presentation/report-fence';
import { useShellServices } from '@/lib/shell/shell-services';
import { Button } from '@/components/ui/button';
import { logger } from '@/lib/logger';
import {
  linkPolicy,
  type LinkPolicy,
} from '@/features/chat/content/markdown-policy';
import { cn } from '@/lib/utils';

import { isClosedFence } from './fence';
import {
  buildFrameDocument,
  ERROR_TEXT_LIMIT,
  FRAME_SANDBOX,
  readFrameMessage,
  readThemeTokens,
  type FrameMessage,
  type TokensMessage,
} from './frame-document';

const INLINE_VIS_LANGUAGE = 'inline-vis';

/** The frame's height limits in px (inline-visualization.md); 70 % of the window is the CSS limit. */
const MIN_HEIGHT = 80;
const MAX_HEIGHT = 640;

/**
 * The frame's height in the visualization tab: the body's inner height, which the tab sets as `--vis-tab-height`,
 * less the caption row as it is laid out — its buttons are taller under a coarse pointer.
 */
const tabFrameHeight = (captionPx: number): string =>
  `calc(var(--vis-tab-height, 100%) - ${captionPx}px)`;

/** The caption row's height with its top margin, kept in step with its size while `measured` (in the tab, row shown). */
function useCaptionHeight(
  measured: boolean,
): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const row = ref.current;
    if (!measured || row === null) return;
    const measure = (): void =>
      setHeight(
        row.offsetHeight + Number.parseFloat(getComputedStyle(row).marginTop),
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [measured]);
  return [ref, height];
}

/**
 * Opens the block of the answer at these offsets of its text as a panel tab, under the name its caption shows; the
 * button that pressed it gets focus back.
 */
export type OpenVisualization = (
  block: { start: number; end: number; name: string },
  button: HTMLElement,
) => void;

/**
 * Where the block stands (inline-visualization.md): in an answer of the feed, which may offer "Open in panel" (FW-08),
 * in the visualization tab, on the whole body, or in other text — a report or a document.
 */
export type VisualizationPlace =
  | { kind: 'answer'; open: OpenVisualization | null }
  | { kind: 'tab' }
  | { kind: 'text' };

export const VisualizationPlaceContext = createContext<VisualizationPlace>({
  kind: 'text',
});

/**
 * The frame's lifetime for one code: the document failed to build, or it was written and the page reports in.
 * `settled` turns on the 150 ms growth only after the first height, so the page appears in one frame.
 */
type Frame =
  | { code: string; buildError: string }
  | {
      code: string;
      srcdoc: string;
      height: number | null;
      settled: boolean;
      error: string | null;
    };

/** The block title from the fence line after the language (KD-1); hast keeps it in `data.meta`. */
function fenceTitle(node: SyntaxHighlighterProps['node']): string | null {
  const data: unknown = node?.data;
  if (typeof data !== 'object' || data === null || !('meta' in data))
    return null;
  return typeof data.meta === 'string' && data.meta.trim() !== ''
    ? data.meta.trim()
    : null;
}

/** An address the page offers that a link of the same kind in the reply would open (KD-9). */
type OfferedAddress = Extract<LinkPolicy, { kind: 'new-tab' | 'mail' }>;

/** Opens the address exactly as the reply's link of that kind: a new tab without `opener`, or the mail client. */
function openAddress(address: OfferedAddress): void {
  const link = document.createElement('a');
  link.href = address.href;
  if (address.kind === 'new-tab') {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
  link.click();
  logger.info('inline-vis: address opened', {
    kind: address.kind,
    host: new URL(address.href, window.location.href).host,
  });
}

function applyMessage(
  frame: Frame,
  message: Exclude<FrameMessage, { type: 'link' }>,
  maxHeight: number,
): Frame {
  if (!('srcdoc' in frame)) return frame;
  // An error before the first height replaces the frame; nothing it sends afterwards counts.
  if (frame.height === null && frame.error !== null) return frame;
  if (message.type === 'height') {
    const height = Math.min(
      Math.max(Math.ceil(message.height), MIN_HEIGHT),
      maxHeight,
    );
    return { ...frame, height, settled: frame.height !== null };
  }
  return { ...frame, error: message.message };
}

/** The status line of "Writing" and of the preparing state, announced once as `status`. */
function StatusLine() {
  const t = useTranslations('chat.inlineVis');
  return (
    <div
      role="status"
      className="text-muted-foreground flex h-9 items-center gap-2 text-sm"
    >
      <StatusGlyph Icon={LoaderCircleIcon} spinning />
      <span className="shimmer">{t('drawing')}</span>
    </div>
  );
}

type CodeBlockProps = Pick<
  SyntaxHighlighterProps,
  'node' | 'components' | 'code'
>;

/**
 * The visualization block of a closed, non-empty fragment (design-inline-vis.md, State Transitions): the status line
 * while the document builds and the hidden frame loads, then the frame, the caption row and the code on request.
 */
function VisualizationBlock({
  title,
  writing,
  offsets,
  ...codeBlock
}: CodeBlockProps & {
  title: string | null;
  writing: boolean;
  offsets: { start: number; end: number } | null;
}) {
  const t = useTranslations('chat.inlineVis');
  const place = useContext(VisualizationPlaceContext);
  const inTab = place.kind === 'tab';
  const openInPanel =
    place.kind === 'answer' && offsets !== null ? place.open : null;
  const { announcer } = useShellServices();
  const { code } = codeBlock;
  const codeId = useId();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [codeShown, setCodeShown] = useState(false);
  const [address, setAddress] = useState<OfferedAddress | null>(null);

  // Built once per code; a late result for a code that changed, or after unmount, is dropped.
  useEffect(() => {
    if (writing) return;
    let current = true;
    buildFrameDocument(code, readThemeTokens()).then(
      (srcdoc) => {
        if (current)
          setFrame({ code, srcdoc, height: null, settled: false, error: null });
      },
      (error: unknown) => {
        if (current)
          setFrame({
            code,
            buildError: String(error).slice(0, ERROR_TEXT_LIMIT),
          });
      },
    );
    return () => {
      current = false;
    };
  }, [code, writing]);

  const shown = !writing && frame?.code === code ? frame : null;
  const srcdoc = shown !== null && 'srcdoc' in shown ? shown.srcdoc : null;

  // Only the window of this frame is heard, and every field is data (KD-6).
  useEffect(() => {
    if (srcdoc === null) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const message = readFrameMessage(event.data);
      if (message === null) return;
      if (message.type === 'link') {
        const policy = linkPolicy(message.href);
        // Unsafe addresses and anchors open nothing; one offered while the dialog is open is dropped.
        if (policy.kind === 'new-tab' || policy.kind === 'mail')
          setAddress((current) => current ?? policy);
        return;
      }
      setFrame((previous) =>
        previous !== null && 'srcdoc' in previous && previous.srcdoc === srcdoc
          ? applyMessage(
              previous,
              message,
              inTab ? Number.POSITIVE_INFINITY : MAX_HEIGHT,
            )
          : previous,
      );
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [srcdoc, inTab]);

  // New theme, mode or contrast values go to the page without restarting it (KD-5, Flow 2).
  useEffect(() => {
    if (srcdoc === null) return;
    const send = () => sendTokens(iframeRef.current);
    const observer = new MutationObserver(send);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class'],
    });
    const contrast = window.matchMedia('(prefers-contrast: more)');
    contrast.addEventListener('change', send);
    return () => {
      observer.disconnect();
      contrast.removeEventListener('change', send);
    };
  }, [srcdoc]);

  const failure =
    shown === null
      ? null
      : 'buildError' in shown
        ? { before: true, text: shown.buildError }
        : shown.error === null
          ? null
          : { before: shown.height === null, text: shown.error };
  const failedBefore = failure?.before === true;
  const failedText = failure?.text ?? null;

  // Once per document, without the text: the page can send any number of errors with any content.
  const failed = failure !== null;
  useEffect(() => {
    if (!failed) return;
    logger.error('inline-vis: page error', {
      stage: failedBefore ? 'before-render' : 'after-render',
    });
  }, [failed, failedBefore]);

  // Once per block and stage, with the first text: the page can send any number of different errors.
  const announcedStages = useRef(new Set<boolean>());
  useEffect(() => {
    if (failedText === null || announcedStages.current.has(failedBefore))
      return;
    announcedStages.current.add(failedBefore);
    if (failedBefore) announcer.getState().announce('chat.inlineVis.failed');
    else
      announcer
        .getState()
        .announce('chat.inlineVis.failedAfter', { text: failedText });
  }, [failedBefore, failedText, announcer]);

  const height = shown !== null && 'srcdoc' in shown ? shown.height : null;
  const preparing = !failedBefore && height === null;
  const [captionRef, captionHeight] = useCaptionHeight(inTab && !preparing);
  const name = title === null ? t('untitled') : t('named', { title });

  return (
    <div className={cn('aui-inline-vis group/vis', !inTab && 'my-3')}>
      {preparing && <StatusLine />}
      {failedBefore && (
        <div className="flex h-20 items-start gap-2 rounded-lg border p-3">
          <CircleXIcon
            aria-hidden
            className="text-destructive size-4 shrink-0"
          />
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-sm leading-5">{t('failed')}</p>
            <p className="text-muted-foreground line-clamp-3 font-mono text-xs leading-4 break-all">
              {failure?.text}
            </p>
          </div>
        </div>
      )}
      {srcdoc !== null && !failedBefore && (
        <iframe
          ref={iframeRef}
          title={name}
          sandbox={FRAME_SANDBOX}
          srcDoc={srcdoc}
          onLoad={(event) => sendTokens(event.currentTarget)}
          style={{
            // In its tab the frame runs to the bottom of the body, less the caption row (FW-05); elsewhere the
            // page's own height within 70 % of the window.
            height:
              height === null
                ? 0
                : inTab
                  ? tabFrameHeight(captionHeight)
                  : height,
          }}
          className={cn(
            'block w-full border-0 bg-transparent',
            inTab ? 'min-h-20' : 'max-h-[70vh]',
            height === null && 'invisible',
            shown !== null &&
              'settled' in shown &&
              shown.settled &&
              'transition-[height] duration-(--duration-fast)',
          )}
        />
      )}
      {!preparing && (
        <>
          {failure !== null && !failure.before && (
            <p className="mt-1 flex items-start gap-1.5 text-xs leading-4">
              <CircleXIcon
                aria-hidden
                className="text-destructive size-3.5 shrink-0"
              />
              <span className="line-clamp-3 min-w-0 break-all">
                {t('failedAfter', { text: failure.text })}
              </span>
            </p>
          )}
          <div
            ref={captionRef}
            className="mt-1 flex min-w-0 items-center justify-between gap-2"
          >
            <span
              title={title ?? undefined}
              className="text-muted-foreground min-w-0 flex-1 truncate text-xs leading-4"
            >
              {title ?? t('untitled')}
            </span>
            {openInPanel !== null && offsets !== null && (
              // In the Tab order always; shown under hover, focus inside the block and a coarse pointer, its room kept.
              <Button
                variant="ghost"
                size="sm"
                aria-label={
                  title === null
                    ? t('openUntitledInPanel')
                    : t('openNamedInPanel', { title })
                }
                className="shrink-0 opacity-0 group-focus-within/vis:opacity-100 group-hover/vis:opacity-100 touch:opacity-100"
                onClick={(event) =>
                  openInPanel(
                    { ...offsets, name: title ?? t('untitled') },
                    event.currentTarget,
                  )
                }
              >
                <PanelRightOpenIcon aria-hidden />
                {t('openInPanel')}
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={codeShown}
              aria-controls={codeId}
              className="aria-pressed:bg-muted shrink-0"
              onClick={() => setCodeShown((current) => !current)}
            >
              <CodeXmlIcon aria-hidden />
              {t(codeShown ? 'hideCode' : 'showCode')}
            </Button>
          </div>
          <div
            id={codeId}
            inert={!codeShown}
            className={cn(
              'grid transition-[grid-template-rows] duration-(--duration-fast)',
              codeShown ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
            )}
          >
            <div className="min-h-0 overflow-hidden">
              <PlainCodeBlock {...codeBlock} language={INLINE_VIS_LANGUAGE} />
            </div>
          </div>
        </>
      )}
      <ConfirmDialog
        open={address !== null}
        onOpenChange={(open) => {
          if (!open) setAddress(null);
        }}
        title={t('confirmTitle')}
        body={t('confirmText')}
        address={address?.href}
        confirmLabel={t('open')}
        confirmVariant="default"
        returnFocus={iframeRef}
        logEvent="inline-vis: open address"
        // Synchronous up to here: the new tab opens in the click and the browser does not block it.
        onConfirm={async () => {
          if (address !== null) openAddress(address);
        }}
      />
    </div>
  );
}

function sendTokens(iframe: HTMLIFrameElement | null) {
  const message: TokensMessage = { type: 'tokens', ...readThemeTokens() };
  iframe?.contentWindow?.postMessage(message, '*');
}

/**
 * The `inline-vis` fragment (design-inline-vis.md, KD-1, KD-2). Closed and non-empty — the visualization block; still
 * written while the text is revealed — the status line; cut off or empty — the ordinary code block.
 */
const InlineVisualization: FC<SyntaxHighlighterProps> = ({
  node,
  components,
  code,
}) => {
  const partText = useAuiState((s) =>
    s.part.type === 'text' ? s.part.text : '',
  );
  const running = INTERNAL.useSmoothStatus(
    (status) => status.type === 'running',
  );
  const start = node?.position?.start.offset;
  const end = node?.position?.end.offset;
  const closed =
    start !== undefined &&
    end !== undefined &&
    isClosedFence(partText.slice(start, end));
  const writing = !closed && running;

  if (!writing && (!closed || code.trim() === '')) {
    return (
      <PlainCodeBlock
        node={node}
        components={components}
        code={code}
        language={INLINE_VIS_LANGUAGE}
      />
    );
  }
  return (
    <VisualizationBlock
      node={node}
      components={components}
      code={code}
      title={fenceTitle(node)}
      writing={writing}
      offsets={start === undefined || end === undefined ? null : { start, end }}
    />
  );
};

/** The fragment draws its own header, or the ordinary code block's. */
const NoCodeHeader: FC<CodeHeaderProps> = () => null;

/**
 * The languages the reply's text draws itself: the feed, the agent report and the notepad document (KD-1) — the
 * visualization page and the visual report of the `present` tool's data.
 */
export const visualizationLanguages = {
  [INLINE_VIS_LANGUAGE]: {
    CodeHeader: NoCodeHeader,
    SyntaxHighlighter: InlineVisualization,
  },
  [REPORT_FENCE_LANGUAGE]: {
    CodeHeader: NoCodeHeader,
    SyntaxHighlighter: ReportFence,
  },
} satisfies NonNullable<MarkdownTextPrimitiveProps['componentsByLanguage']>;
