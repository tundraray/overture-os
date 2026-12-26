import { decideAudience, type AudienceInput } from './audience-rules';

const SRE = '00000000-0000-4000-8000-0000000000a1';
const FINANCE = '00000000-0000-4000-8000-0000000000a2';
const GHOST_ROLE = '00000000-0000-4000-8000-0000000000a3';
const EVERYONE = '00000000-0000-4000-8000-0000000000a4';
const BORIS = '00000000-0000-4000-8000-0000000000b1';
const DINA = '00000000-0000-4000-8000-0000000000b2';
const GHOST_USER = '00000000-0000-4000-8000-0000000000b3';

const NOBODY = { everyone: null, roles: [], users: [] };

const view = (id: string) => ({ id, level: 'view' as const });
const edit = (id: string) => ({ id, level: 'edit' as const });

/** A record held by the role SRE; Boris and Dina exist, as do the roles SRE, FINANCE and the built-in all-users role. */
function audience(fields: Partial<AudienceInput>): AudienceInput {
  return {
    isAdmin: false,
    current: { everyone: null, roles: [view(SRE)], users: [] },
    body: { everyone: null, roles: [view(SRE)], users: [] },
    existingRoleIds: [SRE, FINANCE, EVERYONE],
    existingUserIds: [BORIS, DINA],
    everyoneRoleId: EVERYONE,
    ...fields,
  };
}

const allowed = (holders: unknown) => ({ kind: 'allowed', holders });

// design-library.md KD-10; plugins KD-6, AC-15.2 – AC-15.5: an owner or a lead without the admin right (one input,
// `isAdmin: false`) changes only the users; an administrator sets any circle of existing holders; the built-in
// all-users role is written as "everyone". Catches: a non-administrator who widens a record to a role or to
// everyone, one refused his own users, the built-in role written as a holder row it has no members for, a
// holder that does not exist saved, a role's level raised by a non-administrator.
describe('decideAudience: who may give a record to whom', () => {
  it.each<{ name: string; input: AudienceInput; expected: unknown }>([
    {
      name: 'the owner or lead adds and removes users, the roles kept',
      input: audience({
        current: { everyone: null, roles: [view(SRE)], users: [view(DINA)] },
        body: { everyone: null, roles: [view(SRE)], users: [view(BORIS)] },
      }),
      expected: allowed({
        everyone: null,
        roles: [view(SRE)],
        users: [view(BORIS)],
      }),
    },
    {
      name: 'the owner or lead adds a role',
      input: audience({
        body: { everyone: null, roles: [view(SRE), view(FINANCE)], users: [] },
      }),
      expected: { kind: 'admin_required' },
    },
    {
      name: 'the owner or lead removes a role',
      input: audience({ body: NOBODY }),
      expected: { kind: 'admin_required' },
    },
    {
      name: 'the owner or lead turns everyone on',
      input: audience({
        body: { everyone: 'view', roles: [view(SRE)], users: [] },
      }),
      expected: { kind: 'admin_required' },
    },
    {
      name: 'the owner or lead names the built-in all-users role',
      input: audience({
        body: { everyone: null, roles: [view(SRE), view(EVERYONE)], users: [] },
      }),
      expected: { kind: 'admin_required' },
    },
    {
      name: "the owner raises a user's level, the role's kept",
      input: audience({
        current: { everyone: null, roles: [view(SRE)], users: [view(DINA)] },
        body: { everyone: null, roles: [view(SRE)], users: [edit(DINA)] },
      }),
      expected: allowed({
        everyone: null,
        roles: [view(SRE)],
        users: [edit(DINA)],
      }),
    },
    {
      name: "the owner raises a role's level",
      input: audience({
        body: { everyone: null, roles: [edit(SRE)], users: [] },
      }),
      expected: { kind: 'admin_required' },
    },
    {
      name: 'the administrator replaces the roles and turns everyone on',
      input: audience({
        isAdmin: true,
        body: { everyone: 'view', roles: [view(FINANCE)], users: [view(DINA)] },
      }),
      expected: allowed({
        everyone: 'view',
        roles: [view(FINANCE)],
        users: [view(DINA)],
      }),
    },
    {
      name: 'the administrator gives the built-in all-users role: written as everyone, not as a role',
      input: audience({
        isAdmin: true,
        current: NOBODY,
        body: { everyone: null, roles: [view(EVERYONE)], users: [] },
      }),
      expected: allowed({ everyone: 'view', roles: [], users: [] }),
    },
    {
      name: 'the administrator names a role that does not exist',
      input: audience({
        isAdmin: true,
        body: { everyone: null, roles: [view(GHOST_ROLE)], users: [] },
      }),
      expected: { kind: 'refused', reason: 'holder_not_found' },
    },
    {
      name: 'the owner or lead names a user who does not exist',
      input: audience({
        body: { everyone: null, roles: [view(SRE)], users: [view(GHOST_USER)] },
      }),
      expected: { kind: 'refused', reason: 'holder_not_found' },
    },
  ])('$name', ({ input, expected }) => {
    expect(decideAudience(input)).toEqual(expected);
  });
});
