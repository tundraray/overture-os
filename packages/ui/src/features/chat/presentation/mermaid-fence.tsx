'use client';

import type { SyntaxHighlighterProps } from '@assistant-ui/react-markdown';
import type { FC } from 'react';
import { useTranslations } from 'use-intl';

import { FenceCaption } from '../../../fence-caption';
import { fenceTitle } from '../../../visualization-fence';
import { PlainCodeBlock } from '../content/markdown-text';
import { useFenceInText } from '../content/use-fence-in-text';

import { DiagramDrawing, useDiagramDrawing } from './presentation-diagram';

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
      <FenceCaption label={label}>
        <PlainCodeBlock {...props} />
      </FenceCaption>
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
