import { useState, type ReactNode } from 'react';
import { createShellServices } from '@/features/shell/create-shell-services';
import { ShellServicesContext } from '@/lib/shell/shell-services';

/** The shell's services for a component rendered without the shell, one set per mount. */
export function ShellServicesProvider({ children }: { children: ReactNode }) {
  const [services] = useState(() => createShellServices());
  return (
    <ShellServicesContext.Provider value={services}>
      {children}
    </ShellServicesContext.Provider>
  );
}
