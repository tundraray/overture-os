import { describe, expect, it, vi } from 'vitest';

import type { CliState } from '@overture-os/contracts';

import type { CliOnComputer } from '../lib/app-platform';
import { renderHook, waitFor } from '../test-support';
import { TestAppPlatform } from '../testing/app-platform';

import { useCliUnavailable } from './cli-readiness';

const computerWith = (state: CliState): CliOnComputer => ({
  state: () => Promise.resolve(state),
  check: () => Promise.resolve(state),
  chooseFolder: vi.fn(),
  preparePlace: vi.fn(),
  placeOf: vi.fn(),
});

describe('useCliUnavailable - whether a CLI can be chosen for a new chat', () => {
  // Catches: a CLI offered in a browser, which cannot start it, or while its program does not work; a ready one closed.
  it.each<{ row: string; computer?: CliOnComputer; expected: unknown }>([
    {
      row: 'in a browser: only in Desktop',
      expected: { reason: 'Available in Desktop', fixable: false },
    },
    {
      row: 'no sign-in in the program: the way to fix it',
      computer: computerWith({ status: 'sign_in', version: '2.1.0' }),
      expected: { reason: expect.any(String), fixable: true },
    },
    {
      row: 'ready: available',
      computer: computerWith({
        status: 'ready',
        version: '2.1.0',
        account: null,
        models: [],
      }),
      expected: null,
    },
  ])('$row', async ({ computer, expected }) => {
    const { result } = renderHook(() => useCliUnavailable(), {
      wrapper: ({ children }) => (
        <TestAppPlatform
          overrides={computer === undefined ? {} : { cliOnComputer: computer }}
        >
          {children}
        </TestAppPlatform>
      ),
    });

    await waitFor(() => expect(result.current('codex')).toEqual(expected));
  });
});
