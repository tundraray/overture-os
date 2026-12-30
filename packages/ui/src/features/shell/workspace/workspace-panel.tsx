'use client';

import type { ComponentProps } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import { WORKSPACE_ID } from '@overture-os/client';

import { useShellServices } from '../../../lib/shell/shell-services';

/**
 * "Progress and outcome" (self-learning UXRD TR-01, create-and-test UXRD CT-06) of the header and of every test run card:
 * opens the conversation's tab «Test» or «Training» and leaves focus on the button (KD-6); a press on an open panel
 * hides it, as the panel button does.
 */
export function RunButton({
  className,
  children,
  ...props
}: ComponentProps<'button'> & { className: string }) {
  const t = useTranslations('shell.schema');
  const { panel } = useShellServices();
  const open = useStore(panel, (state) => state.open);
  return (
    <button
      {...props}
      type="button"
      className={className}
      aria-expanded={open}
      aria-controls={open ? WORKSPACE_ID : undefined}
      data-shell-focus="workspace-toggle"
      onClick={(event) => {
        const state = panel.getState();
        if (state.open) panel.toggle();
        else panel.open(state.threadId, { kind: 'run' }, event.currentTarget);
      }}
    >
      {children ?? t('runTitle')}
    </button>
  );
}
