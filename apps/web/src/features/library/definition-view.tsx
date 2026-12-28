'use client';

import {
  AgentDefinitionView,
  builtinName,
  DefinitionLongText,
  DefinitionRow,
  definitionMarks,
  type DefinitionRecordLabel,
  type DefinitionMarks,
  type ChangedField,
} from '@overture-os/ui';
import { Info } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { ComponentProps, ReactNode } from 'react';
import { useStore } from 'zustand';
import {
  type ConnectedSkill,
  type MissingRight,
  type RecordBody,
  type SkillContent,
} from '@overture-os/contracts';

import { useShellServices } from '@/lib/shell/shell-services';
import { RecordLabel } from '@/features/library/record-label';
import { SkillScriptsView } from '@/features/library/agent-script';
import { type ModelNames } from '@overture-os/client';
import type { RecipientNote } from '@/features/library/record-rules';

/**
 * The card variant — a decision card that creates a record; the edit variant — one that edits it, with the changes marked;
 * the on-a-page variant — a record's page in the library or the panel; "Diagram" — the diagram panel beside the conversation.
 */
type AgentViewProps = ComponentProps<typeof AgentDefinitionView>;

/**
 * A record's kind and content as the view shows it: a saved version's or a form's alike, since an agent's skills
 * are shown from `connectedSkills`, never from its content.
 */
type ShownBody =
  | AgentViewProps['definition']
  | Extract<RecordBody, { kind: 'skill' | 'app' | 'plugin' }>;

type DefinitionViewProps = {
  /** `offerInChat` — a saved skill's auto-invocation, shown on its page; a decision card has none. */
  definition: {
    readonly description: string;
    readonly offerInChat?: boolean;
  } & ShownBody;
  /** What the viewer lacks to run the record: its servers are marked "not available to you". */
  missingRights: readonly MissingRight[];
  variant: AgentViewProps['variant'];
  /** Only on a colleague's record page. */
  recipient?: RecipientNote | null;
  /** The record page of an agent this agent may start; its label has no link without it. */
  recordHref?: (recordId: string) => string;
  /** The viewer's models and default chat model: models read by title, a record without its own model by the default. */
  modelNames?: ModelNames;
  /** The edit variant: what the edit changes against the saved version (`changedFields`). */
  changes?: readonly ChangedField[];
  /** The record's skills as its read names them (`connectedSkills`); the row "Skills" stands only with them. */
  connectedSkills?: readonly ConnectedSkill[];
  /** The owner's "Edit" under the row "Skills" (agent-guidance SP-02); with it the row stands even empty. */
  skillsAction?: ReactNode;
};

/**
 * A record's definition, read-only (design-system definition-view.md; custom-agents UXRD MC-9, MC-12;
 * deep-agents UXRD MC-26, MC-27). Instructions, subagent names and descriptions are other people's text:
 * rendered as plain text with the author's line breaks, never as markdown or HTML. A server is named as the
 * MCP registry names it, without a description (design-web.md, KD-8).
 */
export function DefinitionView({
  definition,
  missingRights,
  variant,
  recipient,
  recordHref,
  modelNames,
  changes = [],
  connectedSkills = [],
  skillsAction,
}: DefinitionViewProps) {
  const recordLabel = useDefinitionRecordLabel(recordHref);
  if (definition.kind === 'app' || definition.kind === 'plugin') return null;
  const skills =
    connectedSkills.length > 0 || skillsAction !== undefined ? (
      <SkillsRow
        skills={connectedSkills}
        recordLabel={recordLabel}
        action={skillsAction}
      />
    ) : null;
  return (
    <div className="@container flex flex-col gap-2">
      {recipient != null && <RecipientNoteView note={recipient} />}
      {definition.kind === 'skill' ? (
        <SkillRows
          description={definition.description}
          content={definition.content}
          offerInChat={definition.offerInChat}
          marks={definitionMarks(changes)}
        />
      ) : (
        <AgentDefinitionView
          definition={definition}
          variant={variant}
          changes={changes}
          missingRights={missingRights}
          recordLabel={recordLabel}
          modelNames={modelNames}
          skills={skills}
        />
      )}
    </div>
  );
}

