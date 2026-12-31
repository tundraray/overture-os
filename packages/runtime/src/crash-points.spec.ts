import { CrashPoints } from './crash-points';

const POINT = 'step.after-claim';
const OTHER_POINT = 'step.after-commit';
const PASSES = 5;

/** Passes (1-based) of {@link POINT} on which the injected exit was called, with code 137. */
function exitingPasses(crashAt: string, nodeEnv: string): number[] {
  const exits: number[] = [];
  let pass = 0;

  const crashPoints = new CrashPoints({
    crashAt,
    nodeEnv,
    exit: (code) => {
      expect(code).toBe(137);
      exits.push(pass);
    },
  });

  for (pass = 1; pass <= PASSES; pass++) {
    crashPoints.hit(OTHER_POINT);
    crashPoints.hit(POINT);
  }

  return exits;
}

// Risk: a test crash point kills the process in production.
describe('CrashPoints — production switch', () => {
  it('never fires under NODE_ENV=production', () => {
    expect(exitingPasses(POINT, 'production')).toEqual([]);
  });
});
