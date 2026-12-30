'use client';

import { useAui, type QuoteInfo } from '@assistant-ui/react';
import { createContext } from 'react';

import { useLogger } from '../../../app-platform';
import { focusShellTarget, shellTargetElement } from '../../../focus';
import { useComposerFocusTarget } from '../../../lib/shell/beside-tab';
import { useShellServices } from '../../../lib/shell/shell-services';

/**
 * What a feed puts into its field without sending. `quote` puts a quote over it (SQ-02): a given quote replaces the
 * field's; then the selection goes, focus goes into the field and MC-1 is announced. Without a quote only the second
 * half runs — the selection panel's quote is set by the library. `text` puts text into it (mcp-app-frame.md, «Текст
 * из виджета»): an empty field gets the text, a filled one gets it on a new line after what was typed; focus goes into
 * the field with the caret at the end.
 */
type ComposerPlacement = {
  quote: (quote?: QuoteInfo) => void;
  text: (text: string) => void;
};

/**
 * Null in a feed without a field (composer-context KD-3): no selection panel, no "Quote", no text from a widget there.
 */
export const ComposerPlacementContext = createContext<ComposerPlacement | null>(
  null,
);

/** `ComposerPlacement` of this thread's composer and its focus target. */
export function useThreadComposerPlacement(): ComposerPlacement {
  const aui = useAui();
  const { announcer } = useShellServices();
  const target = useComposerFocusTarget();
  const logger = useLogger();
  return {
    quote: (quote) => {
      if (quote !== undefined) {
        aui.composer.setQuote(quote);
        document.getSelection()?.removeAllRanges();
      }
      focusShellTarget(target, logger);
      announcer.getState().announce('announce.quoteInComposer');
    },
    text: (text) => {
      const typed = aui.composer.getState().text;
      const next = typed === '' ? text : `${typed}\n${text}`;
      aui.composer.setText(next);
      // After the next paint the field holds the new text.
      requestAnimationFrame(() => {
        const field = shellTargetElement(target);
        if (!(field instanceof HTMLTextAreaElement)) return;
        field.focus();
        field.setSelectionRange(next.length, next.length);
      });
    },
  };
}
