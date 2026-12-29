'use client';
import { useRef, useLayoutEffect, type ReactNode } from 'react';
import { TextMessagePartProvider } from '@assistant-ui/react';
import {
  readEntry,
  sourceKeyOf,
  type FeedSource,
  type ThreadsApiClient,
} from '@overture-os/client';
import { isNotFound } from '../../../admin-errors';
import { useReadErrors } from '../../../read-errors';
import { TabState } from '../../../tab-state';
import { useResource, type Resource } from '../../../use-resource';
import { useShellServices } from '../../../lib/shell/shell-services';
import {
  VisualizationPlaceContext,
  visualizationLanguages,
} from './inline-visualization';
import { MarkdownText, preprocessMath } from '../content/markdown-text';
import type { HistoryEntry } from '@overture-os/contracts';

/** The visualization block at these offsets of an answer, its fence included; null when none stands there. */
function visualizationText(
  entry: HistoryEntry | undefined,
  start: number,
  end: number,
) {
  if (entry?.kind !== 'model_answer') return null;
  const block = preprocessMath(entry.content.text).slice(start, end);
  return /^ {0,3}(?:`{3,}|~{3,})inline-vis\b/m.test(block) ? block : null;
}

/**
 * Sets `--vis-tab-height` to the inner height of the tab body around it, kept in step with the body's size, so the
 * block's frame can run to the body's bottom however deep the Markdown nests it.
 */
function VisualizationTabBody({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    const body = box?.closest<HTMLElement>('[data-slot="tabs-content"]');
    if (box == null || body == null) return;
    const measure = (): void => {
      const style = getComputedStyle(body);
      const inner =
        body.clientHeight -
        Number.parseFloat(style.paddingTop) -
        Number.parseFloat(style.paddingBottom);
      box.style.setProperty('--vis-tab-height', `${inner}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, []);
  return (
    <VisualizationPlaceContext value={{ kind: 'tab' }}>
      <div ref={ref} className="[&_.aui-md>*:first-child]:mt-0">
        {children}
      </div>
    </VisualizationPlaceContext>
  );
}

/** Where a visualization block stands: its feed's source, the answer's `seq` and the block's offsets in its text. */
type VisualizationKey = {
  source: FeedSource;
  seq: number;
  start: number;
  end: number;
};

/** The block's text — its fence included — from its answer (feed-widgets KD-4); null when no such block stands there. */
async function readBlock(
  api: ThreadsApiClient,
  { source, seq, start, end }: VisualizationKey,
): Promise<string | null> {
  const read = await readEntry(api, { source, seq });
  return visualizationText(read?.entry, start, end);
}

/** The block's text, read once: the answer does not change after it is written (Contract Definitions, «Читается снова»). */
function useVisualizationBlock(key: VisualizationKey): Resource<string | null> {
  const { source, seq, start, end } = key;
  const { apiClient } = useShellServices();
  return useResource(
    () => readBlock(apiClient, key),
    `${sourceKeyOf(source)}|${seq}|${start}|${end}`,
    'chat',
    useReadErrors(),
  );
}

/** FW-05: the block on the whole body of its tab, drawn by the same Markdown as in the answer, with FW-03 states. */
export function VisualizationTab({
  visualization,
  onClose,
}: {
  visualization: VisualizationKey;
  onClose: () => void;
}) {
  const block = useVisualizationBlock(visualization);
  return (
    <TabState
      resource={block}
      isNotFound={isNotFound}
      gone="other"
      onClose={onClose}
    >
      {(text) => (
        <VisualizationTabBody>
          <TextMessagePartProvider text={text}>
            <MarkdownText componentsByLanguage={visualizationLanguages} />
          </TextMessagePartProvider>
        </VisualizationTabBody>
      )}
    </TabState>
  );
}
