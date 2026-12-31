import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';

import { proxy } from './proxy';

describe('proxy', () => {
  it.each([
    ['/library/%ZZ?tab=a', 'http://web.test/library/%25ZZ?tab=a'],
    ['/chat/%E0', 'http://web.test/chat/%25E0'],
    ['/library/a%2Fb', null],
  ])(
    'sends a path with a broken percent escape to the same path with it escaped: %s',
    (path, location) => {
      const response = proxy(new NextRequest(`http://web.test${path}`));

      expect(response.headers.get('location')).toBe(location);
    },
  );
});
