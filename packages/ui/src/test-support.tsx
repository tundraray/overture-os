import { createTestIntl } from './testing/intl';
import { createTestLiveSource } from './testing/live-source';
import { createTestRender } from './testing/render';
import { uiMessages } from './translations';

export * from '@testing-library/react';
export { createTestLiveSource };
export { server } from './testing/server';
export {
  createTestShellServices,
  inStack,
  ShellServicesProvider,
} from './testing/shell-services';

const { TestIntlProvider, testTranslator } = createTestIntl(uiMessages);
export { testTranslator };
export const { render, renderHook } = createTestRender(TestIntlProvider);
