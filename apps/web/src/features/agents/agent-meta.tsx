'use client';

import { useFormatter, useLocale, useTranslations } from 'next-intl';
import {
  TRAINER_BUILTIN_KEY,
  type AgentPageView,
  type RunOrigin,
} from '@overture-os/contracts';
import {
  ChangedAfterRun,
  runRecord,
} from '@/features/chat/cards/launch-context';
import { RecordLabel, useLiveRecord } from '@/features/library/record-label';
import { formatModel } from '@/lib/agent-format';
import { agentDescription, builtinName } from '@/i18n/builtin-name';
import { formatListTime } from '@/i18n/formats';
import {
  useFeedSelector,
  useOpenAgent,
} from '@/features/chat/feed/feed-context';
import { isDeepAgentRun } from '@/features/chat/feed/to-feed';
import { recordPath } from '@/lib/shell-route';

const LINK_CLASS =
  'text-foreground underline-offset-2 hover:underline rounded-sm pointer-coarse:inline-flex touch:min-h-10 pointer-coarse:items-center';

const Separator = () => <span aria-hidden>·</span>;

/**
 * AV-02, MC-8: the first line of an agent's feed — model, start time and where the agent came
 * from: the parent agent, whose name opens its chat, when the parent is not the conversation's root (A-2);
 * a deep agent names its record instead (A-1; deep-agents MC-21). No tokens, no cost (AC-13.2). An agent from the
 * library gets the second line of RN-03 below.
 */
export function AgentMeta({ agent }: { agent: AgentPageView['agent'] }) {
  const record = runRecord(agent);
  const line = <AgentMetaLine agent={agent} />;
  if (record === null) return line;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {line}
      <AgentRecordLine origin={record} />
    </div>
  );
}

/**
 * RN-03: the record label with the start version, the name linking to the record page; MC-17 "changed after
 * the run" under it without a button of its own — the agent restarts only by "Start over".
 */
function AgentRecordLine({ origin }: { origin: RunOrigin }) {
  const live = useLiveRecord(origin.recordId);
  const locale = useLocale();
  return (
    <>
      <RecordLabel
        origin={{ ...origin, name: builtinName(origin, locale) }}
        variant="under"
        showVersion
        href={recordPath(origin.recordId)}
      />
      <ChangedAfterRun origin={origin} live={live} />
    </>
  );
}

function AgentMetaLine({ agent }: { agent: AgentPageView['agent'] }) {
  const format = useFormatter();
  const locale = useLocale();
  const t = useTranslations('agents.meta');
  const model = formatModel(agent.model);
  const openAgent = useOpenAgent();
  const trainerId = useFeedSelector(
    (state) => state.view?.training?.trainingId ?? null,
    null,
  );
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
      {isDeepAgentRun(agent) ? (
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
                  link: (chunks) =>
                    openAgent === null ? (
                      chunks
                    ) : (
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
