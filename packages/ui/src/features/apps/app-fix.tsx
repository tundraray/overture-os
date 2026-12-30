'use client';

import { Button } from '../../button';
import type { AppsTranslator } from '../../translators';
import { useTranslations } from 'use-intl';
import { quoteLines } from '@overture-os/client';
import { useAppScreen } from './app-screen-context';
import type { CallFailure, FailureCause, PlacedFailure } from './call-outcome';
import { failureReason } from './failure-reason';

const FIXABLE_CAUSE: Record<FailureCause, boolean> = {
  function_not_found: true,
  function_failed: true,
  tool_failed: true,
  invalid_call: true,
  crashed: false,
  server_down: false,
  server_account: false,
  record_gone: false,
  network: false,
  other: false,
};

/** Whether a change of the app can fix the failure: not the viewer's rights, sign-in, the server, the network or the sandbox. */
export function isFixable(failure: CallFailure): boolean {
  switch (failure.kind) {
    case 'refused':
      return failure.reason === 'not_read_only';
    case 'plugin_action':
      return false;
    case 'limit':
      return true;
    case 'error':
      return 'text' in failure.reason || FIXABLE_CAUSE[failure.reason.cause];
  }
}

/** The error's text comes from an outside system: the message takes this much of it. */
const MAX_ERROR_LENGTH = 1000;

/** The message asking the chat to fix a failure: the app, the place in the program and the error as a quote. */
export function failureMessage(
  t: AppsTranslator,
  appName: string,
  failure: PlacedFailure,
): string {
  const reason =
    failure.kind === 'refused'
      ? t('block.readOnlyNote', { tool: failure.tool })
      : failureReason(t, failure);
  const error =
    reason.length > MAX_ERROR_LENGTH
      ? `${reason.slice(0, MAX_ERROR_LENGTH)}…`
      : reason;
  return t('fix.failure', {
    name: appName,
    statement: failure.statement,
    call: failure.call,
    error: quoteLines(error),
  });
}

/** Puts the message into the conversation's field; nothing is sent. */
function FixButton({ onClick }: { onClick: () => void }) {
  const t = useTranslations('apps.fix');
  return (
    <Button type="button" variant="outline" size="sm" onClick={onClick}>
      {t('button')}
    </Button>
  );
}

/** «Fix in chat» of a failed call: only in one's own app and only for a failure a change of the app fixes. */
export function FixFailureButton({ failure }: { failure: PlacedFailure }) {
  const t = useTranslations('apps');
  const { fix } = useAppScreen();
  if (fix === null || !isFixable(failure)) return null;
  return (
    <FixButton
      onClick={() => fix.toField(failureMessage(t, fix.appName, failure))}
    />
  );
}

/** «Fix in chat» of the blocks that were not drawn, one for all of them. */
export function FixNotDrawnButton({ names }: { names: readonly string[] }) {
  const t = useTranslations('apps');
  const { fix } = useAppScreen();
  if (fix === null) return null;
  return (
    <FixButton
      onClick={() =>
        fix.toField(
          t('fix.notDrawn', { name: fix.appName, names: names.join(', ') }),
        )
      }
    />
  );
}
