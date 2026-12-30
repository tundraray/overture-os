'use client';

import type { ReactNode } from 'react';
import { ChevronDownIcon, ExternalLinkIcon, PlusIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'use-intl';
import type { CliReplyFailure } from '@overture-os/client';
import { AnswerLink } from '../../../answer-link';
import { Button } from '../../../button';
import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from '../../../collapsible-root';
import { formatComingTime } from '../../../formats';
import { useShellActions } from '../../../lib/shell/shell-actions';
import { LINK_CLASS } from '../../../markdown-classes';
import { ReplyErrorFrame } from '../../../reply-error';
import { CLI_COMMANDS } from './cli-commands';
import { useCli } from './use-cli';

/** The failures the conversation cannot go on after: only a new one helps. */
const ENDS_CONVERSATION: ReadonlySet<CliReplyFailure> = new Set([
  'cli_session_missing',
  'folder_unavailable',
]);

/**
 * The reply error block of a CLI's turn: what stopped it and the user's own step. It has no retry: the turn ran on the
 * user's computer, and he sends the message again himself.
 */
export function CliReplyError({
  reason,
  detail,
  resetAt,
}: {
  reason: CliReplyFailure;
  detail: string | null;
  resetAt: string | null;
}) {
  const t = useTranslations('errors.cliFailure');
  const { executor } = useCli();
  return (
    <ReplyErrorFrame>
      <p role="alert" className="text-foreground min-w-0">
        <FailureText reason={reason} detail={detail} resetAt={resetAt} />
      </p>
      {reason === 'cli_failed' && detail !== null && (
        <FailureDetails text={detail} />
      )}
      {reason === 'program_missing' && executor !== null && (
        <GuideLink href={CLI_COMMANDS[executor].guideUrl} />
      )}
      {ENDS_CONVERSATION.has(reason) && <NewChatButton label={t('newChat')} />}
    </ReplyErrorFrame>
  );
}

function FailureText({
  reason,
  detail,
  resetAt,
}: {
  reason: CliReplyFailure;
  detail: string | null;
  resetAt: string | null;
}): ReactNode {
  const t = useTranslations('errors.cliFailure');
  const tFormats = useTranslations('formats');
  const format = useFormatter();
  const { executor, cli } = useCli();
  switch (reason) {
    case 'cli_sign_in':
      return t.rich('cli_sign_in', {
        cli,
        command: () =>
          executor !== null && (
            <code className="font-mono text-mono">
              {CLI_COMMANDS[executor].signIn}
            </code>
          ),
      });
    case 'cli_limit':
      return resetAt === null
        ? t('cli_limit', { cli })
        : `${t('cli_limit', { cli })} ${t('limitReset', {
            time: formatComingTime(format, tFormats, resetAt),
          })}`;
    case 'cli_session_missing':
      return executor === 'codex'
        ? `${t('cli_session_missing', { cli })} ${t('archived', { cli })}`
        : t('cli_session_missing', { cli });
    case 'folder_unavailable':
      return (
        <>
          {detail === null
            ? t('folder_unavailable')
            : t('folderAt', { path: detail })}{' '}
          {t('folderStep')}
        </>
      );
    default:
      return t(reason, { cli });
  }
}

/** The program's own words, whole, folded. */
function FailureDetails({ text }: { text: string }) {
  const t = useTranslations('errors.cliFailure');
  return (
    <CollapsibleRoot className="w-full min-w-0">
      <CollapsibleTrigger className="group/trigger text-muted-foreground flex items-center gap-1 rounded-sm text-caption touch:min-h-9">
        {t('details')}
        <ChevronDownIcon
          aria-hidden
          className="size-3 transition-transform duration-(--duration-fast) group-data-panel-open/trigger:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <p className="text-foreground max-h-80 overflow-auto pt-1 font-mono text-mono break-words whitespace-pre-wrap">
          {text}
        </p>
      </CollapsibleContent>
    </CollapsibleRoot>
  );
}

function GuideLink({ href }: { href: string }) {
  const t = useTranslations('errors.cliFailure');
  const { cli } = useCli();
  return (
    <AnswerLink
      policy={{ kind: 'new-tab', href }}
      className={`${LINK_CLASS} inline-flex items-center gap-1`}
    >
      {t('guide', { cli })}
      <ExternalLinkIcon aria-hidden className="size-3.5" />
    </AnswerLink>
  );
}

function NewChatButton({ label }: { label: string }) {
  const { newChat } = useShellActions();
  return (
    <Button type="button" variant="outline" size="sm" onClick={newChat}>
      <PlusIcon aria-hidden className="size-3.5" />
      {label}
    </Button>
  );
}
