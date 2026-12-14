'use client';

import { useTranslations } from 'next-intl';
import type { ProcedureDefinition } from '@overture-os/contracts';
import { StateBadge } from '@/components/state-badge';

type Binding = ProcedureDefinition['completion']['outputs'][number];

function bindingText(binding: Binding): string {
  const { from } = binding;
  const source =
    from.kind === 'input' ? from.field : `${from.operationId}.${from.field}`;
  return `${binding.name} ← ${source}`;
}

/** One version's immutable definition, reused in training comparisons. */
export function ProcedureDefinitionView({
  procedure,
  mark,
}: {
  procedure: ProcedureDefinition;
  mark?: string;
}) {
  const t = useTranslations('library.procedures');
  return (
    <details className="min-w-0 text-ui">
      <summary className="focus-inset cursor-pointer rounded-sm break-words">
        <span className="font-mono">{procedure.name}</span>
        {mark !== undefined && (
          <span className="ml-1.5">
            <StateBadge variant="source">{mark}</StateBadge>
          </span>
        )}
        <span className="text-muted-foreground">
          {' · '}
          {t('operationCount', { count: procedure.operations.length })}
        </span>
      </summary>
      <p className="text-muted-foreground mt-1 break-words whitespace-pre-wrap">
        {procedure.description}
      </p>
      <dl className="border-border mt-2 ml-1 flex flex-col gap-2 border-l pl-3">
        <div>
          <dt className="text-muted-foreground text-caption">{t('inputs')}</dt>
          <dd className="break-words">
            {procedure.inputs.length === 0 && '—'}
            {procedure.inputs.map((field) => (
              <div key={field.name}>
                <span className="font-mono">{field.name}</span>
                {' · '}
                {field.type}
                {' · '}
                {field.description}
              </div>
            ))}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-caption">
            {t('operations')}
          </dt>
          <dd>
            <ol className="flex list-decimal flex-col gap-2 pl-4">
              {procedure.operations.map((operation) => (
                <li key={operation.id} className="min-w-0 break-words">
                  <span className="font-mono">{operation.id}</span>
                  <span className="text-muted-foreground">
                    {' · '}
                    {operation.kind === 'script'
                      ? t('script', { name: operation.script })
                      : t('task', { name: operation.subagent })}
                  </span>
                  {operation.kind === 'task' && (
                    <p className="whitespace-pre-wrap">
                      {operation.instruction}
                    </p>
                  )}
                  {operation.inputs.map((binding) => (
                    <p key={binding.name} className="font-mono text-caption">
                      {bindingText(binding)}
                    </p>
                  ))}
                  {operation.kind === 'task' &&
                    operation.outputs.map((field) => (
                      <p key={field.name} className="text-caption">
                        <span className="font-mono">{field.name}</span>
                        {' · '}
                        {field.type}
                        {' · '}
                        {field.description}
                      </p>
                    ))}
                </li>
              ))}
            </ol>
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-caption">
            {t('completion')}
          </dt>
          <dd className="break-words">
            {procedure.completion.outputs.map((binding) => (
              <p key={binding.name} className="font-mono text-caption">
                {bindingText(binding)}
              </p>
            ))}
            {procedure.completion.evidence.map((evidence, index) => (
              <p key={index} className="text-caption">
                {evidence.kind === 'operation_result'
                  ? t('operationEvidence', { name: evidence.operationId })
                  : t('childEvidence', {
                      name: evidence.operationId,
                      field: evidence.callIdField,
                    })}
              </p>
            ))}
          </dd>
        </div>
      </dl>
    </details>
  );
}
