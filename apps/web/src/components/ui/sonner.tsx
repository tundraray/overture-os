'use client';

import { useTheme } from 'next-themes';
import { Toaster as SharedToaster } from '@overture-os/ui';

export function Toaster() {
  const { theme } = useTheme();
  return (
    <SharedToaster
      theme={theme === 'light' || theme === 'dark' ? theme : 'system'}
    />
  );
}
