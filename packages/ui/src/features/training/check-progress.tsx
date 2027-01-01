'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import type { CheckView, TrainingView } from '@overture-os/contracts';

import { DisclosureButton } from '../../elements';

import { CheckTasks } from './check-tasks';
import { checkSides, versionOf, type TaskKind } from './training-items';
import { VersionChanges } from './version-changes';

/**
 * A check without a comparison — running, or stopped before its end: one line of its progress and, folded, what it
 * checks: the changes of its versions and its tasks.
 */
export function CheckProgress({
  view,
  check,
  kind,
  openAtFirst,
}: {
  view: TrainingView;
  check: CheckView;
  kind: TaskKind;
  /** Nothing else stands on the tab, so what is being checked shows until the reader folds it. */
  openAtFirst: boolean;
}) {
  const t = useTranslations('library.check');
  const scopeId = useId();
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? openAtFirst;
  const { number, versions, compareWith, progress } = check;
  const sides = checkSides(check);

  return (
    <section className="flex flex-col gap-2">
      <p className="text-foreground text-ui tabular-nums">
        {t(check.status === 'running' ? 'progress' : 'stopped', {
          number,
          done: progress.runsEnded,
          runs: progress.runs,
          assessed: progress.tasksAssessed,
          tasks: progress.tasks,
        })}
      </p>
      <DisclosureButton
        open={open}
        controls={scopeId}
        onToggle={() => setToggled(!open)}
      >
        {t('scope', {
          count: versions.length,
          list: versions.join(', '),
          compared: String(compareWith ?? 'no'),
          tasks: progress.tasks,
        })}
      </DisclosureButton>
      {open && (
        <div id={scopeId} className="flex flex-col gap-4">
          {compareWith !== null &&
            versions.map((version) => (
              <FoldedChanges
                key={version}
                view={view}
                version={version}
                compareWith={compareWith}
              />
            ))}
          <CheckTasks
            tasks={check.tasks}
            kind={kind}
            rows={sides}
            compared={sides}
            opensRuns={view.agent?.deleted === false}
          />
        </div>
      )}
    </section>
  );
}

function FoldedChanges({
  view,
  version,
  compareWith,
}: {
  view: TrainingView;
  version: number;
  compareWith: number;
}) {
  const t = useTranslations('library.training');
  const changesId = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <DisclosureButton
        open={open}
        controls={changesId}
        onToggle={() => setOpen((shown) => !shown)}
      >
        {t('changes', { version })}
      </DisclosureButton>
      {open && (
        <div id={changesId} className="flex flex-col gap-4">
          <VersionChanges
            compared={versionOf(view, compareWith)}
            version={versionOf(view, version)}
          />
        </div>
      )}
    </div>
  );
}
