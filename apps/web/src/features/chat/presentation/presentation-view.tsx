'use client';

import { GenerativeUIRender, type GenerativeUISpec } from '@assistant-ui/react';
import type { PresentBlock } from '@overture-os/contracts';
import { useFormatter, useTranslations } from 'next-intl';
import type { PropsWithChildren } from 'react';

import {
  SEARCH_MARK_CLASS,
  useCallMarkProps,
} from '@/features/chat/feed/search-target';
import { cn } from '@/lib/utils';
import { PresentationChart } from './presentation-chart';
import { PresentationDiagram } from './presentation-diagram';
import { PresentationHeatmap } from './presentation-heatmap';
import { PresentationTable } from './presentation-table';
import { PresentationTimeline } from './presentation-timeline';
import { STATUS_TONE } from './presentation-tone';

type Leaf = Exclude<PresentBlock, { kind: 'section' }>;

function Report({ title, children }: PropsWithChildren<{ title?: string }>) {
  return (
    <section className="my-2 flex min-w-0 flex-col gap-3">
      {title && <h3 className="text-base font-medium break-words">{title}</h3>}
      {children}
    </section>
  );
}

function Card({ title, children }: PropsWithChildren<{ title?: string }>) {
  return (
    <section className="border-border flex min-w-0 flex-col gap-3 rounded-lg border p-3">
      {title && <h4 className="font-medium break-words">{title}</h4>}
      {children}
    </section>
  );
}

function LeafView({ block }: { block: Leaf }) {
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
              <dt className="text-muted-foreground text-xs break-words">
                {item.label}
              </dt>
              <dd className="text-xl font-medium break-words tabular-nums">
                {item.value}
              </dd>
              {item.detail && (
                <dd
                  className={cn(
                    'text-xs break-words',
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
                  <p className="text-muted-foreground text-xs break-words">
                    {item.detail}
                  </p>
                )}
              </div>
              <span
                className={cn('shrink-0 text-xs', STATUS_TONE[item.status])}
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
          <div className="flex justify-between gap-2 text-xs">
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
      <details className="text-muted-foreground text-xs">
        <summary className="focus-inset cursor-pointer">{t('details')}</summary>
        <pre className="bg-muted mt-1 overflow-x-auto rounded-md p-2">
          {JSON.stringify(spec, null, 2)}
        </pre>
      </details>
    </>
  );
}

/** The report of a `present` call at its place in the feed, found and marked by conversation search as the call. */
export function PresentationView({
  spec,
  callId,
}: {
  spec: GenerativeUISpec;
  callId: string;
}) {
  const mark = useCallMarkProps(callId);
  return (
    <div {...mark} className={cn('min-w-0', SEARCH_MARK_CLASS)}>
      <ReportView spec={spec} />
    </div>
  );
}
