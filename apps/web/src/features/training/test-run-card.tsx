'use client';

import { useTranslations } from 'next-intl';
import { FlaskConical } from 'lucide-react';
import type { TrainingStatus } from '@overture-os/contracts';
import { CompactCard, type OpenCard } from '@/features/chat/cards/compact-card';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import type { TestRunCardPartData } from '@/features/chat/feed/to-feed';
import { useTaskSubject } from '@/features/training/training-parts';

/**
 * The test run in the feed (compact-card.md, «Проверка, обучение»; CT-06, MC-14): the trainer's work on the agent from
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
  const status: TrainingStatus = !data.last
    ? 'done'
    : run.phase === 'working'
      ? 'running'
      : run.phase === 'ended'
        ? run.status
        : 'done';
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
  const line = working
    ? run.step === null
      ? tAgents('trainingStatus.running')
      : t('now', { task: taskSubject(run.step) })
    : judged === undefined || judged.passed === null || judged.total === null
      ? tAgents(
          status === 'failed'
            ? 'trainingStatus.failedNoReason'
            : status === 'stopped' && run.capped
              ? 'trainingStatus.capped'
              : `trainingStatus.${status}`,
        )
      : judged.number === 1
        ? t('firstRound', { passed: judged.passed, total: judged.total })
        : t('fixRound', {
            fix: judged.number - 1,
            passed: judged.passed,
            total: judged.total,
          });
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
