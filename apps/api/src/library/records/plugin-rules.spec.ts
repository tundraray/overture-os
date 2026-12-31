import type { PluginContent } from '@overture-os/contracts';

import { decideRelease, rollbackTarget } from './plugin-rules';

const PLUGIN = '00000000-0000-4000-8000-0000000000a0';
const A = '00000000-0000-4000-8000-000000000001';
const B = '00000000-0000-4000-8000-000000000002';
const GONE = '00000000-0000-4000-8000-000000000003';
const A_V2 = '00000000-0000-4000-8000-0000000001a2';
const B_V1 = '00000000-0000-4000-8000-0000000001b1';
const GONE_V1 = '00000000-0000-4000-8000-0000000001c1';

const members = [
  { id: A, pluginId: PLUGIN, deletedAt: null, versionId: A_V2 },
  { id: B, pluginId: PLUGIN, deletedAt: null, versionId: B_V1 },
  { id: GONE, pluginId: PLUGIN, deletedAt: new Date(), versionId: GONE_V1 },
];

const versions = [
  { id: A_V2, agentId: A },
  { id: B_V1, agentId: B },
];

const previous: PluginContent = {
  records: [{ recordId: B, versionId: B_V1 }],
  servers: [],
};

describe('decideRelease', () => {
  // Catches: a release that keeps the previous pairs or takes a deleted record instead of each live record's active version, and a draft count
  //   that counts what was already released.
  it('builds the pairs from the live records in their active versions, the deleted left out', () => {
    expect(
      decideRelease({
        pluginId: PLUGIN,
        members,
        versions,
        servers: ['sentry'],
        registryServers: ['sentry', 'grafana'],
        previous,
      }),
    ).toEqual({
      kind: 'release',
      content: {
        records: [
          { recordId: A, versionId: A_V2 },
          { recordId: B, versionId: B_V1 },
        ],
        servers: ['sentry'],
      },
      draftIncluded: 1,
    });
  });

  // Catches: a server outside the registry written into the release.
  it('refuses a server that is not in the registry', () => {
    expect(
      decideRelease({
        pluginId: PLUGIN,
        members,
        versions,
        servers: ['unknown'],
        registryServers: ['sentry'],
        previous,
      }),
    ).toEqual({ kind: 'refused', reason: 'server_not_allowed' });
  });
});

describe('rollbackTarget', () => {
  // Catches: a rollback to the first or the newest version instead of the one right below the active one (after a rollback from 3 to 2,
  //   the next rollback goes to 1, not back to 3), and a rollback from the first version that activates something.
  it.each([
    [3, [1, 2, 3], 2],
    [2, [1, 2, 3, 4], 1],
    [4, [1, 3, 4], 3],
    [1, [1, 2], undefined],
  ])('from %i among %j goes to %s', (active, numbers, expected) => {
    expect(
      rollbackTarget(
        numbers.map((number) => ({ number })),
        active,
      )?.number,
    ).toBe(expected);
  });
});
