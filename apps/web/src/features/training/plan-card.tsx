'use client';

import { type ReactNode } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { CircleCheckIcon, CircleMinusIcon, ListChecks } from 'lucide-react';
import {
  CardHeader,
  DecisionButton,
  ErrorLine,
  frameClass,
  type Outcome,
} from '@/features/chat/cards/card-parts';
import { useShellServices } from '@/lib/shell/shell-services';
import { useStore } from 'zustand';
import { formatListTime } from '@/i18n/formats';
import { useFeed } from '@/features/chat/feed/feed-context';
import { planPart, type PlanPartData } from '@/features/chat/feed/to-feed';
import { CompactCard, type OpenCard } from '@/features/chat/cards/compact-card';
import { TabState } from '@/components/tab-state';
import type { Resource } from '@/hooks/use-resource';
import {
  useCardAction,
  TRAINER_ACTIONS_CLASS,
  HINT_CLASS,
  QUIET,
  TrainerCardKey,
  useTrainerCall,
  useRun,
  joined,
} from '@/features/training/trainer-parts';

/** "Plan" (CT-08, MC-16): the agent the trainer will create and its tests; "Create and test" answers as a message would. */
function PlanCard({ data }: { data: PlanPartData }) {
  const t = useTranslations('chat.testRun.plan');
  const tAgents = useTranslations('agents');
  const format = useFormatter();
  const feed = useFeed();
  const action = useCardAction<'confirm'>();
  const { currentUser } = useShellServices();
  const capUsd = useStore(
    currentUser,
    (state) => state.user?.trainingCapUsd ?? null,
  );
  const { plan } = data;
  const outcome: Outcome | null =
    plan.state === 'confirmed'
      ? {
          kind: 'approved',
          text: t('confirmed', {
            time: formatListTime(format, plan.at ?? data.createdAt),
          }),
          Icon: CircleCheckIcon,
          tone: 'text-success',
        }
      : plan.state === 'replaced'
        ? {
            kind: 'rejected',
            text: t('replaced'),
            Icon: CircleMinusIcon,
            tone: 'text-muted-foreground',
          }
        : null;
  const title = t('title', { name: data.name });
  const rows: [string, ReactNode][] = [
    [t('what'), data.description],
    [
      t('servers'),
      data.servers.length === 0 ? t('noServers') : data.servers.join(', '),
    ],
    [
      t('tests'),
      <ol key="tests" className="flex list-decimal flex-col gap-1 ps-5">
        {data.tests.map((test, index) => (
          <li key={index}>
            <p className="whitespace-pre-wrap">{test.task}</p>
            <p className="text-muted-foreground whitespace-pre-wrap">
              {t('expected', { result: test.expected })}
            </p>
          </li>
        ))}
      </ol>,
    ],
  ];
  return (
    <div
      role="group"
      aria-label={tAgents('decision.groupAction', { tool: title })}
      data-slot="decision-card"
      data-variant="plan"
      className={frameClass(outcome)}
    >
      <CardHeader outcome={outcome} createdAt={data.createdAt} />
      <h3 className="text-base font-semibold break-words">{title}</h3>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 max-[30rem]:grid-cols-1">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground pt-0.5 text-xs leading-4 font-medium">
              {label}
            </dt>
            <dd className="text-foreground text-sm leading-5 break-words whitespace-pre-wrap">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {capUsd !== null && (
        <p className={HINT_CLASS}>
          {t('note', { cap: format.number(capUsd, 'usd') })}
        </p>
      )}
      {action.failure !== null && outcome === null && (
        <ErrorLine>{action.failure}</ErrorLine>
      )}
      {plan.state === 'waiting' && (
        <>
          <div className={TRAINER_ACTIONS_CLASS}>
            <DecisionButton
              label={t('confirm')}
              variant="default"
              pressed={action.pressed === 'confirm'}
              busy={action.pressed !== null}
              onClick={() =>
                void action.run(
                  'confirm',
                  async () => feed?.send(t('confirm'), undefined, QUIET),
                  () => tAgents('decision.sendFailed'),
                )
              }
            />
          </div>
          <p className={HINT_CLASS}>{t('hint')}</p>
        </>
      )}
    </div>
  );
}

/** The trainer's plan in the feed (compact-card.md, «План тренера»): its title, "Trainer's plan" and «Открыть». */
export function PlanCompact({
  data,
  onOpen,
}: {
  data: PlanPartData;
  onOpen: OpenCard;
}) {
  const t = useTranslations('chat');
  return (
    <CompactCard
      Icon={ListChecks}
      name={t('testRun.plan.title', { name: data.name })}
      line={t('compactCard.trainerPlan')}
      onOpen={onOpen}
    />
  );
}

function usePlan(
  threadId: string | null,
  key: TrainerCardKey,
): Resource<PlanPartData | null> {
  const run = useRun();
  const plan = run?.plans.find((p) => p.callId === key.callId);
  return joined(useTrainerCall(threadId, key), ({ call, createdAt }) =>
    plan === undefined
      ? null
      : planPart(plan, call, { createdAt, seq: key.seq }),
  );
}

/** FW-05: the plan tab — the whole decision card with its buttons; its outcome comes with the conversation (AC-04.4). */
export function PlanTab({
  threadId,
  plan,
  onClose,
}: {
  threadId: string | null;
  plan: TrainerCardKey;
  onClose: () => void;
}) {
  const read = usePlan(threadId, plan);
  return (
    <TabState resource={read} gone="other" onClose={onClose}>
      {(data) => <PlanCard data={data} />}
    </TabState>
  );
}
