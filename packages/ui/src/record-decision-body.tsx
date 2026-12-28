'use client';
import type { ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import {
  pinnedRecordIds,
  type LibraryRecordCard,
} from '@overture-os/contracts';
import {
  AgentDefinitionView,
  type DefinitionRecordLabel,
} from './agent-definition-view';
import { StateBadge } from './state-badge';
import { changedFields, type RecordDefinition } from './record-changes';

type AgentCardDefinition = Extract<
  RecordDefinition,
  { kind: 'agent' | 'deep_agent' }
>;
/** A record card as it reads: the definition after a create or an edit, the saved one before an edit or a delete. */
type RecordView =
  | { action: 'create'; card: LibraryRecordCard; next: AgentCardDefinition }
  | {
      action: 'edit';
      card: LibraryRecordCard;
      previous: AgentCardDefinition;
      next: AgentCardDefinition;
    }
  | {
      action: 'delete';
      card: LibraryRecordCard;
      previous: AgentCardDefinition;
    };

function definitionOf(
  card: LibraryRecordCard,
  side: 'next' | 'previous',
): AgentCardDefinition | null {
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

/** The definition shown for this record change. */
function recordViewOf(card: LibraryRecordCard): RecordView | null {
  const next = definitionOf(card, 'next');
  const previous = definitionOf(card, 'previous');
  if (card.action === 'create' && next !== null)
    return { action: 'create', card, next };
  if (card.action === 'edit' && next !== null && previous !== null)
    return { action: 'edit', card, previous, next };
  if (card.action === 'delete' && previous !== null)
    return { action: 'delete', card, previous };
  return null;
}

/**
 * The body of "Record" (decision-card.md, Variants): the name and the definition in its card variant on a create; the
 * definition in its edit variant with what the edit changes on an edit — a new name stands above it, marked, since the
 * definition has no name row; the record label, its description and the phrase on a delete.
 */
export function RecordDecisionBody({
  card,
  recordLabel = () => undefined,
  deletedLabel,
}: {
  card: LibraryRecordCard;
  recordLabel?: DefinitionRecordLabel;
  deletedLabel?: (chip: {
    id: string;
    kind: LibraryRecordCard['kind'];
    name: string;
  }) => ReactNode;
}) {
  const view = recordViewOf(card);
  const t = useTranslations('agents.recordCard');
  if (view === null) return null;
  if (view.action === 'create') {
    return (
      <div className="@container flex flex-col gap-2">
        <p className="text-foreground text-ui font-medium break-words">
          {view.next.name}
        </p>
        {view.card.system && (
          <p className="text-muted-foreground text-body">
            {t('systemAudience')}
          </p>
        )}
        <AgentDefinitionView
          recordLabel={recordLabel}
          definition={view.next}
          missingRights={[]}
          variant="card"
        />
      </div>
    );
  }
  if (view.action === 'edit') {
    return (
      <div className="@container flex flex-col gap-2">
        {view.previous.name !== view.next.name && (
          <p className="text-foreground flex flex-wrap items-center gap-1.5 text-ui font-medium break-words">
            {view.next.name}
            <StateBadge variant="source">{t('changed')}</StateBadge>
          </p>
        )}
        <AgentDefinitionView
          recordLabel={recordLabel}
          definition={view.next}
          missingRights={[]}
          variant="edit"
          changes={changedFields(view.previous, view.next)}
        />
      </div>
    );
  }
  return (
    <>
      {deletedLabel?.({
        id: card.recordId,
        kind: card.kind,
        name: view.previous.name,
      }) ?? (
        <p className="text-muted-foreground text-caption font-medium">
          {view.previous.name}
        </p>
      )}
      <p className="text-foreground text-ui break-words whitespace-pre-wrap">
        {view.previous.description}
      </p>
      <p className="text-muted-foreground text-caption font-medium">
        {t('deleteNote', { kind: view.card.kind })}
      </p>
    </>
  );
}
