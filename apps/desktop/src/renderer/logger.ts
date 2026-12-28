import { consoleSink, createLogger } from '@overture-os/common';

/** The only way the window writes a log. */
export const logger = createLogger({
  sinks: [consoleSink()],
  minLevel: 'debug',
});
