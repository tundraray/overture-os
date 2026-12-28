'use client';
import {
  InstructionsCard as SharedInstructionsCard,
  type WaitingCardProps,
} from '@overture-os/ui';
import { logger } from '@/lib/logger';

export function InstructionsCard(props: WaitingCardProps) {
  return <SharedInstructionsCard {...props} logger={logger} />;
}
