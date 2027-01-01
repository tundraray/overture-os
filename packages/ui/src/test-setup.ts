import '@testing-library/jest-dom/vitest';

import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest';

import { resetTestPage } from './testing/page';
import { server } from './testing/server';

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
});

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  resetTestPage();
  server.resetHandlers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterAll(() => {
  server.close();
});
