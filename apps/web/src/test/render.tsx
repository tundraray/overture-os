import { createTestRender } from '@overture-os/ui/testing';

import { TestIntlProvider } from './intl';

export * from '@testing-library/react';

export const { render } = createTestRender(TestIntlProvider);
