import { createStore, type StoreApi } from 'zustand/vanilla';
import type { CallOutcome } from './call-outcome';

/** Hears whether a pressed action waits in the conversation's queue. */
export type OnQueued = (queued: boolean) => void;

/** A call of the program that started, and its outcome once it ends. */
export type StartedCall = {
  name: string;
  outcome: Promise<CallOutcome>;
  /**
   * In the same task as the call's start: a control pressed it, so the outcome is the control's own, and blocks
   * reading the same call do not get it.
   */
  claim: (onQueued: OnQueued) => void;
};

/** The side of a started call that runs it. */
type RunningCall = {
  /** What the control that claimed the call listens with; `null` — a query of the screen. */
  claimedBy: () => OnQueued | null;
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
      let claimedBy: OnQueued | null = null;
      const claim = (onQueued: OnQueued) => {
        claimedBy = onQueued;
      };
      set({ lastCall: { name, outcome: ended.promise, claim } });
      return {
        claimedBy: () => claimedBy,
        end: (outcome) => {
          set((state) => ({
            outcomes:
              claimedBy === null
                ? { ...state.outcomes, [callKey(name, args)]: outcome }
                : state.outcomes,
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
