'use client';

import { InfoIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'use-intl';
import { LanguageSchema } from '@overture-os/contracts';
import { libraryApi, recordPath } from '@overture-os/client';
import { useResource } from '../../../../use-resource';
import { builtinName } from '../../../../builtin-name';
import { useRecordNamed } from '../launch-context';
import { RecordLabel } from '../../../library/record-label';
import { useReadErrors } from '../../../../read-errors';

/**
 * RN-05, deep-agents MC-22: "Brief · {name}" by the name of the brief's content (design-web.md);
 * under it the label of the deep agent record that name starts, from the live list (the
 * run's origin does not exist before the confirmation), none for a temporary one.
 */
export function BriefRecordLabel({ deepAgentName }: { deepAgentName: string }) {
  const locale = LanguageSchema.parse(useLocale());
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
  const t = useTranslations('agents');
  const record = useResource(
    () => libraryApi.get(deepAgentId),
    deepAgentId,
    'library',
    useReadErrors(),
  );
  const learns =
    record.data?.kind === 'deep_agent' && record.data.content.selfLearning;
  if (!learns) return null;
  return (
    <p className="text-foreground flex items-start gap-1.5 text-caption font-medium">
      <InfoIcon aria-hidden className="text-info mt-px size-3.5 shrink-0" />
      {t('decision.selfLearning')}
    </p>
  );
}
