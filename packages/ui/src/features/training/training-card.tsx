'use client';

import { useTranslations } from 'use-intl';
import { FlaskConical } from 'lucide-react';
import {
  libraryApi,
  type TrainingCardPartData,
  type TrainingRoundPartData,
} from '@overture-os/client';
import { MarkLine } from '../../history-mark';
import { useReloadOnThreadChange } from '../../session-task-list';
import { CompactCard, type OpenCard } from '../chat/cards/compact-card';
import { useFeedSelector } from '../chat/feed/feed-context';
import { useTaskSubject } from '../../lib/shell/chat-tasks';
import { useResource } from '../../use-resource';
import { useReadErrors } from '../../read-errors';
import { roundLine, roundSummary, type RoundLine } from './round-summary';

/** A round's line at its end: the recommended attempts, or why there is none. */
function useLineText(): (line: RoundLine) => string {
  const t = useTranslations('chat.training.card');
  return (line) => {
    switch (line.kind) {
      case 'recommended': {
        const [k, m, l] = line.attempts;
        return l !== undefined
          ? t('recommendedThree', { k, m, l })
          : m !== undefined
            ? t('recommendedTwo', { k, m })
            : t('recommendedOne', { k });
      }
      case 'none_better':
        return t('noneBetter', { b: line.baseVersion });
      case 'nothing_to_improve':
        return t('nothingToImprove');
      case 'budget':
        return t('budget');
      case 'low_coverage':
        return t('lowCoverage');
    }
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
  const lineText = useLineText();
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
      ? lineText(roundLine(data.result))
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
  const lineText = useLineText();
  const taskSubject = useTaskSubject();
  const view = useResource(
    () => libraryApi.training(agentId, trainingId),
    `training:${agentId}:${trainingId}`,
    'library',
    useReadErrors(),
  );
  // The training's conversation is its root's: its id is the training's.
  useReloadOnThreadChange(
    view.data === undefined ? null : trainingId,
    view.reload,
  );
  const data = view.data;
  const working = data?.status === 'running';
  const current = data?.pool.find((task) => task.status === 'in_progress');
  const line =
    data === undefined
      ? null
      : working
        ? current === undefined
          ? tStatus('running')
          : t('now', { task: taskSubject(current.subject) })
        : data.status === 'done'
          ? lineText(roundSummary(data).line)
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
 * A training's result in its conversation: the trainer's line with the round's recommended attempts or why there is
 * none, from the `notice` entry's `trainingRound`, or "nothing to improve" for a notice that carries none; it stays in the feed after the next training.
 */
export function TrainingRoundLine({ data }: { data: TrainingRoundPartData }) {
  const lineText = useLineText();
  return (
    <MarkLine
      Icon={FlaskConical}
      text={lineText(
        data.result === null
          ? { kind: 'nothing_to_improve' }
          : roundLine(data.result),
      )}
      at={data.createdAt}
    />
  );
}
