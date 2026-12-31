import { createParamDecorator, type ExecutionContext } from '@nestjs/common';

import type { DesktopAddress } from '@overture-os/agents';

import { httpError, type AuthedRequest } from '../common';

/** The installation whose session sent the request; a session of the web gets 403. */
export const DesktopSession = createParamDecorator(
  (_: unknown, context: ExecutionContext): DesktopAddress => {
    const { user } = context.switchToHttp().getRequest<AuthedRequest>();
    if (user.installationId === null) {
      throw httpError('DESKTOP_SESSION_REQUIRED');
    }

    return { ownerId: user.id, installationId: user.installationId };
  },
);
