'use client';

import {
  InlineVisualization,
  visualizationLanguage,
  NoCodeHeader,
  MERMAID_LANGUAGE,
} from '@overture-os/ui';
import { REPORT_FENCE_LANGUAGE } from '@overture-os/contracts';
import type { SyntaxHighlighterProps } from '@assistant-ui/react-markdown';
import { useShellServices } from '@/lib/shell/shell-services';
import { logger } from '@/lib/logger';
import { followAddress } from '@/features/chat/content/address-confirm';
import { ReportFence } from '@/features/chat/presentation/report-fence';
import { MermaidFence } from '@/features/chat/presentation/mermaid-fence';

function WebVisualization(props: SyntaxHighlighterProps) {
  const { announcer } = useShellServices();
  return (
    <InlineVisualization
      {...props}
      openAddress={(address) => followAddress(address, 'inline-vis')}
      onFailure={(before, text) => {
        logger.error('inline-vis: page error', {
          stage: before ? 'before-render' : 'after-render',
        });
        if (before) announcer.getState().announce('chat.inlineVis.failed');
        else
          announcer.getState().announce('chat.inlineVis.failedAfter', { text });
      }}
    />
  );
}

export const visualizationLanguages = {
  ...visualizationLanguage(WebVisualization),
  [REPORT_FENCE_LANGUAGE]: {
    CodeHeader: NoCodeHeader,
    SyntaxHighlighter: ReportFence,
  },
  [MERMAID_LANGUAGE]: {
    CodeHeader: NoCodeHeader,
    SyntaxHighlighter: MermaidFence,
  },
};
