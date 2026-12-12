import { useAuiState } from '@assistant-ui/react';
import type { SyntaxHighlighterProps } from '@assistant-ui/react-markdown';
import { useMemo } from 'react';

import { preprocessMath } from '@/features/chat/content/markdown-text';
import { isClosedFence } from './fence';

/**
 * Where a fragment stands in its message part: its offsets in the text the markdown was parsed from, and whether it
 * already ends with its closing fence line (design-inline-vis.md, KD-2) — a fragment still being written is not.
 */
export function useFenceInText(node: SyntaxHighlighterProps['node']): {
  closed: boolean;
  offsets: { start: number; end: number } | null;
} {
  const partText = useAuiState((s) =>
    s.part.type === 'text' ? s.part.text : '',
  );
  const parsedText = useMemo(() => preprocessMath(partText), [partText]);
  const start = node?.position?.start.offset;
  const end = node?.position?.end.offset;
  if (start === undefined || end === undefined)
    return { closed: false, offsets: null };
  return {
    closed: isClosedFence(parsedText.slice(start, end)),
    offsets: { start, end },
  };
}
