import { defineConfig } from 'vitest/config';

import { unit } from '../../vitest.shared.mts';

export default defineConfig({
  test: {
    ...unit.test,
    // Date grouping is checked across the clock changes of this zone.
    env: { TZ: 'Europe/Berlin' },
    // Node 26 defines a global localStorage that throws without a file.
    execArgv: ['--no-experimental-webstorage'],
    setupFiles: ['./src/test-setup.ts'],
    include: ['src/**/*.test.ts'],
  },
});
