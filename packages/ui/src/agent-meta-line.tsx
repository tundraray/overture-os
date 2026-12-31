'use client';

import { useFormatter, useLocale, useTranslations } from 'use-intl';

import { cliExecutorOfModel, formatModel } from '@overture-os/client';
import {
  LanguageSchema,
  TRAINER_BUILTIN_KEY,
  type AgentPageView,
} from '@overture-os/contracts';

import { agentDescription, builtinName } from './builtin-name';
import { CliName } from './cli-name';
import { formatListTime } from './formats';
import type { OpenAgent } from './subagent-row';

const LINK_CLASS =
  'text-foreground underline-offset-2 hover:underline rounded-sm pointer-coarse:inline-flex touch:min-h-10 pointer-coarse:items-center';

const Separator = () => <span aria-hidden>·</span>;

export function AgentMetaLine({
  agent,
  openAgent,
  trainerId,
}: {
  agent: AgentPageView['agent'];
  openAgent: OpenAgent;
  trainerId: string | null;
}) {
  const format = useFormatter();
  const locale = LanguageSchema.parse(useLocale());
  const t = useTranslations('agents.meta');
  const cli = cliExecutorOfModel(agent.model);

  const model =
    cli === null ? formatModel(agent.model) : <CliName executor={cli} />;

  const parent =
    agent.parentDescription !== undefined && agent.parentId !== null
      ? {
          agentId: agent.parentId,
          description: agentDescription(
            {
              description: agent.parentDescription,
              origin: {
                builtinKey:
                  agent.parentId === trainerId ? TRAINER_BUILTIN_KEY : null,
              },
            },
            locale,
          ),
        }
      : null;

  const started = (
    <span>
      {t.rich('started', {
        at: formatListTime(format, agent.createdAt),
        time: (chunks) => (
          <time dateTime={agent.createdAt} className="tabular-nums">
            {chunks}
          </time>
        ),
      })}
    </span>
  );

  return (
    <p
      data-slot="agent-meta"
      className="text-muted-foreground flex min-h-5 flex-wrap items-center gap-x-1 text-caption"
    >
      {agent.origin?.kind === 'deep_agent' && agent.origin.subagent === null ? (
        <>
          <span>
            {t('deepAgent', {
              name: builtinName(
                {
                  builtinKey: agent.origin?.builtinKey ?? null,
                  name: agent.name,
                },
                locale,
              ),
            })}
          </span>
          <Separator />
          <span>{model}</span>
          <Separator />
          {started}
        </>
      ) : (
        <>
          <span>{model}</span>
          <Separator />
          {started}
          {parent !== null && (
            <>
              <Separator />
              <span>
                {t.rich('fromAgent', {
                  name: parent.description,
                  link: (chunks) => (
                    <button
                      type="button"
                      onClick={(event) =>
                        openAgent(
                          {
                            agentId: parent.agentId,
                            name: parent.description,
                          },
                          event.currentTarget,
                        )
                      }
                      className={LINK_CLASS}
                    >
                      {chunks}
                    </button>
                  ),
                })}
              </span>
            </>
          )}
        </>
      )}
    </p>
  );
}