/** The note to the recipient (definition-view.md, part 12; plugins MC-22). */
export function RecipientNoteView({ note }: { note: RecipientNote }) {
  const t = useTranslations('library');
  return (
    <div
      role="note"
      className="bg-info-subtle border-info-border flex gap-2 rounded-md border p-3"
    >
      <Info aria-hidden className="text-info mt-px size-4 shrink-0" />
      <p className="text-foreground text-caption font-medium">
        {t('definition.recipient', note)}
      </p>
    </div>
  );
}

/**
 * A skill (skill-record.md): "When to use" as a line, "Instructions" as long text whole
 * behind "Show all", a line per part "name — when to read" with its text behind the same unfolding, the
 * scripts in their on-a-card variant without actions, and the auto-invocation when the definition is a saved record's.
 */
function SkillRows({
  description,
  content,
  offerInChat,
  marks,
}: {
  description: string;
  content: SkillContent;
  offerInChat: boolean | undefined;
  marks: DefinitionMarks;
}) {
  const tLibrary = useTranslations('library');
  return (
    <dl className="flex flex-col gap-2">
      <DefinitionRow
        label={tLibrary('fields.whenToUse')}
        changed={marks.changed('description')}
      >
        <span className="break-words whitespace-pre-wrap">{description}</span>
      </DefinitionRow>
      {offerInChat !== undefined && (
        <DefinitionRow label={tLibrary('fields.offerInChat')}>
          {tLibrary(
            offerInChat
              ? 'skillFields.offerInChatValue'
              : 'skillFields.manualValue',
          )}
        </DefinitionRow>
      )}
      <SkillContentRows content={content} marks={marks} />
    </dl>
  );
}

/** A skill's text as its page reads it, without its description: a version's skill text has none. */
export function SkillContentView({ content }: { content: SkillContent }) {
  return (
    <dl className="@container flex flex-col gap-2">
      <SkillContentRows content={content} marks={definitionMarks([])} />
    </dl>
  );
}

function SkillContentRows({
  content,
  marks,
}: {
  content: SkillContent;
  marks: DefinitionMarks;
}) {
  const tLibrary = useTranslations('library');
  return (
    <>
      <DefinitionRow
        label={tLibrary('fields.prompt')}
        changed={marks.changed('prompt')}
      >
        <DefinitionLongText text={content.text} collapsible />
      </DefinitionRow>
      {content.parts.length > 0 && (
        <DefinitionRow
          label={tLibrary('fields.parts')}
          changed={marks.changed('parts')}
        >
          <ul className="flex flex-col gap-2">
            {content.parts.map((part) => (
              <li key={part.name} className="flex min-w-0 flex-col gap-1">
                <span className="break-words">
                  <span className="font-medium">{part.name}</span>
                  <span className="text-muted-foreground">
                    {' '}
                    — {part.description}
                  </span>
                </span>
                <DefinitionLongText text={part.text} collapsible />
              </li>
            ))}
          </ul>
        </DefinitionRow>
      )}
      {content.scripts.length > 0 && (
        <DefinitionRow
          label={tLibrary('fields.scripts')}
          changed={marks.changed('scripts')}
        >
          <SkillScriptsView scripts={content.scripts} />
        </DefinitionRow>
      )}
    </>
  );
}

/**
 * "Skills" (skill-picker.md): the server names only skills the viewer has, so each
 * is a label linking to its page, or its name and description while the library list is not read.
 */
function SkillsRow({
  skills,
  recordLabel,
  action,
}: {
  skills: readonly ConnectedSkill[];
  recordLabel: DefinitionRecordLabel;
  action?: ReactNode;
}) {
  const t = useTranslations('library');
  return (
    <DefinitionRow label={t('fields.skills')}>
      {skills.length === 0 && '—'}
      <ul className="flex flex-col gap-1 empty:hidden">
        {skills.map((skill) => {
          const label = recordLabel(skill.id)?.label;
          return (
            <li key={skill.id} className="min-w-0">
              {label === undefined ? (
                <span className="min-w-0 break-words">
                  <span className="font-medium">{skill.name}</span>
                  <span className="text-muted-foreground">
                    {' '}
                    — {skill.description}
                  </span>
                </span>
              ) : (
                label
              )}
            </li>
          );
        })}
      </ul>
      {action !== undefined && <div className="pt-1">{action}</div>}
    </DefinitionRow>
  );
}

export function useDefinitionRecordLabel(
  recordHref?: (id: string) => string,
): DefinitionRecordLabel {
  const locale = useLocale();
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
