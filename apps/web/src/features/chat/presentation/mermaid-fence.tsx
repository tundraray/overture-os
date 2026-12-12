'use client';

import type { SyntaxHighlighterProps } from '@assistant-ui/react-markdown';
import { useTranslations } from 'next-intl';
import type { FC } from 'react';

import { FenceCaption } from '@/features/chat/content/fence-caption';
import { PlainCodeBlock } from '@/features/chat/content/markdown-text';
import { fenceTitle } from '@/features/chat/inline-vis/fence';
import { useFenceInText } from '@/features/chat/inline-vis/use-fence-in-text';
import { DiagramDrawing, useDiagramDrawing } from './presentation-diagram';

export const MERMAID_LANGUAGE = 'mermaid';

/** A closed, non-empty `mermaid` fragment drawn: the picture across the column, the caption row with "Show code". */
function DrawnDiagram(props: SyntaxHighlighterProps) {
  const t = useTranslations('chat.diagram');
  const svg = useDiagramDrawing(props.code);
  // Until Mermaid has drawn it, and when it refused the source, the fragment stays the ordinary code block.
  if (typeof svg !== 'string') return <PlainCodeBlock {...props} />;
  const title = fenceTitle(props.node);
  const label = title ?? t('untitled');
  return (
    <div className="my-4 first:mt-0 last:mb-0">
      <DiagramDrawing
        svg={svg}
        label={title === null ? label : t('named', { title })}
      />
      <FenceCaption label={label} {...props} />
    </div>
  );
}

/**
 * The `mermaid` fragment of a reply, an agent report or a notepad document (foundations, code, formulas and diagrams
 * in an answer): drawn once its closing fence has arrived; still written, cut off or empty — the ordinary code block.
 */
export const MermaidFence: FC<SyntaxHighlighterProps> = (props) => {
  const { closed } = useFenceInText(props.node);
  return closed && props.code.trim() !== '' ? (
    <DrawnDiagram {...props} />
  ) : (
    <PlainCodeBlock {...props} />
  );
};
