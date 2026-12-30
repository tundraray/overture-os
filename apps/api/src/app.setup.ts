import type { NestExpressApplication } from '@nestjs/platform-express';

import { NoNulPipe } from './common/no-nul.pipe';

/**
 * Room for a deep agent with tens of scripts of 64 KiB each (KD-6) and for the largest batch of a CLI's events: an
 * output of 512 KB, whose control characters take six bytes each in JSON, with the open requests and the live text; a larger body is refused with 413.
 */
const JSON_BODY_LIMIT = '8mb';

/**
 * HTTP surface shared by `main.ts` and the e2e test app: global `/api` prefix, the JSON body limit and the refusal of
 * U+0000 in every body, query and path parameter. Bodies are validated per route by `ZodValidationPipe`. No CORS: the
 * browser reaches the API only through the web's `/api` forwarding, on the web's own origin.
 */
export function configureApp(app: NestExpressApplication): void {
  app.setGlobalPrefix('api');
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
  app.useGlobalPipes(new NoNulPipe());
}
