'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import type { Script, TypedField } from '@overture-os/contracts';

import { CAPTION, StateBadge } from '../../elements';
import { cn } from '../../lib';

/** A schema as its field and its block show it: the list of fields in JSON. */
export const schemaText = (fields: readonly TypedField[]): string =>
  JSON.stringify(fields, null, 2);

/** The parts of a script shown as code blocks, in order; `null` — the script has no result schema. */
export function scriptParts(script: Script) {
  return [
    { part: 'inputSchema', text: schemaText(script.inputFields) },
    {
      part: 'outputSchema',
      text:
        script.outputFields === null ? null : schemaText(script.outputFields),
    },
    { part: 'code', text: script.code },
  ] as const;
}

const fieldNames = (fields: readonly TypedField[]): string =>
  fields.map(({ name }) => name).join(', ');

type ScriptsTranslator = ReturnType<typeof useTranslations<'library.scripts'>>;

const callerText = (t: ScriptsTranslator, owner: string | null): string =>
  owner === null ? t('callerSelf') : t('callerSubagent', { name: owner });

function changeMark(
  t: ScriptsTranslator,
  before: Script | null,
  after: Script | null,
): string {
  if (before === null) return t('change.new');

  return after === null ? t('change.removed') : t('change.changed');
}

/** The script's name, class, description, "Called by", input and result lines (agent-script.md). */
export function ScriptHead({
  script,
  mark,
  inSkill = false,
}: {
  script: Script;
  mark?: string;
  /** The in-a-skill variant (agent-script.md): a skill's script has no owner, so it has no "Called by" part. */
  inSkill?: boolean;
}) {
  const t = useTranslations('library.scripts');

  const mono = (chunks: ReactNode) => (
    <span className="font-mono">{chunks}</span>
  );

  const caller = inSkill ? null : callerText(t, script.owner);

  return (
    <>
      <div className="flex min-w-0 items-center gap-2">
        <span
          className="text-foreground min-w-0 truncate font-mono text-ui"
          title={script.name}
        >
          {script.name}
        </span>
        <StateBadge variant="source">{t(`class.${script.class}`)}</StateBadge>
        {mark !== undefined && <StateBadge variant="source">{mark}</StateBadge>}
      </div>
      <p className="text-foreground text-ui break-words">
        {script.description}
      </p>
      <p className={cn(CAPTION, 'text-muted-foreground break-words')}>
        {caller !== null && `${caller} · `}
        {script.inputFields.length === 0
          ? t('inputNone')
          : t.rich('input', { fields: fieldNames(script.inputFields), mono })}
      </p>
      {script.outputFields !== null && (
        <p className={cn(CAPTION, 'text-muted-foreground break-words')}>
          {t.rich('output', { fields: fieldNames(script.outputFields), mono })}
        </p>
      )}
    </>
  );
}

/**
 * The change variant (agent-script.md): a script in a training result, marked new, changed or removed; its code and
 * each changed schema in blocks "Before" and "After", one under the other; an unchanged part is not shown.
 */
export function AgentScriptChange({
  heading: Heading,
  before,
  after,
}: {
  /** The level of the part headings, one below the heading the caller places the change under. */
  heading: 'h3' | 'h5';
  before: Script | null;
  after: Script | null;
}) {
  const t = useTranslations('library.scripts');
  const shown = after ?? before;
  if (shown === null) return null;

  const mark = changeMark(t, before, after);

  const beforeParts = before === null ? null : scriptParts(before);
  const afterParts = after === null ? null : scriptParts(after);

  const block = (label: string, text: string | null) =>
    text !== null && (
      <div className="flex min-w-0 flex-col gap-1">
        <p className={cn(CAPTION, 'text-muted-foreground')}>{label}</p>
        <pre className="bg-muted text-foreground overflow-x-auto rounded-md p-2.5 font-mono text-ui whitespace-pre-wrap">
          {text}
        </pre>
      </div>
    );

  return (
    <article aria-label={shown.name} className="flex flex-col gap-1 py-3">
      <ScriptHead script={shown} mark={mark} />
      {scriptParts(shown).map(({ part }, index) => {
        const was = beforeParts?.[index].text ?? null;
        const now = afterParts?.[index].text ?? null;
        if (was === now) return null;

        return (
          <section
            key={part}
            aria-label={t(`fields.${part}`)}
            className="flex flex-col gap-2"
          >
            <Heading className="text-foreground text-ui font-medium">
              {t(`fields.${part}`)}
            </Heading>
            {block(t('change.before'), was)}
            {block(t('change.after'), now)}
          </section>
        );
      })}
    </article>
  );
}
