'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { CircleCheckIcon, CircleMinusIcon, UserSearch } from 'lucide-react';
import {
  CardHeader,
  DecisionButton,
  ErrorLine,
  frameClass,
  type Outcome,
} from '@/features/chat/cards/card-parts';
import { RecordLabel, useLiveRecord } from '@/features/library/record-label';
import { formatListTime } from '@/i18n/formats';
import { useFeed } from '@/features/chat/feed/feed-context';
import { type OfferPartData } from '@/features/chat/feed/to-feed';
import { CompactCard, type OpenCard } from '@/features/chat/cards/compact-card';
import { TabState } from '@/components/tab-state';
import type { Resource } from '@/hooks/use-resource';
import { describeLibraryError } from '@/features/library/library-errors';
import { recordPath } from '@/lib/shell-route';
import {
  useTakeAgent,
  useCardAction,
  TRAINER_ACTIONS_CLASS,
  HINT_CLASS,
  QUIET,
  TrainerCardKey,
  useTrainerCall,
  useRun,
  joined,
} from '@/features/training/trainer-parts';

/** "There is a similar agent" (CT-07, MC-15): the agent found by the trainer; "Create a new one" answers as a message would. */
function OfferCard({ data }: { data: OfferPartData }) {
  const t = useTranslations('chat.testRun.offer');
  const tAgents = useTranslations('agents');
  const tErrors = useTranslations('errors');
  const format = useFormatter();
  const feed = useFeed();
  const take = useTakeAgent();
  const action = useCardAction<'take' | 'create'>();
  const { offer } = data;
  // The agent passes the chip rule, so it is in the employee's library list once that is read (KD-4).
  const live = useLiveRecord(offer.agentId);

  const time = formatListTime(format, offer.at ?? data.createdAt);
  const outcome: Outcome | null =
    offer.state === 'taken'
      ? {
          kind: 'approved',
          text: t('taken', { time }),
          Icon: CircleCheckIcon,
          tone: 'text-success',
        }
      : offer.state === 'declined'
        ? {
            kind: 'rejected',
            text: t('declined', { time }),
            Icon: CircleMinusIcon,
            tone: 'text-muted-foreground',
          }
        : null;
  const busy = action.pressed !== null;
  return (
    <div
      role="group"
      aria-label={tAgents('decision.groupAction', { tool: t('title') })}
      data-slot="decision-card"
      data-variant="offer"
      className={frameClass(outcome)}
    >
      <CardHeader outcome={outcome} createdAt={data.createdAt} />
      <h3 className="text-base font-semibold">{t('title')}</h3>
      {live != null && (
        <RecordLabel summary={live} variant="row" href={recordPath(live.id)} />
      )}
      {action.failure !== null && outcome === null && (
        <ErrorLine>{action.failure}</ErrorLine>
      )}
      {offer.state === 'waiting' && (
        <>
          <div className={TRAINER_ACTIONS_CLASS}>
            <DecisionButton
              label={t('take')}
              variant="default"
              pressed={action.pressed === 'take'}
              busy={busy}
              onClick={() =>
                void action.run(
                  'take',
                  take,
                  (error) =>
                    describeLibraryError(tErrors, error, { where: 'take' })
                      .text,
                )
              }
            />
            <DecisionButton
              label={t('create')}
              variant="outline"
              pressed={action.pressed === 'create'}
              busy={busy}
              onClick={() =>
                void action.run(
                  'create',
                  async () => feed?.send(t('create'), undefined, QUIET),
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

/** The similar agent in the feed (compact-card.md, «Похожий агент»): the agent's name, "Similar agent · {author}". */
export function OfferCompact({
  data,
  onOpen,
}: {
  data: OfferPartData;
  onOpen: OpenCard;
}) {
  const t = useTranslations('chat');
  const live = useLiveRecord(data.offer.agentId);
  const author = live?.author?.name ?? null;
  return (
    <CompactCard
      Icon={UserSearch}
      name={live?.name ?? t('testRun.offer.title')}
      line={
        author === null
          ? t('compactCard.similarAgentNoAuthor')
          : t('compactCard.similarAgent', { author })
      }
      onOpen={onOpen}
    />
  );
}

function useOffer(
  threadId: string | null,
  key: TrainerCardKey,
): Resource<OfferPartData | null> {
  const run = useRun();
  const offer = run?.offer?.callId === key.callId ? run.offer : null;
  return joined(useTrainerCall(threadId, key), ({ createdAt }) =>
    offer === null ? null : { offer, createdAt, seq: key.seq },
  );
}

/** FW-05: the offer tab — the whole decision card with its buttons (AC-04.4). */
export function OfferTab({
  threadId,
  offer,
  onClose,
}: {
  threadId: string | null;
  offer: TrainerCardKey;
  onClose: () => void;
}) {
  const read = useOffer(threadId, offer);
  return (
    <TabState resource={read} gone="other" onClose={onClose}>
      {(data) => <OfferCard data={data} />}
    </TabState>
  );
}
