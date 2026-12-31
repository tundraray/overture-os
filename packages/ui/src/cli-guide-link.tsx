'use client';

import { ExternalLinkIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';

import { cliNameOf } from '@overture-os/client';
import type { CliExecutor } from '@overture-os/contracts';

import { AnswerLink } from './answer-link';
import { CLI_COMMANDS } from './cli-commands';
import { LINK_CLASS } from './markdown-classes';

/** How to install the program, in the browser. */
export function GuideLink({ executor }: { executor: CliExecutor }) {
  const t = useTranslations('errors.cliFailure');
  return (
    <AnswerLink
      policy={{ kind: 'new-tab', href: CLI_COMMANDS[executor].guideUrl }}
      className={`${LINK_CLASS} inline-flex items-center gap-1`}
    >
      {t('guide', { cli: cliNameOf(executor) })}
      <ExternalLinkIcon aria-hidden className="size-3.5" />
    </AnswerLink>
  );
}
