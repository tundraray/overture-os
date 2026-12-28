import { useContext } from 'react';
import { type PanelTab, tabKey, threadRefusal } from '@overture-os/client';
import {
  AnswerLinkContext,
  InlineVisualization,
  MarkdownAnswer,
  TabState,
  useResource,
  VisualizationTabBody,
  visualizationLanguage,
  visualizationText,
  type SyntaxHighlighterProps,
} from '@overture-os/ui';
import { CodeHeader } from './copy-text';

export type VisualizationTab = Extract<PanelTab, { kind: 'visualization' }>;
export type OpenVisualizationTab = (
  tab: VisualizationTab,
  opener: HTMLElement,
) => void;
export type OpenThreadById = (
  id: string,
  target?: { seq: number },
) => Promise<void>;

export async function followAnswerLink(
  href: string,
  threadId: string,
  openThread: OpenThreadById,
) {
  const target = await window.desktop.openAnswerLink(href, threadId);
  if (target)
    await openThread(
      target.threadId,
      target.seq === undefined ? undefined : { seq: target.seq },
    );
}

function DesktopVisualization(props: SyntaxHighlighterProps) {
  const open = useContext(AnswerLinkContext);
  if (!open)
    throw new Error('Visualization requires the conversation link handler.');
  return (
    <InlineVisualization
      {...props}
      frameUrl="./visualization-frame.html"
      openAddress={(address) => open(address.href)}
    />
  );
}
export const desktopVisualizationLanguage =
  visualizationLanguage(DesktopVisualization);

export function PanelVisualization({
  tab,
  onClose,
  openThread,
}: {
  tab: VisualizationTab;
  onClose: () => void;
  openThread: OpenThreadById;
}) {
  const source = tab.source;
  const block = useResource(
    async () => {
      if (source.kind !== 'thread') return null;
      const { entries } = await window.desktop.getConversation(
        source.threadId,
        { afterSeq: tab.seq - 1 },
      );
      return visualizationText(
        entries.find((row) => row.seq === tab.seq),
        tab.start,
        tab.end,
      );
    },
    tabKey(tab),
    'visualization',
  );
  return (
    <TabState
      resource={block}
      gone="other"
      isNotFound={(error) => threadRefusal(error)?.code === 'THREAD_NOT_FOUND'}
      onClose={onClose}
    >
      {(text) => (
        <AnswerLinkContext
          value={(href) => {
            if (source.kind === 'thread')
              return followAnswerLink(href, source.threadId, openThread);
          }}
        >
          <VisualizationTabBody>
            <MarkdownAnswer
              text={text}
              running={false}
              CodeHeader={CodeHeader}
              componentsByLanguage={desktopVisualizationLanguage}
            />
          </VisualizationTabBody>
        </AnswerLinkContext>
      )}
    </TabState>
  );
}
