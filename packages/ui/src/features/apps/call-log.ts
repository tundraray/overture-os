import { createStore, type StoreApi } from 'zustand/vanilla';

import type { CallOutcome } from './call-outcome';

/** A call of the program that started, and its outcome once it ends. */
export type StartedCall = {
  name: string;
  outcome: Promise<CallOutcome>;
  /**
   * In the same task as the call's start: a control pressed it, so the outcome is the control's own, and blocks
   * reading the same call do not get it.
   */
  claim: () => void;
};

/** The side of a started call that runs it. */
type RunningCall = {
  /** A control pressed the call; otherwise it is a query of the screen. */
  isClaimed: () => boolean;
  end: (outcome: CallOutcome) => void;
};

/**
 * How the calls of one open app ended. The renderer gives a block only a query's error text, so the block reads the
 * outcome here, by the call's name and arguments; a control waits for the outcome of the call its step started.
 */
export type CallLogState = {
  /** The outcome of the last call with each name and arguments that no control claimed, by `callKey`. */
  outcomes: Readonly<Record<string, CallOutcome>>;
  /** The last call started; `null` before the first one. */
  lastCall: StartedCall | null;
  /** A call was answered that the app is not visible to the viewer. */
  unavailable: boolean;
  /** A call was answered that the viewer has not consented to the app's version. */
  consentRequired: boolean;
  start: (name: string, args: unknown) => RunningCall;
};

export type CallLog = StoreApi<CallLogState>;

/** The key of a call: its name and the JSON of its arguments, as the renderer passes them. */
export const callKey = (name: string, args: unknown): string =>
  `${name} ${JSON.stringify(args ?? {})}`;

export function createCallLog(): CallLog {
  return createStore<CallLogState>()((set) => ({
    outcomes: {},
    lastCall: null,
    unavailable: false,
    consentRequired: false,
    start: (name, args) => {
      const ended = Promise.withResolvers<CallOutcome>();
      let claimed = false;

      const claim = () => {
        claimed = true;
      };

      set({ lastCall: { name, outcome: ended.promise, claim } });
      return {
        isClaimed: () => claimed,
        end: (outcome) => {
          set((state) => ({
            outcomes: claimed
              ? state.outcomes
              : { ...state.outcomes, [callKey(name, args)]: outcome },
            unavailable: state.unavailable || outcome.kind === 'unavailable',
            consentRequired:
              state.consentRequired || outcome.kind === 'consent_required',
          }));

          ended.resolve(outcome);
        },
      };
    },
  }));
}
