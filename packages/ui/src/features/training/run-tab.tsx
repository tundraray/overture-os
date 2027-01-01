'use client';

import { useEffect, useRef, useState } from 'react';
import { useFormatter, useTranslations } from 'use-intl';

import { libraryApi, recordPath } from '@overture-os/client';
import type {
  ConversationTraining,
  TrainingView,
} from '@overture-os/contracts';

import { Button, TabReloadError, TrainingStatusLabel } from '../../elements';
import { useResource } from '../../lib';
import { useReloadOnThreadChange, useShellServices } from '../../lib/shell';
import { ShellLink } from '../../shared';
import { DefinitionView } from '../library/definition-view';
import { isHiddenFromViewer } from '../library/library-errors';
import { RecordLabel } from '../library/record-label';
import { RecordSkeleton } from '../library/record-skeleton';

import { CheckProgress } from './check-progress';
import { CheckTasks } from './check-tasks';
import { rowOf, useUsdAmount } from './measures';
import { CAPTION, HEADING, LINK, TEXT } from './styles';
import {
  itemsOf,
  latestSides,
  shownItem,
  sidesOf,
  versionOf,
  type ChosenItem,
  type VersionItem,
} from './training-items';
import { VersionChanges } from './version-changes';
import { VersionChart } from './version-chart';
import { VersionComparison } from './version-comparison';

/**
 * The tab of a training or of a new agent's test run, for reading: the running checks, the checked versions on a chart
 * and the chosen one against the version it was compared with. It reads again on every live change of `threadId`; what
 * to do next the user writes to the trainer.
 */
export function RunTab({
  training: { trainingId },
  threadId,
}: {
  training: NonNullable<ConversationTraining>;
  /** The conversation the tab is in: the chat that started the test run, or the training's own. */
  threadId: string;
}) {
  const t = useTranslations('library.training');

  const { status, data, error, reload } = useResource(
    () => libraryApi.training(trainingId),
    `training:${trainingId}`,
    'library',
  );

  const hidden = isHiddenFromViewer(error);
  // A failed read keeps listening: the next live change reads again and replaces the error.
  useReloadOnThreadChange(hidden ? null : threadId, reload);

  if (hidden) return <NotFound />;
  if (status === 'error') {
    return (
      <div className="flex flex-col items-center gap-3 py-6 text-center">
        <p className="text-foreground text-ui">{t('loadFailed')}</p>
        <Button variant="outline" size="sm" onClick={reload}>
          {t('retry')}
        </Button>
      </div>
    );
  }
  if (data === undefined) return <RecordSkeleton />;

  return (
    <div className="flex flex-col gap-6">
      {error !== undefined && <TabReloadError onRetry={reload} />}
      <RunBody view={data} />
    </div>
  );
}

function NotFound() {
  const t = useTranslations('shell.notice.libraryNotFound');
  return (
    <p className="text-muted-foreground py-6 text-center text-body">
      {t('title')}
    </p>
  );
}

function RunBody({ view }: { view: TrainingView }) {
  const { announcer } = useShellServices();
  const [chosen, setChosen] = useState<ChosenItem>(null);
  useCheckAnnouncements(view.checks);

  const { checks, agent } = view;
  const kind = view.description === null ? 'task' : 'test';
  const items = itemsOf(checks);
  const item = shownItem(items, chosen);

  const uncompared = checks.filter(
    (check) =>
      check.status === 'running' ||
      (check === checks.at(-1) && check.status !== 'completed'),
  );

  const select = ({ check, comparison }: VersionItem): void => {
    const criteria = rowOf(comparison, 'criteria');
    setChosen({ checkId: check.id, version: comparison.version });

    announcer.getState().announce('library.check.chosen', {
      version: comparison.version,
      met: criteria?.version ?? 0,
      total: comparison.criteriaTotal,
      compared: String(check.compareWith ?? 'no'),
      baseMet: criteria?.base ?? 0,
    });
  };

  return (
    <>
      <Origin view={view} />
      <Summary view={view} />
      {uncompared.map((check) => (
        <CheckProgress
          key={check.id}
          view={view}
          check={check}
          kind={kind}
          openAtFirst={items.length === 0}
        />
      ))}
      {item !== undefined && (
        <>
          {items.length > 1 && (
            <VersionChart
              view={view}
              items={items}
              item={item}
              onSelect={select}
            />
          )}
          <VersionComparison view={view} item={item} kind={kind} />
          {item.check.compareWith !== null && (
            <VersionChanges
              compared={versionOf(view, item.check.compareWith)}
              version={versionOf(view, item.comparison.version)}
            />
          )}
          <CheckTasks
            tasks={item.check.tasks}
            kind={kind}
            rows={kind === 'test' ? latestSides(checks) : sidesOf(item)}
            compared={sidesOf(item)}
            opensRuns={agent?.deleted === false}
          />
        </>
      )}
      {kind === 'test' && agent !== null && <AgentPart agent={agent} />}
    </>
  );
}

