'use client';

import { useLocale, useTranslations } from 'next-intl';
import {
  AGENTS_BRIEF_CONFIRMATION,
  type Confirmation,
} from '@overture-os/contracts';
import { InfoIcon } from 'lucide-react';
import { z } from 'zod';
import { useRecordNamed } from '@/features/chat/cards/launch-context';
import { RecordLabel } from '@/features/library/record-label';
import { useResource } from '@/hooks/use-resource';
import { BRIEF_PARTS } from '@/lib/agent-format';
import { builtinName } from '@/i18n/builtin-name';
import { libraryApi } from '@/features/library/library-api';
import { briefTitleName } from '@/features/library/record-rules';
import { logger } from '@/lib/logger';
import { recordPath } from '@/lib/shell-route';

export type BriefField = (typeof BRIEF_PARTS)[number];
export type BriefText = Record<BriefField, string>;

/**
 * `start_deep_agent` arguments as the confirmation carries them, and the brief card content of the same
 * shape: the deep agent's name travels inside `args` and goes back unchanged with the three fields
 * (design-runtime.md).
 */
const BriefSchema = z.object({
  deepAgent: z.string().min(1),
  question: z.string(),
  boundaries: z.string(),
  result: z.string(),
});

/** The call's files (conversation-files KD-6): an edited brief sends them back unchanged, the card does not show them. */
const BriefArgsSchema = BriefSchema.extend({
  files: z.array(z.string()).optional(),
});

type Brief = {
  deepAgent: string;
  files: readonly string[] | undefined;
  text: BriefText;
};

export const pickText = (value: BriefText): BriefText => ({
  question: value.question,
  boundaries: value.boundaries,
  result: value.result,
});

/**
 * The brief of an `agents.brief` confirmation; null when the shape is not the built one, and the card
 * then shows the request as an action (tool and arguments), which can still be decided.
 */
export function briefOf(confirmation: Confirmation): Brief | null {
  if (confirmation.kind !== AGENTS_BRIEF_CONFIRMATION) return null;
  const args = BriefArgsSchema.safeParse(confirmation.args);
  const content = BriefSchema.safeParse(confirmation.content);
  if (!args.success || !content.success) {
    logger.warn('[web-feed] brief confirmation outside the contract', {
      decisionId: confirmation.decisionId,
      argsValid: args.success,
      contentValid: content.success,
    });
    return null;
  }
  return {
    deepAgent: args.data.deepAgent,
    files: args.data.files,
    text: pickText(content.data),
  };
}

/**
 * RN-05, deep-agents MC-22: "Brief · {name}" by the name of the brief's content (design-web.md);
 * under it the label of the deep agent record that name starts, from the live list (the
 * run's origin does not exist before the confirmation), none for a temporary one.
 */
export function BriefHeading({ deepAgentName }: { deepAgentName: string }) {
  const locale = useLocale();
  const tLibrary = useTranslations('library');
  const found = useRecordNamed('deep_agent', deepAgentName);
  const live =
    found == null ? found : { ...found, name: builtinName(found, locale) };
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <h3 className="text-heading font-semibold break-words">
        {briefTitleName(tLibrary, deepAgentName)}
      </h3>
      {live != null && (
        <RecordLabel
          summary={live}
          variant="under"
          href={recordPath(live.id)}
        />
      )}
    </div>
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
