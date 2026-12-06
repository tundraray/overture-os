import { decideAudience, type AudienceInput } from './audience-rules';

const SRE = '00000000-0000-4000-8000-0000000000a1';
const FINANCE = '00000000-0000-4000-8000-0000000000a2';
const GHOST_ROLE = '00000000-0000-4000-8000-0000000000a3';
const EVERYONE = '00000000-0000-4000-8000-0000000000a4';
const BORIS = '00000000-0000-4000-8000-0000000000b1';
const DINA = '00000000-0000-4000-8000-0000000000b2';
const GHOST_USER = '00000000-0000-4000-8000-0000000000b3';

const NOBODY = { everyone: false, roleIds: [], userIds: [] };

/** A record held by the role SRE; Boris and Dina exist, as do the roles SRE, FINANCE and the built-in all-employees role. */
function audience(fields: Partial<AudienceInput>): AudienceInput {
  return {
    isAdmin: false,
    current: { everyone: false, roleIds: [SRE], userIds: [] },
    body: { everyone: false, roleIds: [SRE], userIds: [] },
    existingRoleIds: [SRE, FINANCE, EVERYONE],
    existingUserIds: [BORIS, DINA],
    everyoneRoleId: EVERYONE,
    ...fields,
  };
}

const allowed = (holders: unknown) => ({ kind: 'allowed', holders });

// design-library.md KD-10; plugins KD-6, AC-15.2 – AC-15.5: an owner or a lead without the admin right (one input,
// `isAdmin: false`) changes only the employees; an administrator sets any circle of existing holders; the built-in
// all-employees role is written as "everyone". Catches: a non-administrator who widens a record to a role or to
// everyone, one refused his own employees, the built-in role written as a holder row it has no members for, a
// holder that does not exist saved.
describe('decideAudience: who may give a record to whom', () => {
  it.each<{ name: string; input: AudienceInput; expected: unknown }>([
    {
      name: 'the owner or lead adds and removes employees, the roles kept',
      input: audience({
        current: { everyone: false, roleIds: [SRE], userIds: [DINA] },
        body: { everyone: false, roleIds: [SRE], userIds: [BORIS] },
      }),
      expected: allowed({ everyone: false, roleIds: [SRE], userIds: [BORIS] }),
    },
    {
      name: 'the owner or lead adds a role',
      input: audience({
        body: { everyone: false, roleIds: [SRE, FINANCE], userIds: [] },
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
        body: { everyone: true, roleIds: [SRE], userIds: [] },
      }),
      expected: { kind: 'admin_required' },
    },
    {
      name: 'the owner or lead names the built-in all-employees role',
      input: audience({
        body: { everyone: false, roleIds: [SRE, EVERYONE], userIds: [] },
      }),
      expected: { kind: 'admin_required' },
    },
    {
      name: 'the administrator replaces the roles and turns everyone on',
      input: audience({
        isAdmin: true,
        body: { everyone: true, roleIds: [FINANCE], userIds: [DINA] },
      }),
      expected: allowed({
        everyone: true,
        roleIds: [FINANCE],
        userIds: [DINA],
      }),
    },
    {
      name: 'the administrator gives the built-in all-employees role: written as everyone, not as a role',
      input: audience({
        isAdmin: true,
        current: NOBODY,
        body: { everyone: false, roleIds: [EVERYONE], userIds: [] },
      }),
      expected: allowed({ everyone: true, roleIds: [], userIds: [] }),
    },
    {
      name: 'the administrator names a role that does not exist',
      input: audience({
        isAdmin: true,
        body: { everyone: false, roleIds: [GHOST_ROLE], userIds: [] },
      }),
      expected: { kind: 'refused', reason: 'holder_not_found' },
    },
    {
      name: 'the owner or lead names an employee who does not exist',
      input: audience({
        body: { everyone: false, roleIds: [SRE], userIds: [GHOST_USER] },
      }),
      expected: { kind: 'refused', reason: 'holder_not_found' },
    },
  ])('$name', ({ input, expected }) => {
    expect(decideAudience(input)).toEqual(expected);
  });
});
