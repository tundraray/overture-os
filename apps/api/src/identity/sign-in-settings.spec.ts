import { UpdateSignInSettingsBodySchema } from '@overture-os/contracts';

const VALID = {
  publicUrl: 'https://aos.example.com',
  idleMinutes: 480,
  absoluteMinutes: 1440,
};

// The idle limit may not exceed the absolute one, and the public address is an origin.
describe('SignInSettings: idle not above absolute, publicUrl https or http://localhost without a path', () => {
  it.each([
    { change: { idleMinutes: 1440, absoluteMinutes: 1440 }, accepted: true },
    { change: { idleMinutes: 61, absoluteMinutes: 60 }, accepted: false },
    { change: { publicUrl: null }, accepted: true },
    { change: { publicUrl: 'http://localhost:3000' }, accepted: true },
    { change: { publicUrl: 'http://aos.example.com' }, accepted: false },
    { change: { publicUrl: 'https://aos.example.com/' }, accepted: false },
    { change: { publicUrl: 'https://aos.example.com/api' }, accepted: false },
    { change: { publicUrl: 'https://aos.example.com?x=1' }, accepted: false },
    { change: { publicUrl: 'aos.example.com' }, accepted: false },
  ])('$change -> accepted $accepted', ({ change, accepted }) => {
    expect(
      UpdateSignInSettingsBodySchema.safeParse({ ...VALID, ...change }).success,
    ).toBe(accepted);
  });
});
