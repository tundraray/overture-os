'use client';

import { preprocessMath } from '@overture-os/ui';

import { TextMessagePartProvider } from '@assistant-ui/react';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { MarkdownText } from '@/features/chat/content/markdown-text';
import { sourceKeyOf, type FeedSource } from '@/lib/shell/feed-source';
import { readEntry } from '@/features/chat/feed/read-entry';
import { useShellServices } from '@/lib/shell/shell-services';
import type { ThreadsApiClient } from '@/features/chat/threads-api-client';
import { TabState } from '@/components/tab-state';
import { useResource, type Resource } from '@/hooks/use-resource';
import {
  VisualizationPlaceContext,
  visualizationLanguages,
} from './inline-visualization';

/** Where a visualization block stands: its feed's source, the answer's `seq` and the block's offsets in its text. */
export type VisualizationKey = {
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
  if (read?.entry.kind !== 'model_answer') return null;
  // The offsets count in the text the answer's markdown was parsed from.
  const block = preprocessMath(read.entry.content.text).slice(start, end);
  return block.trimStart().startsWith('```') ? block : null;
}

/** The block's text, read once: the answer does not change after it is written (Contract Definitions, «Читается снова»). */
function useVisualizationBlock(key: VisualizationKey): Resource<string | null> {
  const { source, seq, start, end } = key;
  const { apiClient } = useShellServices();
  return useResource(
    () => readBlock(apiClient, key),
    `${sourceKeyOf(source)}|${seq}|${start}|${end}`,
    'chat',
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
    <TabState resource={block} gone="other" onClose={onClose}>
      {(text) => (
        <VisualizationPlaceContext value={{ kind: 'tab' }}>
          <TabBodyHeight>
            <TextMessagePartProvider text={text}>
              <MarkdownText componentsByLanguage={visualizationLanguages} />
            </TextMessagePartProvider>
          </TabBodyHeight>
        </VisualizationPlaceContext>
      )}
    </TabState>
  );
}

/**
 * Sets `--vis-tab-height` to the inner height of the tab body around it, kept in step with the body's size, so the
 * block's frame can run to the body's bottom however deep the Markdown nests it.
 */
function TabBodyHeight({ children }: { children: ReactNode }) {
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
    <div ref={ref} className="[&_.aui-md>*:first-child]:mt-0">
      {children}
    </div>
  );
}
