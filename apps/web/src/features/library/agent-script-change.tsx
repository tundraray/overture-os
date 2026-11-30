'use client';

import { useTranslations } from 'next-intl';
import type { Script } from '@overture-os/contracts';
import { CAPTION } from '@/components/admin-form';
import { StateBadge } from '@/components/state-badge';
import { cn } from 'cn';

/** The script's name, class, description and "Called by · Input" line (agent-script.md, parts 1–5). */
export function ScriptHead({
  script,
  mark,
  inSkill = false,
}: {
  script: Script;
  mark?: string;
  /** The in-a-skill variant (agent-script.md): a skill's script has no owner, so the line holds only its input. */
  inSkill?: boolean;
}) {
  const t = useTranslations('library.scripts');
  const input =
    script.input === '' ? null : t('input', { input: script.input });
  const caller = inSkill
    ? null
    : script.owner === null
      ? t('callerSelf')
      : t('callerSubagent', { name: script.owner });
  const line = [caller, input].filter((part) => part !== null).join(' · ');
  return (
    <>
      <div className="flex min-w-0 items-center gap-2">
        <span
          className="text-foreground min-w-0 truncate font-mono text-sm leading-5"
          title={script.name}
        >
          {script.name}
        </span>
        <StateBadge variant="source">{t(`class.${script.class}`)}</StateBadge>
        {mark !== undefined && <StateBadge variant="source">{mark}</StateBadge>}
      </div>
      <p className="text-foreground text-sm leading-5 break-words">
        {script.description}
      </p>
      {line !== '' && (
        <p className={cn(CAPTION, 'text-muted-foreground break-words')}>
          {line}
        </p>
      )}
    </>
  );
}

/**
 * The change variant (agent-script.md): a script in a training result, marked new, changed or removed, its code in
 * blocks "Before" and "After", one under the other, as they are.
 */
export function AgentScriptChange({
  before,
  after,
}: {
  before: Script | null;
  after: Script | null;
}) {
  const t = useTranslations('library.scripts');
  const shown = after ?? before;
  if (shown === null) return null;
  const mark =
    before === null
      ? t('change.new')
      : after === null
        ? t('change.removed')
        : t('change.changed');
  const column = (label: string, script: Script | null) =>
    script !== null && (
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className={cn(CAPTION, 'text-muted-foreground')}>{label}</p>
        <pre className="bg-muted text-foreground overflow-x-auto rounded-md p-2.5 font-mono text-[13px] leading-5 whitespace-pre-wrap">
          {script.code}
        </pre>
      </div>
    );
  return (
    <article aria-label={shown.name} className="flex flex-col gap-1 py-3">
      <ScriptHead script={shown} mark={mark} />
      <div className="flex flex-col gap-2">
        {column(t('change.before'), before)}
        {column(t('change.after'), after)}
      </div>
    </article>
  );
}