/** Says once that a check this visit saw running has finished or was stopped. */
function useCheckAnnouncements(checks: TrainingView['checks']): void {
  const { announcer } = useShellServices();
  const running = useRef<ReadonlySet<string>>(new Set());

  useEffect(() => {
    for (const { id, number, status } of checks) {
      if (status === 'running' || !running.current.has(id)) continue;

      announcer
        .getState()
        .announce(
          status === 'completed'
            ? 'library.check.endedAnnouncement'
            : 'library.check.stoppedAnnouncement',
          { number },
        );
    }

    running.current = new Set(
      checks.filter(({ status }) => status === 'running').map(({ id }) => id),
    );
  }, [checks, announcer]);
}

/** When the work started and from what: the goal and the agent of a training, the confirmed plan of a test run. */
function Origin({ view }: { view: TrainingView }) {
  const t = useTranslations('library');
  const format = useFormatter();
  const at = format.dateTime(new Date(view.startedAt), 'dayTime');
  if (view.description !== null) {
    return <p className={CAPTION}>{t('testRun.started', { at })}</p>;
  }

  return (
    <div className="flex flex-col gap-1">
      <p className={CAPTION}>{at}</p>
      {view.goal !== null && (
        <p className={TEXT}>{t('training.goalLine', { text: view.goal })}</p>
      )}
      {view.agent?.deleted === false && (
        <ShellLink href={recordPath(view.agent.id)} className={LINK}>
          {t('memory.openDeepAgent')}
        </ShellLink>
      )}
    </div>
  );
}

/** The status and the spend of the whole conversation, then what there is to say about the outcome. */
function Summary({ view }: { view: TrainingView }) {
  const t = useTranslations('library.training');
  const usd = useUsdAmount();
  const { status, checks } = view;

  return (
    <section className="flex flex-col gap-1">
      <p className={`${CAPTION} flex flex-wrap items-center gap-1`}>
        <TrainingStatusLabel status={status} reason={view.failureReason} />
        {`· ${t('spent', { spent: usd(view.spentUsd) })}`}
      </p>
      {view.description !== null && <TestRunOutcome view={view} />}
      {itemsOf(checks).length > 0 && view.agent?.deleted === false && (
        <p className={TEXT}>{t('advice')}</p>
      )}
      {status !== 'running' && checks.length === 0 && (
        <p className={TEXT}>{t('noChecks')}</p>
      )}
      {(status === 'stopped' || status === 'failed') && (
        <p className={TEXT}>{t('continueHint')}</p>
      )}
    </section>
  );
}

/** The tests each checked version passed, and where the new agent is now. */
function TestRunOutcome({ view }: { view: TrainingView }) {
  const t = useTranslations('library.testRun');

  const results = latestSides(view.checks).map(({ version, check }) => ({
    version,
    total: check.tasks.length,
    passed: check.tasks.filter(({ answers }) =>
      answers.some(
        (answer) => answer.version === version && answer.verdict === 'passed',
      ),
    ).length,
  }));

  const [only] = results;

  const agentText = (): string | null => {
    if (view.status === 'running') return null;
    if (view.agent === null) return t('notCreated');

    return t(view.agent.deleted ? 'deleted' : 'inLibrary');
  };

  const agent = agentText();
  return (
    <>
      {only !== undefined && (
        <p className={TEXT}>
          {results.length === 1
            ? t('passedOne', only)
            : t('passedVersions', {
                versions: results
                  .map((result) => t('passedVersion', result))
                  .join(', '),
              })}
        </p>
      )}
      {agent !== null && <p className={TEXT}>{agent}</p>}
    </>
  );
}

/** The new agent with its definition folded until asked. */
function AgentPart({ agent }: { agent: NonNullable<TrainingView['agent']> }) {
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
