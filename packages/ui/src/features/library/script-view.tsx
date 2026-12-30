'use client';

import { useId, useState, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import type { Script, SkillScript } from '@overture-os/contracts';

import { CAPTION } from '../../documents/form-parts';
import { CodeLines, DisclosureButton } from '../../script-toggle';
import { cn } from '../../utils';

import { ScriptHead, scriptParts } from './agent-script-change';

/** The on-a-card variant: the script with its code collapsed and, for whoever edits the agent, its actions. */
export function ScriptView({
  script,
  actions,
  inSkill = false,
}: {
  script: Script;
  actions: ReactNode;
  inSkill?: boolean;
}) {
  const t = useTranslations('library.scripts');
  const [open, setOpen] = useState(false);
  const blocksId = useId();
  return (
    <article aria-label={script.name} className="flex flex-col gap-1 py-3">
      <ScriptHead script={script} inSkill={inSkill} />
      {/* Narrower than 768 px the actions go under the code, which keeps the whole width. */}
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <DisclosureButton
            open={open}
            controls={blocksId}
            onToggle={() => setOpen((value) => !value)}
          >
            {t(open ? 'hideSchemas' : 'showSchemas')}
          </DisclosureButton>
          {open && (
            <div id={blocksId} className="flex flex-col gap-2">
              {scriptParts(script).map(
                ({ part, text }) =>
                  text !== null && (
                    <div key={part} className="flex min-w-0 flex-col gap-1">
                      <p className={cn(CAPTION, 'text-muted-foreground')}>
                        {t(`fields.${part}`)}
                      </p>
                      <CodeLines
                        text={text}
                        label={t(`fields.${part}`)}
                        density="ui"
                      />
                    </div>
                  ),
              )}
            </div>
          )}
        </div>
        {actions}
      </div>
    </article>
  );
}

/** A skill's script as the shared form and view hold it: a skill's script has no owner. */
export const asScript = (script: SkillScript): Script => ({
  ...script,
  owner: null,
});

/** "Scripts" on a skill's page (skill-record.md): the on-a-card variant without actions. */
export function SkillScriptsView({
  scripts,
}: {
  scripts: readonly SkillScript[];
}) {
  return (
    <div className="divide-border flex flex-col divide-y">
      {scripts.map((script) => (
        <ScriptView
          key={script.name}
          script={asScript(script)}
          inSkill
          actions={null}
        />
      ))}
    </div>
  );
}
