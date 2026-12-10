import { describe, expect, it } from 'vitest';

import { presentationSpec } from './presentation-spec';

const report = {
  title: 'Report',
  blocks: [
    {
      kind: 'card',
      blocks: [{ kind: 'progress', label: 'Tasks', completed: 2, total: 3 }],
    },
  ],
};
const success = { server: null, state: 'done', outcome: 'success' };

describe('committed presentation', () => {
  it('maps a valid report to an allowlisted tree', () => {
    expect(presentationSpec(report, success)).toMatchObject({
      root: {
        component: 'Report',
        children: [{ component: 'Card', children: [{ component: 'Leaf' }] }],
      },
    });
  });

  it.each([
    { ...success, server: 'external' },
    { ...success, state: 'requested' },
    { ...success, outcome: 'refused' },
    { ...success, outcome: 'interrupted' },
  ])(
    'leaves an unsuccessful or external call on the ordinary tool path',
    (artifact) => {
      expect(presentationSpec(report, artifact)).toBeNull();
    },
  );

  it('refuses invalid data even when the result says success', () => {
    expect(
      presentationSpec(
        { blocks: [{ kind: 'html', html: '<script/>' }] },
        success,
      ),
    ).toBeNull();
  });
});
