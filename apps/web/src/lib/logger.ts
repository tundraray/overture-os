import { captureException, logger as sentryLogger } from '@sentry/nextjs';

import { consoleSink, createLogger, sentrySink } from '@overture-os/common';

/**
 * The web app's only way to write a log, on the Next server and in the browser alike
 * (design-runtime.md, KD-6). The web app holds no secret values, so redaction relies on
 * the logger's field-name rule only.
 */
export const logger = createLogger({
  // Only what the sink uses: the whole SDK as one value would keep all of it in the browser bundle.
  sinks: [
    consoleSink(),
    sentrySink({ logger: sentryLogger, captureException }),
  ],
  minLevel: 'debug',
});
