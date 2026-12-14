'use client';

import { useTranslations } from 'next-intl';
import {
  LIBRARY_RECORD_CONFIRMATION,
  type Confirmation,
  type LibraryRecordCard,
  pinnedRecordIds,
} from '@overture-os/contracts';
import { DefinitionView } from '@/features/library/definition-view';
import { RecordLabel } from '@/features/library/record-label';
import { StateBadge } from '@/components/state-badge';
import { recordCardOf } from '@/features/chat/feed/to-feed';
import {
  changedFields,
  type RecordDefinition,
} from '@/features/library/record-rules';
import { logger } from '@/lib/logger';
import type { AgentsTranslator } from '@/i18n/catalog';

/** A record card as it reads: the definition after a create or an edit, the saved one before an edit or a delete. */
type RecordView =
  | { action: 'create'; card: LibraryRecordCard; next: RecordDefinition }
  | {
      action: 'edit';
      card: LibraryRecordCard;
      previous: RecordDefinition;
      next: RecordDefinition;
    }
  | { action: 'delete'; card: LibraryRecordCard; previous: RecordDefinition };

function definitionOf(
  card: LibraryRecordCard,
  side: 'next' | 'previous',
): RecordDefinition | null {
  if (card.kind === 'agent') {
    const text = card[side];
    return text === null
      ? null
      : {
          name: text.name,
          description: text.description,
          kind: 'agent',
          content: {
            ...text.content,
            skills: pinnedRecordIds(text.content.skills),
          },
        };
  }
  const text = card[side];
  return text === null
    ? null
    : {
        name: text.name,
        description: text.description,
        kind: 'deep_agent',
        content: {
          ...text.content,
          skills: pinnedRecordIds(text.content.skills),
        },
      };
}

/**
 * The record of a `library.record` confirmation (DA-11); null for any other request. Content outside the contract
 * is warned about, and the card then shows the request as an action (tool and arguments), which can still be decided.
 */
export function recordViewOf(confirmation: Confirmation): RecordView | null {
  if (confirmation.kind !== LIBRARY_RECORD_CONFIRMATION) return null;
  const card = recordCardOf(confirmation);
  const next = card === null ? null : definitionOf(card, 'next');
  const previous = card === null ? null : definitionOf(card, 'previous');
  if (card?.action === 'create' && next !== null)
    return { action: 'create', card, next };
  if (card?.action === 'edit' && next !== null && previous !== null)
    return { action: 'edit', card, previous, next };
  if (card?.action === 'delete' && previous !== null)
    return { action: 'delete', card, previous };
  logger.warn('[web-feed] record confirmation outside the contract', {
    decisionId: confirmation.decisionId,
  });
  return null;
}

/** MC-24: "Create agent", "Change “{name}”", "Delete “{name}”" — the action in words, the saved name. */
export function recordHeading(t: AgentsTranslator, view: RecordView): string {
  if (view.action === 'create')
    return t('recordCard.create', { kind: view.card.kind });
  return t(view.action === 'edit' ? 'recordCard.edit' : 'recordCard.delete', {
    name: view.previous.name,
  });
}

/**
 * The body of "Record" (decision-card.md, Variants): the name and the definition in its card variant on a create; the
 * definition in its edit variant with what the edit changes on an edit — a new name stands above it, marked, since the
 * definition has no name row; the record label, its description and the phrase on a delete.
 */
export function RecordBody({ view }: { view: RecordView }) {
  const t = useTranslations('agents.recordCard');
  if (view.action === 'create') {
    return (
      <>
        <p className="text-foreground text-ui font-medium break-words">
          {view.next.name}
        </p>
        {view.card.system && (
          <p className="text-muted-foreground text-body">
            {t('systemAudience')}
          </p>
        )}
        <DefinitionView
          definition={view.next}
          missingRights={[]}
          variant="card"
        />
      </>
    );
  }
  if (view.action === 'edit') {
    return (
      <>
        {view.previous.name !== view.next.name && (
          <p className="text-foreground flex flex-wrap items-center gap-1.5 text-ui font-medium break-words">
            {view.next.name}
            <StateBadge variant="source">{t('changed')}</StateBadge>
          </p>
        )}
        <DefinitionView
          definition={view.next}
          missingRights={[]}
          variant="edit"
          changes={changedFields(view.previous, view.next)}
        />
      </>
    );
  }
  return (
    <>
      <RecordLabel
        chip={{
          id: view.card.recordId,
          kind: view.card.kind,
          name: view.previous.name,
        }}
        variant="under"
      />
      <p className="text-foreground text-ui break-words whitespace-pre-wrap">
        {view.previous.description}
      </p>
      <p className="text-muted-foreground text-caption font-medium">
        {t('deleteNote', { kind: view.card.kind })}
      </p>
    </>
  );
}
