import { defineConfig } from 'vitest/config';

import { unit } from '../../vitest.shared.mts';

export default defineConfig({
  test: {
    ...unit.test,
    projects: [
      {
        extends: true,
        test: {
          name: 'main',
          environment: 'node',
          include: ['src/main/**/*.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'renderer',
          environment: 'jsdom',
          // Node 26 defines a global localStorage that throws without a file and hides jsdom's own.
          execArgv: ['--no-experimental-webstorage'],
          setupFiles: ['./src/test-setup.ts'],
          include: ['src/renderer/**/*.test.{ts,tsx}'],
        },
      },
    ],
  },
});
