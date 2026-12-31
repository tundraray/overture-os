import { act } from '@testing-library/react';
import { vi } from 'vitest';

import {
  createTestLiveSource as createLiveSource,
  type TestLiveSource,
} from '@overture-os/client/testing';

/**
 * The test event source of the live store in place of the global one, its frames delivered in `act`: the stores they
 * reach re-render the shell.
 */
export const createTestLiveSource = (): TestLiveSource => {
  const source = createLiveSource((deliver) => act(deliver));

  vi.stubGlobal('EventSource', function (url: string) {
    return source.open(url);
  });

  return source;
};
