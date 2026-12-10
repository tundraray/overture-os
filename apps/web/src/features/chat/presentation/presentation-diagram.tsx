'use client';

import type { PresentArgs } from '@overture-os/contracts';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';

import { logger } from '@/lib/logger';

type Diagram = Extract<
  Exclude<PresentArgs['blocks'][number], { kind: 'card' }>,
  { kind: 'diagram' }
>;

/**
 * The theme's tokens in place of Mermaid's palette: the drawing follows the current theme, and a theme switch,
 * without a new render. Mermaid scopes these rules to the diagram's id after its own, so they win.
 */
const THEME_CSS = `
  .node rect, .node polygon, .node circle, .node ellipse, .node path, .actor, .labelBox {
    fill: var(--card); stroke: var(--border);
  }
  .cluster rect, .note { fill: var(--muted); stroke: var(--border); }
  .flowchart-link, .edgePath .path, .messageLine0, .messageLine1, .actor-line, .loopLine {
    stroke: var(--muted-foreground);
  }
  marker path, .arrowheadPath, #arrowhead path, .sequenceNumber {
    fill: var(--muted-foreground); stroke: var(--muted-foreground);
  }
  text, tspan, .nodeLabel, .edgeLabel, .messageText, .labelText, .loopText, .noteText {
    fill: var(--foreground); color: var(--foreground);
  }
  .edgeLabel rect, .labelBkg { fill: var(--background); background-color: var(--background); }
`;

/** The drawing of one source: its SVG, or `null` when Mermaid refused it. */
interface Drawing {
  source: string;
  svg: string | null;
}

/**
 * A `diagram` block: the title, the drawing, the text alternative and the source. Mermaid loads on first use and
 * runs in `strict` security without HTML labels; the contract already admits only a plain flowchart or sequence
 * diagram without links, styles or directives.
 */
export function PresentationDiagram({ diagram }: { diagram: Diagram }) {
  const t = useTranslations('chat.presentation');
  const id = `diagram-${useId().replace(/[^a-zA-Z0-9-]/g, '')}`;
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  const { source } = diagram;

  useEffect(() => {
    let current = true;
    void (async () => {
      const { default: mermaid } = await import('mermaid');
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        htmlLabels: false,
        suppressErrorRendering: true,
        // Classic look: no gradient outline and drop shadow of the default look, only the theme's tokens.
        look: 'classic',
        theme: 'base',
        fontFamily: getComputedStyle(document.body).fontFamily,
        themeCSS: THEME_CSS,
      });
      try {
        const { svg } = await mermaid.render(id, source);
        if (current) setDrawing({ source, svg });
      } catch (error) {
        logger.warn('chat report: diagram not drawn', {
          diagramId: id,
          sourceChars: source.length,
          error: error instanceof Error ? error.message : String(error),
        });
        if (current) setDrawing({ source, svg: null });
      }
    })();
    return () => {
      current = false;
    };
  }, [id, source]);

  const shown = drawing?.source === source ? drawing : null;
  return (
    <figure className="min-w-0">
      <figcaption className="font-medium">{diagram.title}</figcaption>
      {shown?.svg && (
        <div
          role="img"
          aria-label={diagram.description}
          className="mt-2 overflow-x-auto [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-w-full"
          // Mermaid's own output in strict security: sanitized SVG without scripts, links or HTML labels.
          dangerouslySetInnerHTML={{ __html: shown.svg }}
        />
      )}
      {shown?.svg === null && (
        <p className="text-muted-foreground mt-2 text-xs">
          {t('diagramFailed')}
        </p>
      )}
      <p className="text-muted-foreground mt-2 break-words">
        {diagram.description}
      </p>
      <details className="mt-2 text-xs">
        <summary className="focus-inset cursor-pointer">
          {t('diagramSource')}
        </summary>
        <pre className="bg-muted mt-1 overflow-x-auto rounded-md p-2">
          {source}
        </pre>
      </details>
    </figure>
  );
}
