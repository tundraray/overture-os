'use client';

import {
  GenerativeUIRender,
  type GenerativeUISpec,
  type ToolCallMessagePartProps,
} from '@assistant-ui/react';
import type { PropsWithChildren } from 'react';
import { useFormatter, useTranslations } from 'use-intl';

import type { PresentBlock } from '@overture-os/contracts';

import { SEARCH_MARK_CLASS } from '../../../search-result';
import { cn } from '../../../utils';
import { useCallMarkProps } from '../feed/search-target';

import { PresentationChart } from './presentation-chart';
import { PresentationDiagram } from './presentation-diagram';
import { PresentationHeatmap } from './presentation-heatmap';
import { PresentationTable } from './presentation-table';
import { PresentationTimeline } from './presentation-timeline';
import { STATUS_TONE } from './presentation-tone';

/** A block of a report that holds data: every kind but the section. */
export type Leaf = Exclude<PresentBlock, { kind: 'section' }>;

function Report({ title, children }: PropsWithChildren<{ title?: string }>) {
  return (
    <section className="text-body my-2 flex min-w-0 flex-col gap-3">
      {title && <h3 className="font-medium break-words">{title}</h3>}
      {children}
    </section>
  );
}

/** A report's group: a titled frame around its blocks. */
export function Card({
  title,
  children,
}: PropsWithChildren<{ title?: string }>) {
  return (
    <section className="border-border flex min-w-0 flex-col gap-3 rounded-lg border p-3">
      {title && <h4 className="font-medium break-words">{title}</h4>}
      {children}
    </section>
  );
}

/** One data block of a report by its kind. */
export function LeafView({ block }: { block: Leaf }) {
  const t = useTranslations('chat.presentation');
  const format = useFormatter();
  switch (block.kind) {
    case 'text':
      return <p className="break-words whitespace-pre-wrap">{block.text}</p>;
    case 'metrics':
      return (
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(100px,1fr))] gap-3">
          {block.items.map((item, i) => (
            <div key={i} className="min-w-0">
              <dt className="text-muted-foreground text-caption break-words">
                {item.label}
              </dt>
              <dd className="text-title font-medium break-words tabular-nums">
                {item.value}
              </dd>
              {item.detail && (
                <dd
                  className={cn(
                    'text-caption break-words',
                    STATUS_TONE[item.status ?? 'neutral'],
                  )}
                >
                  {item.detail}
                </dd>
              )}
            </div>
          ))}
        </dl>
      );
    case 'status_list':
      return (
        <ul className="divide-border divide-y">
          {block.items.map((item, i) => (
            <li key={i} className="flex items-start gap-2 py-1.5">
              <div className="min-w-0 flex-1">
                <p className="break-words">{item.label}</p>
                {item.detail && (
                  <p className="text-muted-foreground text-caption break-words">
                    {item.detail}
                  </p>
                )}
              </div>
              <span
                className={cn(
                  'shrink-0 text-caption',
                  STATUS_TONE[item.status],
                )}
              >
                {t(`status.${item.status}`)}
              </span>
            </li>
          ))}
        </ul>
      );
    case 'progress':
      return (
        <div>
          <div className="flex justify-between gap-2 text-caption">
            <span className="break-words">{block.label}</span>
            <span className="shrink-0 tabular-nums">
              {format.number(block.completed / block.total, {
                style: 'percent',
                maximumFractionDigits: 1,
              })}
            </span>
          </div>
          <progress
            className="bg-muted [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary [&::-moz-progress-bar]:bg-primary mt-1 h-2 w-full appearance-none overflow-hidden rounded-full"
            value={block.completed}
            max={block.total}
            aria-label={block.label}
          />
        </div>
      );
    case 'table':
      return <PresentationTable table={block} />;
    case 'chart':
      return <PresentationChart chart={block} />;
    case 'timeline':
      return <PresentationTimeline timeline={block} />;
    case 'heatmap':
      return <PresentationHeatmap heatmap={block} />;
    case 'diagram':
      return <PresentationDiagram diagram={block} />;
  }
}

const COMPONENTS = { Report, Card, Leaf: LeafView };

/** A checked report through the renderer's allowlist, with its data on request. */
export function ReportView({ spec }: { spec: GenerativeUISpec }) {
  const t = useTranslations('chat.presentation');
  return (
    <>
      <GenerativeUIRender spec={spec} components={COMPONENTS} />
      <details className="text-muted-foreground text-caption">
        <summary className="focus-inset cursor-pointer">{t('details')}</summary>
        <pre className="bg-muted mt-1 overflow-x-auto rounded-md p-2">
          {JSON.stringify(spec, null, 2)}
        </pre>
      </details>
    </>
  );
}

/**
 * The `present` record's view (generative-ui KD-5): the report whole at its call's place in the feed, found and marked
 * by conversation search as the call.
 */
export function PresentationView({
  data,
  call,
}: {
  data: GenerativeUISpec;
  call: Pick<ToolCallMessagePartProps, 'toolCallId'>;
}) {
  const mark = useCallMarkProps(call.toolCallId);
  return (
    <div {...mark} className={cn('min-w-0', SEARCH_MARK_CLASS)}>
      <ReportView spec={data} />
    </div>
  );
}
