import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';

import { SettingsModule } from '../settings/settings.module';

import { HealthController } from './health.controller';
import { IdentityDirectory } from './identity-directory';
import {
  DEFAULT_GOOGLE_ISSUER_URL,
  GOOGLE_ISSUER_URL,
} from './identity.tokens';
import { AdminProvidersController } from './providers/admin-providers.controller';
import { ProvidersService } from './providers/providers.service';
import { SessionGuard } from './session/session.guard';
import { SessionStore } from './session/session.store';
import { AdminSettingsController } from './sign-in/admin-settings.controller';
import { AuthController } from './sign-in/auth.controller';
import { IdentitySettings } from './sign-in/identity-settings';
import { OidcSignIn } from './sign-in/oidc-sign-in';
import { PasswordSignIn } from './sign-in/password-sign-in';
import { SignInService } from './sign-in/sign-in.service';
import { AdminRolesController } from './users/admin-roles.controller';
import { AdminUsersController } from './users/admin-users.controller';
import { RolesService } from './users/roles.service';
import { UsersService } from './users/users.service';

/**
 * Users, sign-in and sessions (design-identity.md, C3 api). `SessionGuard` is the global guard
 * of the whole API: every route of every module needs a session unless marked `@Public()` (KD-3).
 */
@Module({
  imports: [SettingsModule],
  controllers: [
    AuthController,
    HealthController,
    AdminUsersController,
    AdminRolesController,
    AdminProvidersController,
    AdminSettingsController,
  ],
  providers: [
    IdentityDirectory,
    IdentitySettings,
    OidcSignIn,
    PasswordSignIn,
    ProvidersService,
    RolesService,
    SessionStore,
    SignInService,
    UsersService,
    { provide: GOOGLE_ISSUER_URL, useValue: DEFAULT_GOOGLE_ISSUER_URL },
    { provide: APP_GUARD, useClass: SessionGuard },
  ],
  exports: [IdentityDirectory, IdentitySettings, RolesService, UsersService],
})
export class IdentityModule {}
