'use client';

import { useEffect } from 'react';
import { useStore } from 'zustand';

import type { SpendState } from '@overture-os/client';

import { useShellServices } from '../../lib/shell/shell-services';

/** SP-01: the month's spend, read the first time the shell's user block mounts. */
export function useSpend(): SpendState {
  const { spend } = useShellServices();
  useEffect(() => spend.load(), [spend]);
  return useStore(spend);
}
