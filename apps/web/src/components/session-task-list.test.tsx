import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createShellServices } from '@/features/shell/create-shell-services';
import { ShellServicesContext } from '@/lib/shell/shell-services';
import { createTestLiveSource } from '@/test/live-source';
import { useReloadOnChange } from './session-task-list';

it('useReloadOnChange reads again when the stream is ready', () => {
  const source = createTestLiveSource();
  const services = createShellServices({ openEventSource: source.open });
  const reload = vi.fn();
  void services.live.watch(null);
  const { unmount } = renderHook(() => useReloadOnChange('thread-x', reload), {
    wrapper: ({ children }) => (
      <ShellServicesContext.Provider value={services}>
        {children}
      </ShellServicesContext.Provider>
    ),
  });

  expect(reload).not.toHaveBeenCalled();
  source.emit('ready', {});
  expect(reload).toHaveBeenCalledTimes(1);

  unmount();
  services.live.dispose();
});
