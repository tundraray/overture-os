import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, vi } from 'vitest';

/** The API of a test: it declares each answer it relies on, and any other request fails it. */
export const server = setupServer();

/** The two page globals the client reads: the address its relative paths resolve against and the tab's visibility. */
class TestPage extends EventTarget {
  /** Read by the test server for each request. */
  readonly cookie = '';

  get visibilityState(): DocumentVisibilityState {
    return 'visible';
  }
}

Object.assign(globalThis, {
  location: new URL('http://api.test'),
  document: new TestPage(),
});

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));

afterEach(() => {
  server.resetHandlers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterAll(() => server.close());
