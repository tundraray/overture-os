import { describe, expect, it } from 'vitest';

import { withoutExternalImages } from './diagram-source';

describe('withoutExternalImages', () => {
  // Catches: an address left for Mermaid to fetch, or a node that loses its label, links or other data with the picture.
  it.each([
    {
      row: 'quoted address with a brace and a comma',
      source:
        'flowchart LR\n  A@{ img: "https://x.test/{a},b.png", label: "Client", w: 60 } --> B[Server]',
      drawn:
        'flowchart LR\n  A@{ img: "", label: "Client", w: 60 } --> B[Server]',
    },
    {
      row: 'quoted key, single quotes, address without a protocol',
      source: `flowchart LR\n  A@{ "img": '//x.test/a.png', label: 'Client' } --> B`,
      drawn: `flowchart LR\n  A@{ "img": "", label: 'Client' } --> B`,
    },
    {
      row: 'entries on several lines, a comma in the address',
      source:
        'flowchart LR\n  A@{\n    label: Client\n    img: https://x.test/w_1,h_1/a.png\n    pos: b\n  }\n  A --> B',
      drawn:
        'flowchart LR\n  A@{\n    label: Client\n    img: ""\n    pos: b\n  }\n  A --> B',
    },
  ])('$row', ({ source, drawn }) => {
    expect(withoutExternalImages(source)).toBe(drawn);
  });

  // Catches: a diagram without external pictures that is drawn from a changed source.
  it.each([
    'flowchart LR\n  A{"img: https://x.test"} --> B@{ shape: diamond, label: "a, img: https://x.test" }',
  ])('keeps %j', (source) => {
    expect(withoutExternalImages(source)).toBe(source);
  });
});
