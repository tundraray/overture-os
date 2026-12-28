'use client';

import { useLocale } from 'next-intl';
import { useRecordNamed } from '@/features/chat/cards/launch-context';
import { RecordLabel } from '@/features/library/record-label';
import { useResource } from '@/hooks/use-resource';
import { BriefLearningNote, builtinName } from '@overture-os/ui';
import { libraryApi } from '@/features/library/library-api';
import { recordPath } from '@/lib/shell-route';

/**
 * RN-05, deep-agents MC-22: "Brief · {name}" by the name of the brief's content (design-web.md);
 * under it the label of the deep agent record that name starts, from the live list (the
 * run's origin does not exist before the confirmation), none for a temporary one.
 */
export function BriefRecordLabel({ deepAgentName }: { deepAgentName: string }) {
  const locale = useLocale();
  const found = useRecordNamed('deep_agent', deepAgentName);
  const live =
    found == null ? found : { ...found, name: builtinName(found, locale) };
  return live == null ? null : (
    <RecordLabel summary={live} variant="under" href={recordPath(live.id)} />
  );
}

/**
 * SL-02, MC-9 (self-learning design-web.md, KD-6) for the deep agent record the brief's name starts; a
 * temporary deep agent has no record and learns nothing, so it has no line.
 */
export function SelfLearningNote({ deepAgentName }: { deepAgentName: string }) {
  const found = useRecordNamed('deep_agent', deepAgentName);
  return found == null ? null : <SelfLearningLine deepAgentId={found.id} />;
}

/**
 * The summary in the library list carries no content, so the deep agent's record is read once on mount. While
 * the read is in flight, when it fails (the log is `useResource`'s) and when the flag is off there is no line,
 * and the card decides as before (DC-4).
 */
function SelfLearningLine({ deepAgentId }: { deepAgentId: string }) {
  const record = useResource(
    () => libraryApi.get(deepAgentId),
    deepAgentId,
    'library',
  );
  const learns =
    record.data?.kind === 'deep_agent' && record.data.content.selfLearning;
  if (!learns) return null;
  return <BriefLearningNote />;
}
