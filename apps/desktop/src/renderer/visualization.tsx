import { useContext } from 'react';
import { useTranslations } from 'use-intl';
import { toast } from 'sonner';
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
import { useRetryOnReady } from './retry-on-ready';
import { useToastScope } from './toast-scope';

export type VisualizationTab = Extract<PanelTab, { kind: 'visualization' }>;
export type OpenThreadById = (
  id: string,
  target?: { seq: number },
) => Promise<void>;

/** Opens a link of a conversation's text: a conversation in the app, any other address outside it. */
export function useAnswerLinkOpener(openThread: OpenThreadById) {
  const t = useTranslations('chat');
  const toasterId = useToastScope();
  return async (href: string, threadId: string) => {
    try {
      const target = await window.desktop.openAnswerLink(href, threadId);
      if (target)
        await openThread(
          target.threadId,
          target.seq === undefined ? undefined : { seq: target.seq },
        );
    } catch {
      toast.error(t('linkOpenFailed'), { toasterId });
    }
  };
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
  const openLink = useAnswerLinkOpener(openThread);
  const source = tab.source;
  const block = useResource(
    async () => {
      const query = { afterSeq: tab.seq - 1 };
      const page =
        source.kind === 'agent'
          ? await window.desktop.getAgentPage(source.agentId, query)
          : await window.desktop.getConversation(source.threadId, query);
      const text = visualizationText(
        page.entries.find((row) => row.seq === tab.seq),
        tab.start,
        tab.end,
      );
      return text === null
        ? null
        : {
            text,
            threadId: 'agent' in page ? page.agent.threadId : page.thread.id,
          };
    },
    tabKey(tab),
    'visualization',
  );
  useRetryOnReady(block);
  return (
    <TabState
      resource={block}
      gone="other"
      isNotFound={(error) => threadRefusal(error)?.code === 'THREAD_NOT_FOUND'}
      onClose={onClose}
    >
      {({ text, threadId }) => (
        <AnswerLinkContext value={(href) => openLink(href, threadId)}>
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
