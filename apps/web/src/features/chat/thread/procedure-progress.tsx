'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ArrowUpRightIcon } from 'lucide-react';
import type { ProcedureCallView } from '@overture-os/contracts';
import { StatusGlyph } from '@/components/agent-status';
import { agentPath } from '@/lib/shell-route';
import { cn } from '@/lib/utils';
import {
  SEARCH_MARK_CLASS,
  useCallMarkProps,
} from '@/features/chat/feed/search-target';
import { OUTCOME_LOOK } from './tool-call-outcome';

type Operation = ProcedureCallView['operations'][number];

const LOOK = {
  pending: OUTCOME_LOOK.empty,
  not_run: OUTCOME_LOOK.empty,
  running: OUTCOME_LOOK.running,
  completed: OUTCOME_LOOK.success,
  failed: OUTCOME_LOOK.tool_error,
  stopped: OUTCOME_LOOK.interrupted,
};

function OperationRow({ operation }: { operation: Operation }) {
  const t = useTranslations('chat.tool.procedure');
  const callId = 'callId' in operation ? operation.callId : '';
  const mark = useCallMarkProps(callId);
  const look = LOOK[operation.status];
  const child = 'childTaskId' in operation ? operation.childTaskId : undefined;
  return (
    <li
      {...(callId === '' ? {} : mark)}
      className={cn(
        'flex min-w-0 items-start gap-2 rounded-sm py-1',
        SEARCH_MARK_CLASS,
      )}
    >
      <span className={cn('mt-0.5 shrink-0', look.tone)}>
        <StatusGlyph
          Icon={look.Icon}
          spinning={operation.status === 'running'}
        />
      </span>
      <div className="min-w-0 flex-1 text-xs leading-4">
        <p className="text-foreground break-words">{operation.title}</p>
        <p className="text-muted-foreground">
          {t(`kind.${operation.kind}`)} {' · '}
          {t(`status.${operation.status}`)}
        </p>
        {'reason' in operation && (
          <p className="text-muted-foreground break-words">
            {operation.reason}
          </p>
        )}
      </div>
      {child !== undefined && (
        <Link
          href={agentPath(child)}
          aria-label={t('openAgent', { name: operation.title })}
          className="focus-inset text-muted-foreground hover:text-foreground shrink-0 rounded-sm"
        >
          <ArrowUpRightIcon aria-hidden className="size-3.5" />
        </Link>
      )}
    </li>
  );
}

export function ProcedureProgress({
  procedure,
}: {
  procedure: ProcedureCallView;
}) {
  const t = useTranslations('chat.tool.procedure');
  return (
    <ul aria-label={t('operations')} className="divide-border divide-y">
      {procedure.operations.map((operation) => (
        <OperationRow key={operation.id} operation={operation} />
      ))}
    </ul>
  );
}
