'use client';

import type { PresentBlock } from '@overture-os/contracts';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';

import { logger } from '@/lib/logger';

type Diagram = Extract<PresentBlock, { kind: 'diagram' }>;

/**
 * The theme's tokens in place of Mermaid's palette for every admitted diagram type: the drawing follows the current
 * theme, and a theme switch, without a new render. Mermaid scopes these rules to the diagram's id; `!important`
 * outranks its own more specific per-type rules.
 */
const THEME_CSS = `
  .node rect, .node polygon, .node circle, .node ellipse, .node path, .actor, .labelBox,
  .classGroup rect, .statediagram-state rect, .stateGroup rect, .er.entityBox, .er.attributeBoxEven {
    fill: var(--card) !important; stroke: var(--border) !important;
  }
  .cluster rect, .note, .er.attributeBoxOdd, .section0, .section2 {
    fill: var(--muted) !important; stroke: var(--border) !important;
  }
  .section1, .section3 { fill: var(--background) !important; }
  .flowchart-link, .edgePath .path, .messageLine0, .messageLine1, .actor-line, .loopLine, .relation, .divider,
  .transition, .er.relationshipLine, .grid .tick line, .grid path {
    stroke: var(--muted-foreground) !important;
  }
  marker path, .arrowheadPath, #arrowhead path, .sequenceNumber, .state-start, .start-state, .end-state-inner {
    fill: var(--muted-foreground) !important; stroke: var(--muted-foreground) !important;
  }
  text, tspan, .nodeLabel, .edgeLabel, .messageText, .labelText, .loopText, .noteText, .sectionTitle,
  .taskTextOutsideLeft, .taskTextOutsideRight, .titleText, .grid .tick text {
    fill: var(--foreground) !important; color: var(--foreground) !important;
  }
  .edgeLabel rect, .edgeLabel .label rect, .labelBkg, .er.relationshipLabelBox {
    fill: var(--background) !important; background-color: var(--background) !important; opacity: 1 !important;
  }
  rect.task, rect.active0, rect.active1, rect.active2, rect.active3 {
    fill: var(--chart-1) !important; stroke: var(--chart-1) !important;
  }
  rect.done0, rect.done1, rect.done2, rect.done3 {
    fill: var(--muted-foreground) !important; stroke: var(--muted-foreground) !important;
  }
  rect.crit0, rect.crit1, rect.crit2, rect.crit3 { stroke: var(--destructive) !important; }
  .taskText, .taskText0, .taskText1, .taskText2, .taskText3 { fill: var(--background) !important; }
  .today { stroke: var(--destructive) !important; }
`;

/** The widest a diagram is kept at its natural size in a narrow column before it scrolls instead of shrinking. */
const DIAGRAM_MIN_WIDTH = 560;

/**
 * How narrow a drawing may get: its natural width up to `DIAGRAM_MIN_WIDTH`, so its text never shrinks in a narrow
 * column (the block scrolls) and a small diagram is never stretched; 0 when the SVG has no `viewBox`.
 */
function minWidthOf(svg: string): number {
  const width = Number(/viewBox="[\d.-]+ [\d.-]+ ([\d.]+)/.exec(svg)?.[1]);
  return Number.isFinite(width) ? Math.min(width, DIAGRAM_MIN_WIDTH) : 0;
}

/** The drawing of one source: its SVG, or `null` when Mermaid refused it. */
interface Drawing {
  source: string;
  svg: string | null;
}

/**
 * A `diagram` block: the title, the drawing, the text alternative and the source. Mermaid loads on first use and
 * runs in `strict` security without HTML labels; the contract already admits only a plain diagram of a supported type
 * without links, styles or directives.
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
        <div className="mt-2 overflow-x-auto">
          <div
            role="img"
            aria-label={diagram.description}
            className="[&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-w-full"
            style={{ minWidth: minWidthOf(shown.svg) }}
            // Mermaid's own output in strict security: sanitized SVG without scripts, links or HTML labels.
            dangerouslySetInnerHTML={{ __html: shown.svg }}
          />
        </div>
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
