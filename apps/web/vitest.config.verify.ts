import { defineConfig } from 'vitest/config';
import base from './vitest.config';

/** Checks run on demand, outside the ordinary suite. */
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['src/test/verify/**/*.verify.tsx'],
    testTimeout: 30 * 60_000,
  },
});
