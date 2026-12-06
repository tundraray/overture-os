'use client';

import { useTranslations } from 'next-intl';
import { FlaskConical } from 'lucide-react';
import type { TrainingRound, TrainingView } from '@overture-os/contracts';
import { useReloadOnChange } from '@/components/session-task-list';
import { CompactCard, type OpenCard } from '@/features/chat/cards/compact-card';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import { MarkLine } from '@/features/chat/cards/event-line';
import type {
  TrainingCardPartData,
  TrainingRoundPartData,
} from '@/features/chat/feed/to-feed';
import { libraryApi } from '@/features/library/library-api';
import { useResource } from '@/hooks/use-resource';

type Counts = Pick<TrainingRound, 'proposedBetter' | 'baseBetter' | 'equal'>;

/** A training's recommendation (self-learning MC-11): recommended when the new version won more tasks than it lost. */
export function useRecommendationText(): (counts: Counts) => string {
  const t = useTranslations('library.training');
  return ({ proposedBetter, baseBetter, equal }) =>
    t(proposedBetter > baseBetter ? 'recommended' : 'notRecommended', {
      wins: proposedBetter,
      losses: baseBetter,
      equal,
    });
}

function countsOf(view: TrainingView): Counts {
  const count = (verdict: string) =>
    view.comparisons.filter((comparison) => comparison.verdict === verdict)
      .length;
  return {
    proposedBetter: count('proposed_better'),
    baseBetter: count('base_better'),
    equal: count('equal'),
  };
}

/**
 * A training's card in its conversation (trainer-continue TN-03, KD-5; compact-card.md, «Проверка, обучение»). The
 * latest card follows the training: status, current task and result from `TrainingView`, read on open and on each live
 * change of the conversation, as the tab reads it (read-on-open). An earlier card reads nothing and keeps its result.
 * «Открыть» opens the conversation's one tab «Training».
 */
export function TrainingCompact({
  data,
  onOpen,
}: {
  data: TrainingCardPartData;
  onOpen: OpenCard;
}) {
  const t = useTranslations('chat.training.card');
  const tStatus = useTranslations('agents.trainingStatus');
  const recommendation = useRecommendationText();
  const training = useFeedSelector(
    (state) => (state.view?.kind === 'thread' ? state.view.training : null),
    null,
  );
  const name = t('title', { number: data.number, name: data.name });
  if (data.last && training?.agentId != null)
    return (
      <LatestTrainingCompact
        agentId={training.agentId}
        trainingId={training.trainingId}
        name={name}
        onOpen={onOpen}
      />
    );
  // A training that left no result notice ended without a version or was stopped: its status is all it has.
  const line =
    data.result !== null
      ? recommendation(data.result)
      : data.last
        ? null
        : tStatus('done');
  return (
    <CompactCard Icon={FlaskConical} name={name} line={line} onOpen={onOpen} />
  );
}

function LatestTrainingCompact({
  agentId,
  trainingId,
  name,
  onOpen,
}: {
  agentId: string;
  trainingId: string;
  name: string;
  onOpen: OpenCard;
}) {
  const t = useTranslations('chat.training.card');
  const tStatus = useTranslations('agents.trainingStatus');
  const recommendation = useRecommendationText();
  const view = useResource(
    () => libraryApi.training(agentId, trainingId),
    `training:${agentId}:${trainingId}`,
    'library',
  );
  // The training's conversation is its root's: its id is the training's.
  useReloadOnChange(view.data === undefined ? null : trainingId, view.reload);
  const data = view.data;
  const working = data?.status === 'running';
  const current = data?.pool.find((task) => task.status === 'in_progress');
  const line =
    data === undefined
      ? null
      : working
        ? current === undefined
          ? tStatus('running')
          : t('now', { task: current.subject })
        : data.status === 'done'
          ? data.recommended !== null
            ? recommendation(countsOf(data))
            : data.proposal.version === null
              ? t('nothingToImprove')
              : tStatus('done')
          : tStatus(
              data.status === 'failed'
                ? 'failedNoReason'
                : data.cappedAt !== null
                  ? 'capped'
                  : 'stopped',
            );
  return (
    <CompactCard
      Icon={FlaskConical}
      name={name}
      line={line}
      state={working ? 'working' : 'default'}
      onOpen={onOpen}
    />
  );
}

/**
 * A training's result in its conversation (trainer-continue KD-5, AC-03.5): the trainer's line with the version and its
 * recommendation, or "nothing to improve" for a training that ended without a version, from the `notice` entry's
 * `trainingRound`; it stays in the feed after the next training.
 */
export function TrainingRoundLine({ data }: { data: TrainingRoundPartData }) {
  const t = useTranslations('chat.training');
  const recommendation = useRecommendationText();
  const text =
    data.result === null
      ? t('card.nothingToImprove')
      : t('roundResult', {
          version: data.result.version,
          recommendation: recommendation(data.result),
        });
  return <MarkLine Icon={FlaskConical} text={text} at={data.createdAt} />;
}
