'use client';

import {
  CircleCheckIcon,
  CircleXIcon,
  LoaderCircleIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useId, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import { cliNameOf } from '@overture-os/client';
import type { CliExecutor, CliState } from '@overture-os/contracts';

import { useAppPlatform } from '../../app-platform';
import { Button } from '../../button';
import { CLI_COMMANDS } from '../../cli-commands';
import { GuideLink } from '../../cli-guide-link';
import { useCliReadiness } from '../../cli-readiness';
import { CopyTextButton } from '../../copy-text-button';
import { cn } from '../../utils';

type Look = { Icon: LucideIcon; tone: string; spinning?: boolean };

const NEEDS_STEP: Look = { Icon: TriangleAlertIcon, tone: 'text-warning' };

const LOOK: Record<CliState['status'], Look> = {
  checking: { Icon: LoaderCircleIcon, tone: 'text-info', spinning: true },
  ready: { Icon: CircleCheckIcon, tone: 'text-success' },
  missing: NEEDS_STEP,
  sign_in: NEEDS_STEP,
  older: NEEDS_STEP,
  newer: NEEDS_STEP,
  failed: { Icon: CircleXIcon, tone: 'text-destructive' },
};

/** The part of a CLI plugin's page about the program itself: its state and the one step that makes it ready. */
export function CliProgram({ executor }: { executor: CliExecutor }) {
  const t = useTranslations('chat.cli.program');
  const { cliOnComputer } = useAppPlatform();
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <h2 id={headingId} className="text-ui font-medium">
        {t('title')}
      </h2>
      {cliOnComputer === undefined ? (
        <p className="text-muted-foreground text-caption">{t('inDesktop')}</p>
      ) : (
        <ProgramState executor={executor} />
      )}
    </section>
  );
}

function ProgramState({ executor }: { executor: CliExecutor }) {
  const t = useTranslations('chat.cli.program');
  const { state, check } = useCliReadiness(executor);
  // The page asks the program itself: it may have been installed since the last answer.
  useEffect(check, [check]);
  const { Icon, tone, spinning = false } = LOOK[state.status];
  return (
    <>
      <div className="flex min-h-8 items-center gap-2">
        <Icon
          aria-hidden
          className={cn('size-3.5 shrink-0', tone, spinning && 'animate-spin')}
        />
        <p role="status" className="text-ui min-w-0 flex-1 font-medium">
          <StateWord state={state} />
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0 aria-disabled:opacity-50"
          disabled={state.status === 'checking'}
          focusableWhenDisabled
          onClick={check}
        >
          {t('checkAgain')}
        </Button>
      </div>
      <div className="text-muted-foreground flex flex-col gap-1 text-caption">
        <Step executor={executor} state={state} />
      </div>
    </>
  );
}

function StateWord({ state }: { state: CliState }): ReactNode {
  const t = useTranslations('chat.cli');

  switch (state.status) {
    case 'ready':
      return t('program.ready');
    case 'older':
    case 'newer':
      return t('reason.version');
    default:
      return t(`reason.${state.status}`);
  }
}

/** What to do, then the version and the account as far as they are known. */
function Step({
  executor,
  state,
}: {
  executor: CliExecutor;
  state: CliState;
}): ReactNode {
  const t = useTranslations('chat.cli.program');
  const tFailure = useTranslations('errors.cliFailure');
  const cli = cliNameOf(executor);

  switch (state.status) {
    case 'checking':
      return null;
    case 'ready':
      return (
        <p>
          {t('version', { version: state.version })}
          {state.account !== null &&
            ` · ${t('account', { account: state.account })}`}
        </p>
      );
    case 'missing':
      return (
        <p>
          {tFailure('program_missing', { cli })}{' '}
          <GuideLink executor={executor} />
        </p>
      );
    case 'sign_in':
      return (
        <>
          <div className="flex flex-wrap items-center gap-1">
            <span>{t('signIn')}</span>
            <code className="text-foreground font-mono text-mono">
              {CLI_COMMANDS[executor].signIn}
            </code>
            <CopyTextButton getText={() => CLI_COMMANDS[executor].signIn} />
          </div>
          <p>{t('version', { version: state.version })}</p>
        </>
      );
    case 'older':
      return (
        <p>
          {t('older', {
            cli,
            version: state.version,
            supported: state.supported,
          })}
        </p>
      );
    case 'newer':
      return <p>{t('newer', { version: state.version })}</p>;
    case 'failed':
      return <p>{t('failed', { cli })}</p>;
  }
}
