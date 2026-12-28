'use client';
import type { LibraryRecordCard } from '@overture-os/contracts';
import { RecordDecisionBody } from '@overture-os/ui';
import { useDefinitionRecordLabel } from '@/features/library/definition-view';
import { RecordLabel } from '@/features/library/record-label';

export function RecordBody({ card }: { card: LibraryRecordCard }) {
  const recordLabel = useDefinitionRecordLabel();
  return (
    <RecordDecisionBody
      card={card}
      recordLabel={recordLabel}
      deletedLabel={(chip) => <RecordLabel variant="under" chip={chip} />}
    />
  );
}
