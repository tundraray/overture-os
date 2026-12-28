'use client';
import { useRef, useLayoutEffect, type ReactNode } from 'react';
import { VisualizationPlaceContext } from './inline-visualization';
import { preprocessMath } from './markdown-text';
import type { HistoryEntry } from '@overture-os/contracts';

export function visualizationText(
  entry: HistoryEntry | undefined,
  start: number,
  end: number,
) {
  if (entry?.kind !== 'model_answer') return null;
  const block = preprocessMath(entry.content.text).slice(start, end);
  return /^ {0,3}(?:`{3,}|~{3,})inline-vis\b/m.test(block) ? block : null;
}

/**
 * Sets `--vis-tab-height` to the inner height of the tab body around it, kept in step with the body's size, so the
 * block's frame can run to the body's bottom however deep the Markdown nests it.
 */
export function VisualizationTabBody({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    const body = box?.closest<HTMLElement>('[data-slot="tabs-content"]');
    if (box == null || body == null) return;
    const measure = (): void => {
      const style = getComputedStyle(body);
      const inner =
        body.clientHeight -
        Number.parseFloat(style.paddingTop) -
        Number.parseFloat(style.paddingBottom);
      box.style.setProperty('--vis-tab-height', `${inner}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, []);
  return (
    <VisualizationPlaceContext value={{ kind: 'tab' }}>
      <div ref={ref} className="[&_.aui-md>*:first-child]:mt-0">
        {children}
      </div>
    </VisualizationPlaceContext>
  );
}
