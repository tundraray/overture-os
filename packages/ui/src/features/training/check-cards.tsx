'use client';

import { FlaskConical } from 'lucide-react';
import { useTranslations } from 'use-intl';

import type {
  CheckCardPartData,
  TestRunCardPartData,
} from '@overture-os/client';

import { trainingStatusKey } from '../../elements';
import type { OpenCard } from '../../lib/shell';
import { CompactCard } from '../chat/cards/compact-card';

/** A check of versions in the trainer's conversation. «Open» opens the conversation's one tab of the training. */
export function CheckCompact({
  data: { check, agentName },
  onOpen,
}: {
  data: CheckCardPartData;
  onOpen: OpenCard;
}) {
  const t = useTranslations('chat.training.check');
  const { status, versions, compareWith, progress } = check;

  const line = (): string => {
    switch (status) {
      case 'running':
        return t('running', { done: progress.runsEnded, total: progress.runs });
      case 'completed':
        return t('versions', {
          count: versions.length,
          list: versions.join(', '),
          compared: String(compareWith ?? 'no'),
          tasks: progress.tasks,
        });
      case 'stopped':
      case 'failed':
        return t('stopped', {
          assessed: progress.tasksAssessed,
          total: progress.tasks,
        });
    }
  };

  return (
    <CompactCard
      Icon={FlaskConical}
      name={t('title', { number: check.number, name: agentName })}
      line={line()}
      state={status === 'running' ? 'working' : 'default'}
      onOpen={onOpen}
    />
  );
}

/** The test run of a new agent in the chat that started it: what its trainer does now, then the latest result. */
export function TestRunCompact({
  data: { training },
  onOpen,
}: {
  data: TestRunCardPartData;
  onOpen: OpenCard;
}) {
  const t = useTranslations('chat.testRun.card');
  const tStatus = useTranslations('agents.trainingStatus');
  const { agentName, status, checks } = training;

  const line = (): string => {
    const running = checks.findLast((check) => check.status === 'running');
    if (running !== undefined) {
      return t('checking', {
        number: running.number,
        done: running.progress.runsEnded,
        total: running.progress.runs,
      });
    }
    if (status === 'running') return t('working');

    const checked = checks.findLast((check) => check.status === 'completed');

    const result = checked?.results.find(
      ({ version }) => version === checked.versions.at(-1),
    );

    return result === undefined
      ? tStatus(trainingStatusKey(status))
      : t('passed', result);
  };

  return (
    <CompactCard
      Icon={FlaskConical}
      name={t('title', {
        named: agentName === null ? 'no' : 'yes',
        name: agentName ?? '',
      })}
      line={line()}
      state={status === 'running' ? 'working' : 'default'}
      onOpen={onOpen}
    />
  );
}
