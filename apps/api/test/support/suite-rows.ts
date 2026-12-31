import { randomUUID } from 'node:crypto';

import {
  allowRole,
  HAIKU_TEST_PRICES,
  removeRunRows,
  useRunModels,
  type RunRole,
} from './access';
import { appOfBoot, type TestApp } from './createTestApp';
import { pointBuiltinsAt } from './library';
import { createUser, seedSuperAdmin, type Session } from './session';

/**
 * What a suite runs on: the super admin, the run's model as the default chat model and as the model of the built-in
 * records, one role allowed the model, and the users of that role.
 */
export interface SuiteRows {
  readonly admin: Session;
  readonly role: RunRole;
  /** The ids `close` deletes: the admin, the users of `newUser` and any a test adds. */
  readonly users: string[];
  /** A new signed-in user in the role. */
  readonly newUser: (
    fields?: Parameters<typeof createUser>[2],
  ) => Promise<Session>;
  /** Gives the platform back its models and removes the rows; the app stays open. */
  readonly close: () => Promise<void>;
}

/**
 * Makes the rows through the app of the boot that `current` returns, so they outlive a restart of the suite. A
 * failed setup removes what it made.
 */
export async function openSuiteRows(
  current: () => TestApp,
  suite: {
    readonly model: string;
    /** The name of the role, and the servers it is given in full. */
    readonly role: string;
    readonly servers?: readonly string[];
  },
): Promise<SuiteRows> {
  const app = appOfBoot(current);
  const users: string[] = [];
  const roles: string[] = [];
  const restores: (() => Promise<void>)[] = [];

  const close = async () => {
    try {
      for (const restore of restores.reverse()) await restore();
    } finally {
      await removeRunRows(current().pool, {
        models: [suite.model],
        roles,
        users,
      });
    }
  };

  try {
    const admin = await seedSuperAdmin(app, `e2e-admin-${randomUUID()}`);
    users.push(admin.id);

    restores.push(
      await useRunModels(app, admin, {
        chat: { id: suite.model, ...HAIKU_TEST_PRICES },
      }),
    );

    restores.push(await pointBuiltinsAt(app, admin, suite.model));

    const role = await allowRole(app, admin, {
      name: suite.role,
      models: [suite.model],
      servers: suite.servers ?? [],
    });

    roles.push(role.id);

    return {
      admin,
      role,
      users,
      newUser: async (fields) => {
        const session = await createUser(app, admin, fields);
        users.push(session.id);
        await role.add(session);
        return session;
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
