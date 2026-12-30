'use client';

import { useLocale } from 'use-intl';

import { recordPath } from '@overture-os/client';
import { LanguageSchema, type Confirmation } from '@overture-os/contracts';

import { builtinName } from '../../../builtin-name';
import { RecordLabel } from '../../library/record-label';

/**
 * The asking agent's record under the stack's head (RN-04): the head is one line, so the label opens the body; the
 * chat's own request has none.
 */
export function OriginLabel({
  confirmation,
  byChat,
}: {
  confirmation: Confirmation;
  byChat: boolean;
}) {
  const locale = LanguageSchema.parse(useLocale());
  if (byChat || confirmation.origin === null) return null;
  return (
    <RecordLabel
      origin={{
        ...confirmation.origin,
        name: builtinName(confirmation.origin, locale),
      }}
      variant="under"
      href={recordPath(confirmation.origin.recordId)}
    />
  );
}
