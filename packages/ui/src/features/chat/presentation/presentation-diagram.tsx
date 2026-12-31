'use client';

import { useEffect, useId, useState, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import {
  isPlainMermaidDiagram,
  type PresentBlock,
} from '@overture-os/contracts';

import { useLogger } from '../../../app-platform';

import { withoutExternalImages } from './diagram-source';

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

/**
 * The settings a diagram's own directive or front matter may not change, at any depth: Mermaid's default list, which this
 * one replaces, and what could reach another address: the theme's styles by an `@import`, which the page's policy does
 * not stop, the fonts, whose text goes into the same styles, and HTML labels by a video or an audio.
 */
const PROTECTED_SETTINGS = [
  'secure',
  'securityLevel',
  'startOnLoad',
  'maxTextSize',
  'suppressErrorRendering',
  'maxEdges',
  'themeCSS',
  'htmlLabels',
  'fontFamily',
  'altFontFamily',
];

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
 * The drawing of a Mermaid source: `undefined` while Mermaid loads and draws, the SVG, or `null` when it refused the
 * source. Mermaid loads on first use and runs in `strict` security without HTML labels, in the theme's tokens.
 */
export function useDiagramDrawing(source: string): string | null | undefined {
  const id = `diagram-${useId().replaceAll(/[^a-zA-Z0-9-]/g, '')}`;
  const logger = useLogger();
  const [drawing, setDrawing] = useState<Drawing | null>(null);

  useEffect(() => {
    let current = true;

    void (async () => {
      // A Mermaid chunk that fails to load is a refused drawing too, so its block shows why instead of staying empty.
      try {
        const { default: mermaid } = await import('mermaid');

        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          secure: PROTECTED_SETTINGS,
          htmlLabels: false,
          suppressErrorRendering: true,
          // Classic look: no gradient outline and drop shadow of the default look, only the theme's tokens.
          look: 'classic',
          theme: 'base',
          fontFamily: getComputedStyle(document.body).fontFamily,
          themeCSS: THEME_CSS,
        });

        const { svg } = await mermaid.render(id, withoutExternalImages(source));
        if (current) setDrawing({ source, svg });
      } catch (error) {
        logger.warn('chat: diagram not drawn', {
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
  }, [id, logger, source]);

  return drawing?.source === source ? drawing.svg : undefined;
}

/** A drawn diagram across the column, named by its text alternative; wider than the column, it scrolls inside itself. */
export function DiagramDrawing({ svg, label }: { svg: string; label: string }) {
  return (
    <div className="overflow-x-auto">
      <div
        role="img"
        aria-label={label}
        className="[&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-w-full"
        style={{ minWidth: minWidthOf(svg) }}
        // Mermaid's own output in strict security: sanitized SVG without scripts, links or HTML labels.
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    </div>
  );
}

/**
 * A `diagram` block: the title, the drawing, the text alternative and the source. A `present` report is checked by
 * its contract; an app builds its source from data, so the source is checked here and a refused one is not drawn.
 */
export function PresentationDiagram({ diagram }: { diagram: Diagram }) {
  const t = useTranslations('chat.presentation');
  const logger = useLogger();
  const admitted = isPlainMermaidDiagram(diagram.source);
  const sourceChars = diagram.source.length;

  useEffect(() => {
    if (!admitted) logger.warn('chat: diagram refused', { sourceChars });
  }, [admitted, logger, sourceChars]);

  const failed = (
    <p className="text-muted-foreground mt-2 text-caption">
      {t('diagramFailed')}
    </p>
  );

  return (
    <figure className="min-w-0">
      <figcaption className="font-medium">{diagram.title}</figcaption>
      {admitted ? (
        <DrawnDiagram
          source={diagram.source}
          label={diagram.description}
          failed={failed}
        />
      ) : (
        failed
      )}
      <p className="text-muted-foreground mt-2 break-words">
        {diagram.description}
      </p>
      <details className="mt-2 text-caption">
        <summary className="focus-inset cursor-pointer">
          {t('diagramSource')}
        </summary>
        <pre className="bg-muted mt-1 overflow-x-auto rounded-md p-2">
          {diagram.source}
        </pre>
      </details>
    </figure>
  );
}

/** The drawing of an admitted source: nothing while it draws, `failed` when Mermaid refused it. */
function DrawnDiagram({
  source,
  label,
  failed,
}: {
  source: string;
  label: string;
  failed: ReactNode;
}) {
  const svg = useDiagramDrawing(source);
  if (svg === undefined) return null;
  if (svg === null) return failed;

  return (
    <div className="mt-2">
      <DiagramDrawing svg={svg} label={label} />
    </div>
  );
}
