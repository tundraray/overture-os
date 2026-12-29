import { useState, type ReactNode } from 'react';
import { ShellServicesContext } from '@overture-os/ui';
import { createWebShellServices } from '@/features/shell/create-web-shell-services';

/** The shell's services for a component rendered without the shell, one set per mount. */
export function ShellServicesProvider({ children }: { children: ReactNode }) {
  const [services] = useState(() => createWebShellServices());
  return (
    <ShellServicesContext.Provider value={services}>
      {children}
    </ShellServicesContext.Provider>
  );
}
