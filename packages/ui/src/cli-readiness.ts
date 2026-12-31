'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';

import type { CliExecutor, CliState } from '@overture-os/contracts';

import { useAppPlatform } from './app-platform';
import type { CliUnavailable } from './composer-records';

/** Stands until the first answer about the program. */
const CHECKING: CliState = { status: 'checking' };

/**
 * The program of a CLI on this computer: what is known when the screen opens, then what `check` finds. The state in a
 * browser stays `checking`: nothing there reads it.
 */
export function useCliReadiness(executor: CliExecutor): {
  state: CliState;
  check: () => void;
} {
  const { cliOnComputer, logger } = useAppPlatform();
  const [state, setState] = useState(CHECKING);
  // Only the answer to the last question counts.
  const asked = useRef(0);

  const ask = useCallback(
    async (question: () => Promise<CliState>): Promise<void> => {
      asked.current += 1;
      const mine = asked.current;
      let answer: CliState;

      try {
        answer = await question();
      } catch (error) {
        logger.error('CLI not checked', { executor, error: String(error) });
        answer = { status: 'failed' };
      }

      if (mine === asked.current) setState(answer);
    },
    [executor, logger],
  );

  const check = useCallback(() => {
    if (cliOnComputer === undefined) return;

    setState(CHECKING);
    void ask(() => cliOnComputer.check(executor));
  }, [ask, cliOnComputer, executor]);

  useEffect(() => {
    if (cliOnComputer === undefined) return undefined;

    void ask(async () => {
      const known = await cliOnComputer.state(executor);
      return known.status === 'checking'
        ? cliOnComputer.check(executor)
        : known;
    });

    return () => {
      asked.current += 1;
    };
  }, [ask, cliOnComputer, executor]);

  return { state, check };
}

const REASON = {
  checking: 'checking',
  missing: 'missing',
  sign_in: 'sign_in',
  older: 'version',
  newer: 'version',
  failed: 'failed',
} as const satisfies Record<Exclude<CliState['status'], 'ready'>, string>;

/** Tells why a CLI cannot start here; `null` — it can. */
export function useCliUnavailable(): (
  executor: CliExecutor,
) => CliUnavailable | null {
  const t = useTranslations('chat.cli.reason');
  const tUnavailable = useTranslations('errors.actionUnavailable');
  const { cliOnComputer } = useAppPlatform();

  const states = {
    codex: useCliReadiness('codex').state,
    claude_code: useCliReadiness('claude_code').state,
  } satisfies Record<CliExecutor, CliState>;

  return (executor) => {
    if (cliOnComputer === undefined) {
      return { reason: tUnavailable('desktop_required'), fixable: false };
    }

    const { status } = states[executor];
    return status === 'ready'
      ? null
      : { reason: t(REASON[status]), fixable: status !== 'checking' };
  };
}
