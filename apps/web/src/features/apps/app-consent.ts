/**
 * Whether an open version of an app runs its body or shows the consent screen in its place. One's own app always
 * runs; a colleague's runs only with the viewer's consent to this version.
 */
export type ConsentGate = { mine: boolean; running: boolean };

/** The gate of a version the host gave, with whether the viewer consented to it. */
export const openedGate = ({
  mine,
  consented,
}: {
  mine: boolean;
  consented: boolean;
}): ConsentGate => ({ mine, running: mine || consented });

/**
 * `required` — a call of the program was answered that the viewer has not consented to the app's version;
 * `given` — the viewer's consent to the open version was saved.
 */
export type ConsentEvent = 'required' | 'given';

export const consentGate = (
  gate: ConsentGate,
  event: ConsentEvent,
): ConsentGate => ({
  mine: gate.mine,
  running: event === 'given' || gate.mine,
});
