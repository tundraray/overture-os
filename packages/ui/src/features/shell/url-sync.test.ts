import { describe, expect, it, vi } from 'vitest';

import {
  createShellStatusStore,
  NEW_THREAD_TARGET,
  projectPath,
  projectTarget,
} from '@overture-os/client';

import type { AppPlatform } from '../../lib/app-platform';

import { syncUrlWithThread } from './url-sync';

function setup(pathname: string) {
  return {
    address: () => pathname,
    replaceAddress: vi.fn<AppPlatform['replaceAddress']>(),
    navigate: vi.fn<AppPlatform['navigate']>(),
  };
}

const PROJECT = projectTarget('p');

describe('features/shell/url-sync: syncUrlWithThread', () => {
  it.each([
    { from: '/chat/t-old', remoteId: 't-new', to: '/chat/t-new' },
    {
      from: '/',
      remoteId: 'a/b',
      to: '/chat/a%2Fb',
      target: NEW_THREAD_TARGET,
    },
    {
      from: projectPath('p'),
      remoteId: 't-new',
      to: '/chat/t-new',
      target: PROJECT,
    },
  ])(
    'replaces the entry $from with $to for a settled thread, without navigation',
    ({ from, remoteId, to, target }) => {
      const deps = setup(from);
      const status = createShellStatusStore();
      if (target !== undefined) {
        status.getState().setStartedFrom(remoteId, target);
      }

      syncUrlWithThread({ remoteId, platform: deps, status });

      expect(deps.replaceAddress).toHaveBeenCalledOnce();
      expect(deps.replaceAddress).toHaveBeenCalledWith(to);
      expect(deps.navigate).not.toHaveBeenCalled();
    },
  );

  it.each([
    { name: 'deleted', failed: false, to: '/' },
    { name: 'refused on a project page', failed: true, to: projectPath('p') },
  ])(
    'replaces /chat/… with $to by a navigation when the thread is $name',
    ({ failed, to }) => {
      const deps = setup('/chat/t-1');
      const status = createShellStatusStore();
      if (failed) {
        status.getState().setNewThreadSendFailure({
          target: PROJECT,
          threadId: 't-1',
          text: 'Budget',
          files: [],
          uploadFailed: false,
          sendKey: 'k1',
          cause: null,
          context: { where: 'first_message' },
        });
      }

      syncUrlWithThread({ remoteId: undefined, platform: deps, status });

      expect(deps.navigate).toHaveBeenCalledOnce();
      expect(deps.navigate).toHaveBeenCalledWith(to, { replace: true });
      expect(deps.replaceAddress).not.toHaveBeenCalled();
    },
  );

  it.each([
    { pathname: '/chat/t-1', remoteId: 't-1' },
    { pathname: '/', remoteId: undefined },
    // The archive screen is not a conversation: leaving one on it keeps its address.
    { pathname: '/chat/archive', remoteId: undefined },
    { pathname: '/library/r-1', remoteId: 't-1' },
    // The project page was opened while the first message of an ordinary new chat was on its way.
    {
      pathname: projectPath('p'),
      remoteId: 't-1',
      target: NEW_THREAD_TARGET,
    },
  ])(
    'does nothing on $pathname for thread $remoteId: already in step, or not a conversation route',
    ({ pathname, remoteId, target }) => {
      const deps = setup(pathname);
      const status = createShellStatusStore();
      if (target !== undefined && remoteId !== undefined) {
        status.getState().setStartedFrom(remoteId, target);
      }

      syncUrlWithThread({ remoteId, platform: deps, status });

      expect(deps.replaceAddress).not.toHaveBeenCalled();
      expect(deps.navigate).not.toHaveBeenCalled();
    },
  );
});
