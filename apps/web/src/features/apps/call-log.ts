import { createStore, type StoreApi } from 'zustand/vanilla';
import type { CallOutcome } from './call-outcome';

/**
 * How the calls of one open app ended. The renderer gives a block only a query's error text, so the block reads the
 * outcome here, by the call's name and arguments; a control reads the outcomes of the writes its action made.
 */
export type CallLogState = {
  /** The outcome of the last call with each name and arguments, by `callKey`. */
  outcomes: Readonly<Record<string, CallOutcome>>;
  /** The outcomes of the store writes, in the order they ended. */
  writes: readonly CallOutcome[];
  /** A call was answered that the app is not visible to the viewer. */
  unavailable: boolean;
  /** A call was answered that the viewer has not consented to the app's version. */
  consentRequired: boolean;
  record: (call: {
    name: string;
    args: unknown;
    write: boolean;
    outcome: CallOutcome;
  }) => void;
};

export type CallLog = StoreApi<CallLogState>;

/** The key of a call: its name and the JSON of its arguments, as the renderer passes them. */
export const callKey = (name: string, args: unknown): string =>
  `${name} ${JSON.stringify(args ?? {})}`;

export function createCallLog(): CallLog {
  return createStore<CallLogState>()((set) => ({
    outcomes: {},
    writes: [],
    unavailable: false,
    consentRequired: false,
    record: ({ name, args, write, outcome }) =>
      set((state) => ({
        outcomes: { ...state.outcomes, [callKey(name, args)]: outcome },
        writes: write ? [...state.writes, outcome] : state.writes,
        unavailable: state.unavailable || outcome.kind === 'unavailable',
        consentRequired:
          state.consentRequired || outcome.kind === 'consent_required',
      })),
  }));
}
