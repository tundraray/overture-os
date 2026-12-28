'use client';
import {
  OfferCard as SharedOfferCard,
  type WaitingCardProps,
} from '@overture-os/ui';
import { RecordLabel } from '@/features/library/record-label';
import { recordPath } from '@/lib/shell-route';
import { logger } from '@/lib/logger';

export function OfferCard(props: WaitingCardProps) {
  return (
    <SharedOfferCard
      {...props}
      logger={logger}
      renderAgent={(agent) => (
        <RecordLabel variant="row" chip={agent} href={recordPath(agent.id)} />
      )}
    />
  );
}
