'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { TestRunView, TestVerdict } from '@overture-os/contracts';
import type { StateBadgeState } from '@/components/state-badge';
import { Button } from '@/components/ui/button';
import { agentPath, recordPath } from '@/lib/shell-route';
import { DefinitionView } from '@/features/library/definition-view';
import { RecordLabel } from '@/features/library/record-label';
import { OneAnswerScores } from './answer-scores';
import {
  HEADING,
  TwoLines,
  useUsdAmount,
  VersionChanges,
} from './training-parts';

const VERDICT_STATE: Record<TestVerdict, StateBadgeState> = {
  passed: 'ok',
  failed: 'failed',
  unchecked: 'off',
};

type Agent = NonNullable<TestRunView['agent']>;

/**
 * The middle block of "Test" (CT-04 parts 2–4): the rounds' numbers and each test's round lines, what each fix
 * changes against the round before it, and the agent with its first version's definition.
 */
export function TestRunRounds({
  view,
  agent,
}: {
  view: TestRunView;
  agent: Agent;
}) {
  const t = useTranslations('library.testRun');
  const tTraining = useTranslations('library.training');
  const tChat = useTranslations('chat.testRun.plan');
  const usd = useUsdAmount();
  // A round shows once any test has started in it; round k is position k − 1 of each test's results.
  const rounds = view.rounds
    .map((round, index) => ({ ...round, index }))
    .filter(({ index }) =>
      view.tests.some((test) => test.rounds[index] !== undefined),
    );
  const roundName = (version: number) => t('round', { fix: version - 1 });
  const row = (
    key: string,
    name: string,
    value: (round: (typeof rounds)[number]) => string,
  ) => ({
    key,
    name,
    cells: rounds.map(
      (round) => `${roundName(round.version)}: ${value(round)}`,
    ),
  });

  return (
    <>
      {rounds.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className={HEADING}>{t('tests')}</h2>
          <TwoLines
            caption={t('tests')}
            rows={[
              row('passed', t('passedRow'), (round) =>
                t('passedOf', { passed: round.passed, total: round.total }),
              ),
              row('errors', tTraining('errors'), (round) =>
                String(round.errors),
              ),
              row('calls', tTraining('calls'), (round) =>
                String(round.toolCalls),
              ),
              row('cost', tTraining('columns.cost'), (round) =>
                usd(round.costUsd),
              ),
            ]}
          />
          <ol
            aria-label={t('tests')}
            className="divide-border flex flex-col divide-y"
          >
            {view.tests.map((test, number) => (
              <li key={number} className="flex gap-2 py-2">
                <span className="text-muted-foreground font-mono text-caption leading-5 tabular-nums">
                  {number + 1}
                </span>
                <div className="flex min-w-0 flex-col gap-1">
                  <h3 className="text-foreground text-ui break-words whitespace-pre-wrap">
                    {test.task}
                  </h3>
                  <p className="text-muted-foreground text-caption break-words whitespace-pre-wrap">
                    {tChat('expected', { result: test.expected })}
                  </p>
                  {rounds.map((round) => {
                    const result = test.rounds[round.index];
                    // A round not started yet is not shown while the run goes on.
                    if (result === undefined && view.phase !== 'ended')
                      return null;
                    // A verdict still to come while the round runs waits for its assessment.
                    const verdict =
                      result?.verdict ??
                      (view.phase === 'working' ? null : 'unchecked');
                    const runId = agent.deleted
                      ? null
                      : (result?.conversationId ?? null);
                    const name = roundName(round.version);
                    return (
                      <OneAnswerScores
                        key={round.versionId}
                        name={name}
                        assessment={result?.assessment ?? null}
                        outcome={
                          verdict === null
                            ? null
                            : {
                                state: VERDICT_STATE[verdict],
                                label: t(`verdict.${verdict}`),
                              }
                        }
                        reason={
                          verdict === null
                            ? null
                            : (result?.reason ??
                              (verdict === 'unchecked'
                                ? t('notChecked')
                                : null))
                        }
                        run={
                          runId === null
                            ? null
                            : {
                                href: agentPath(runId),
                                label: t('run'),
                                accessibleName: t('runName', {
                                  number: number + 1,
                                  round: name,
                                }),
                              }
                        }
                        scoresName={t('scoresName', {
                          number: number + 1,
                          round: name,
                        })}
                      />
                    );
                  })}
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}
      {view.rounds.slice(1).map((round, index) => (
        <VersionChanges
          key={round.versionId}
          base={view.rounds[index]?.texts ?? null}
          proposed={round.texts}
          heading={t('changes', { fix: round.version - 1 })}
          level={2}
        />
      ))}
      <AgentPart agent={agent} />
    </>
  );
}

/** "Agent" (CT-04 part 4, MC-10): the label, then version 1's definition folded until asked. */
function AgentPart({ agent }: { agent: Agent }) {
  const t = useTranslations('library.testRun');
  const [open, setOpen] = useState(false);
  return (
    <section className="flex flex-col gap-2">
      <h2 className={HEADING}>{t('agent')}</h2>
      <RecordLabel
        variant="row"
        chip={{ id: agent.id, kind: 'deep_agent', name: agent.name }}
        href={agent.deleted ? undefined : recordPath(agent.id)}
      />
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={open}
        className="self-start"
        onClick={() => setOpen((shown) => !shown)}
      >
        {t(open ? 'hideDefinition' : 'showDefinition')}
      </Button>
      {open && (
        <DefinitionView
          definition={{
            description: agent.description,
            kind: 'deep_agent',
            content: agent.content,
          }}
          missingRights={[]}
          variant="card"
        />
      )}
    </section>
  );
}
