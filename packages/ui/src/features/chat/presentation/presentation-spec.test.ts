import { describe, expect, it } from 'vitest';

import { presentationSpec } from './presentation-spec';

const report = {
  title: 'Report',
  blocks: [
    { kind: 'text', text: 'Summary' },
    { kind: 'section', title: 'Progress' },
    { kind: 'progress', label: 'Tasks', completed: 2, total: 3 },
  ],
};

const success = { server: null, state: 'done', outcome: 'success' };

describe('committed presentation', () => {
  it('maps a valid report to an allowlisted tree, a section grouping the blocks after it', () => {
    expect(presentationSpec(report, success)).toMatchObject({
      root: {
        component: 'Report',
        children: [
          { component: 'Leaf' },
          {
            component: 'Card',
            props: { title: 'Progress' },
            children: [{ component: 'Leaf' }],
          },
        ],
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
