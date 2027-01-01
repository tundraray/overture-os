import '@testing-library/jest-dom/vitest';

import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest';

import { resetTestPage } from '@overture-os/ui/testing';

import { server } from './msw-server';

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
});

// Every test starts with empty storage: the panel's saved tabs of one test must not reach the next.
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
