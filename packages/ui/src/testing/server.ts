import { setupServer } from 'msw/node';

import { shellHandlers } from './shell-handlers';

/** The MSW server of every test: the shell's reads; a test adds its own with `server.use(...)`. */
export const server = setupServer(...shellHandlers);
