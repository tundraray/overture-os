'use client';

import { FlaskConical } from 'lucide-react';
import { useTranslations } from 'use-intl';

import type { TestRunCardPartData } from '@overture-os/client';
import type { TrainingStatus } from '@overture-os/contracts';

import { trainingStatusKey } from '../../elements';
import { useTaskSubject, type OpenCard } from '../../lib/shell';
import { CompactCard } from '../chat/cards/compact-card';
import { useFeedSelector } from '../chat/feed/feed-context';

/**
 * The test run in the feed (compact-card.md, «Проверка, обучение»): the trainer's work on the agent from
 * the view's `training.run` — the chat's that started the run, or its trainer's page. While it runs the line names the
 * step; then it gives the last judged round of the card. «Открыть» opens the conversation's one tab «Test».
 */
export function TestRunCompact({
  data,
  onOpen,
}: {
  data: TestRunCardPartData;
  onOpen: OpenCard;
}) {
  const t = useTranslations('chat.testRun.card');
  const tAgents = useTranslations('agents');
  const taskSubject = useTaskSubject();

  const run = useFeedSelector(
    (state) => state.view?.training?.run ?? null,
    null,
  );

  if (run === null) return null;

  // Only the last card follows the run; an earlier one keeps its rounds' result.
  const followedStatus = (): TrainingStatus => {
    if (!data.last) return 'done';
    if (run.phase === 'working') return 'running';

    return run.phase === 'ended' ? run.status : 'done';
  };

  const status = followedStatus();

  const name = run.agent?.name ?? '';
  const [fixRound] = data.rounds;

  const title =
    data.first || fixRound === undefined
      ? t('title', { named: run.agent === null ? 'no' : 'yes', name })
      : t('fixTitle', { fix: fixRound.number - 1, name });

  const judged = data.rounds.findLast(
    (round) => round.passed !== null && round.total !== null,
  );

  const working = status === 'running';

  const progressLine = (): string => {
    if (working) {
      return run.step === null
        ? tAgents('trainingStatus.running')
        : t('now', { task: taskSubject(run.step) });
    }
    if (judged?.passed == null || judged.total === null) {
      return tAgents(`trainingStatus.${trainingStatusKey(status, run.capped)}`);
    }
    if (judged.number === 1) {
      return t('firstRound', { passed: judged.passed, total: judged.total });
    }

    return t('fixRound', {
      fix: judged.number - 1,
      passed: judged.passed,
      total: judged.total,
    });
  };

  const line = progressLine();

  return (
    <CompactCard
      Icon={FlaskConical}
      name={title}
      line={line}
      state={working ? 'working' : 'default'}
      onOpen={onOpen}
    />
  );
}
