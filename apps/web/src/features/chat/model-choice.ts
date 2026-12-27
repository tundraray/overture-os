/** What stands in the model picker's place of a started conversation (trainer-continue KD-4, Invariant 3). */
export type PickerPlace = 'skeleton' | 'none' | 'button';

/**
 * The button stands only where the user writes — a view with a chat; the skeleton only while the feed store has
 * not read the view. Without a feed store, or with a view without a chat (a sub-agent's), there is nothing.
 */
export function pickerPlace(
  feed: { view: { kind: 'thread' | 'agent' } | null } | null,
): PickerPlace {
  if (feed === null) return 'none';
  if (feed.view === null) return 'skeleton';
  return feed.view.kind === 'thread' ? 'button' : 'none';
}
