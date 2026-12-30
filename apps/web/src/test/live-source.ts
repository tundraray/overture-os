import { act } from '@testing-library/react';

import {
  createTestLiveSource as createLiveSource,
  type TestLiveSource,
} from '@overture-os/client/testing';

/** The test event source of the live store, its frames delivered in `act`: the stores they reach re-render the shell. */
export const createTestLiveSource = (): TestLiveSource =>
  createLiveSource((deliver) => act(deliver));
