'use client';

import { useLocale } from 'use-intl';
import { LanguageSchema } from '@overture-os/contracts';
import { useStore } from 'zustand';
import type { DefinitionRecordLabel } from '../../agent-definition-view';
import { builtinName } from '../../builtin-name';
import { useShellServices } from '../../lib/shell/shell-services';
import { RecordLabel } from './record-label';

export function useDefinitionRecordLabel(
  recordHref?: (id: string) => string,
): DefinitionRecordLabel {
  const locale = LanguageSchema.parse(useLocale());
  const { libraryIndex } = useShellServices();
  const records = useStore(libraryIndex, (state) => state.records);
  return (id) => {
    const summary = records?.get(id);
    return (
      summary && {
        name: builtinName(summary, locale),
        label: (
          <RecordLabel
            variant="row"
            summary={summary}
            href={recordHref?.(id)}
          />
        ),
      }
    );
  };
}
