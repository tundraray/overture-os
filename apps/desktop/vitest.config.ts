import { defineConfig } from 'vitest/config';
import { unit } from '../../vitest.shared.mts';

export default defineConfig({
  test: {
    ...unit.test,
    environment: 'jsdom',
    // Node 26 defines a global localStorage that throws without a file and hides jsdom's own.
    execArgv: ['--no-experimental-webstorage'],
    setupFiles: ['./src/test-setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
