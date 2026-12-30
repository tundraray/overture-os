import { ItemAudienceBodySchema } from '@overture-os/contracts';

import { validFields } from '../../common/route-logging.interceptor';

/** The log fields of a request that replaces a circle of holders: the level of everyone and the counts. */
export const audienceFields = (body: unknown) =>
  validFields(ItemAudienceBodySchema, body, ({ everyone, roles, users }) => ({
    everyone,
    roles: roles.length,
    users: users.length,
  }));
