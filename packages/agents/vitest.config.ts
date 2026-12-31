import { defineConfig } from 'vitest/config';

import { unit } from '../../vitest.shared.mts';

/** The spec files of one worker share the loaded modules: loading the model SDKs anew for each file takes most of the run. */
export default defineConfig({ test: { ...unit.test, isolate: false } });
