import { vi } from 'vitest';

/**
 * `location.assign` answers with `assign` until the test's globals are restored: jsdom does not navigate and does not
 * let the method be replaced. Everything else reads the page's own address.
 */
export function stubLocationAssign(assign: (url: string) => void): void {
  const page = window.location;

  vi.stubGlobal(
    'location',
    new Proxy({} as Location, {
      get: (_target, key) => {
        if (key === 'assign') return assign;

        const value: unknown = Reflect.get(page, key);

        return typeof value === 'function' ? value.bind(page) : value;
      },
      set: (_target, key, value) => Reflect.set(page, key, value),
    }),
  );
}
