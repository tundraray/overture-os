import { parseRuntimeConfig } from './runtime-config';

// The composition root hands over a plain object of variables; an invalid value stops the start,
// naming the variable.
describe('parseRuntimeConfig', () => {
  it('reads an empty string as "not set"', () => {
    expect(
      parseRuntimeConfig({
        RUNTIME_WORKERS: '',
        RUNTIME_CONCURRENCY: '',
        RUNTIME_REAPER_MS: '',
        RUNTIME_CRASH_AT: '',
      }),
    ).toEqual(parseRuntimeConfig({}));
  });

  it('rejects an invalid value naming the variable', () => {
    expect(() => parseRuntimeConfig({ RUNTIME_WORKERS: 'maybe' })).toThrow(
      /RUNTIME_WORKERS/,
    );
  });
});
