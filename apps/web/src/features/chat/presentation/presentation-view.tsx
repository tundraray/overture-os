'use client';

import { GenerativeUIRender, type GenerativeUISpec } from '@assistant-ui/react';
import type { PresentArgs } from '@overture-os/contracts';
import { useFormatter, useTranslations } from 'next-intl';
import type { PropsWithChildren } from 'react';

import {
  SEARCH_MARK_CLASS,
  useCallMarkProps,
} from '@/features/chat/feed/search-target';
import { cn } from '@/lib/utils';
import { PresentationChart } from './presentation-chart';

type Leaf = Exclude<PresentArgs['blocks'][number], { kind: 'card' }>;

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

const tone = {
  neutral: 'text-foreground',
  pending: 'text-muted-foreground',
  running: 'text-info',
  success: 'text-success',
  warning: 'text-warning',
  error: 'text-destructive',
};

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
                    tone[item.status ?? 'neutral'],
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
              <span className={cn('shrink-0 text-xs', tone[item.status])}>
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
            className="mt-1 h-2 w-full accent-primary"
            value={block.completed}
            max={block.total}
            aria-label={block.label}
          />
        </div>
      );
    case 'table':
      return (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr>
                {block.columns.map((column, i) => (
                  <th key={i} scope="col" className="p-2 font-medium">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, i) => (
                <tr key={i} className="border-border border-t">
                  {row.map((cell, j) => (
                    <td key={j} className="p-2 align-top break-words">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'chart':
      return <PresentationChart chart={block} />;
    case 'diagram':
      return (
        <figure className="min-w-0">
          <figcaption className="font-medium">{block.title}</figcaption>
          <p className="text-muted-foreground break-words">
            {block.description}
          </p>
          <details className="mt-2 text-xs">
            <summary className="focus-inset cursor-pointer">
              {t('diagramSource')}
            </summary>
            <pre className="bg-muted mt-1 overflow-x-auto rounded-md p-2">
              {block.source}
            </pre>
          </details>
        </figure>
      );
  }
}

const COMPONENTS = { Report, Card, Leaf: LeafView };

export function PresentationView({
  spec,
  callId,
}: {
  spec: GenerativeUISpec;
  callId: string;
}) {
  const mark = useCallMarkProps(callId);
  const t = useTranslations('chat.presentation');
  return (
    <div {...mark} className={cn('min-w-0', SEARCH_MARK_CLASS)}>
      <GenerativeUIRender spec={spec} components={COMPONENTS} />
      <details className="text-muted-foreground text-xs">
        <summary className="focus-inset cursor-pointer">{t('details')}</summary>
        <pre className="bg-muted mt-1 overflow-x-auto rounded-md p-2">
          {JSON.stringify(spec, null, 2)}
        </pre>
      </details>
    </div>
  );
}
