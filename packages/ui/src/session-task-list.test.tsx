import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createTestLiveSource, createTestShellServices } from './test-support';
import { ShellServicesContext } from './lib/shell/shell-services';
import { useReloadOnThreadChange } from './session-task-list';

it('useReloadOnThreadChange reads again when the stream is ready', () => {
  const source = createTestLiveSource();
  const services = createTestShellServices({ openEventSource: source.open });
  const reload = vi.fn();
  void services.live.watch(null);
  const { unmount } = renderHook(
    () => useReloadOnThreadChange('thread-x', reload),
    {
      wrapper: ({ children }) => (
        <ShellServicesContext.Provider value={services}>
          {children}
        </ShellServicesContext.Provider>
      ),
    },
  );

  expect(reload).not.toHaveBeenCalled();
  source.emit('ready', {});
  expect(reload).toHaveBeenCalledTimes(1);

  unmount();
  services.live.dispose();
});
