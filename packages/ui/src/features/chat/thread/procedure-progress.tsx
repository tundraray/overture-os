'use client';

import { ArrowUpRightIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';

import type { ProcedureCallView } from '@overture-os/contracts';

import { SEARCH_MARK_CLASS } from '../../../search-result';
import { StatusGlyph } from '../../../status-glyph';
import { OUTCOME_LOOK } from '../../../tool-outcome';
import { cn } from '../../../utils';
import { useOpenAgent } from '../feed/feed-context';
import { useCallMarkProps } from '../feed/search-target';

type Operation = ProcedureCallView['operations'][number];

const LOOK = {
  pending: OUTCOME_LOOK.empty,
  not_run: OUTCOME_LOOK.empty,
  running: OUTCOME_LOOK.running,
  completed: OUTCOME_LOOK.success,
  failed: OUTCOME_LOOK.tool_error,
  stopped: OUTCOME_LOOK.interrupted,
};

/** The step's arrow: opens the chat of the agent the step started. */
function OpenStepAgent({ agentId, name }: { agentId: string; name: string }) {
  const t = useTranslations('chat.tool.procedure');
  const openAgent = useOpenAgent();
  return (
    <button
      type="button"
      aria-label={t('openAgent', { name })}
      onClick={(event) => openAgent({ agentId, name }, event.currentTarget)}
      className="focus-inset text-muted-foreground hover:text-foreground shrink-0 rounded-sm"
    >
      <ArrowUpRightIcon aria-hidden className="size-3.5" />
    </button>
  );
}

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
      <div className="min-w-0 flex-1 text-caption">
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
        <OpenStepAgent agentId={child} name={operation.title} />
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
