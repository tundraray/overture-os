import { SetMetadata } from '@nestjs/common';

export const IS_ADMIN_ONLY = 'identity:admin-only';

/** Lets only an employee with the admin right through (KD-3); others get 403 ADMIN_REQUIRED. */
export const AdminOnly = (): MethodDecorator & ClassDecorator =>
  SetMetadata(IS_ADMIN_ONLY, true);

/**
 * On a handler of an `@AdminOnly()` controller: lets through an administrator or an employee with the right to lead
 * plugins (plugins design-plugins.md); others get the same 403 ADMIN_REQUIRED.
 */
export const AdminOrPluginLead = (): MethodDecorator =>
  SetMetadata(IS_ADMIN_ONLY, 'or_manage_plugins');
