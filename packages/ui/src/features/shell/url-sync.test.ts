import { describe, expect, it, vi } from 'vitest';
import type { AppPlatform } from '../../app-platform';
import { syncUrlWithThread } from './url-sync';

function setup(pathname: string) {
  return {
    address: () => pathname,
    replaceAddress: vi.fn<AppPlatform['replaceAddress']>(),
    navigate: vi.fn<AppPlatform['navigate']>(),
  };
}

describe('features/shell/url-sync: syncUrlWithThread', () => {
  it.each([
    { from: '/chat/t-old', remoteId: 't-new', to: '/chat/t-new' },
    { from: '/', remoteId: 'a/b', to: '/chat/a%2Fb' },
  ])(
    'replaces the entry $from with $to for a settled thread, without navigation',
    ({ from, remoteId, to }) => {
      const deps = setup(from);

      syncUrlWithThread({ remoteId, platform: deps });

      expect(deps.replaceAddress).toHaveBeenCalledOnce();
      expect(deps.replaceAddress).toHaveBeenCalledWith(to);
      expect(deps.navigate).not.toHaveBeenCalled();
    },
  );

  it('replaces /chat/… with / by a navigation when the thread is gone', () => {
    const deps = setup('/chat/t-1');

    syncUrlWithThread({ remoteId: undefined, platform: deps });

    expect(deps.navigate).toHaveBeenCalledOnce();
    expect(deps.navigate).toHaveBeenCalledWith('/', { replace: true });
    expect(deps.replaceAddress).not.toHaveBeenCalled();
  });

  it.each([
    { pathname: '/chat/t-1', remoteId: 't-1' },
    { pathname: '/', remoteId: undefined },
    // The archive screen is not a conversation: leaving one on it keeps its address.
    { pathname: '/chat/archive', remoteId: undefined },
    { pathname: '/library/r-1', remoteId: 't-1' },
  ])(
    'does nothing on $pathname for thread $remoteId: already in step, or not a conversation route',
    ({ pathname, remoteId }) => {
      const deps = setup(pathname);

      syncUrlWithThread({ remoteId, platform: deps });

      expect(deps.replaceAddress).not.toHaveBeenCalled();
      expect(deps.navigate).not.toHaveBeenCalled();
    },
  );
});
