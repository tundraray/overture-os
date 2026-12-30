import type {
  MessageKeys,
  Messages,
  NestedKeyOf,
  TranslationValues,
} from 'use-intl';
import { createStore, type StoreApi } from 'zustand/vanilla';

/** A full catalog key («announce.copied», «account.language.announced»). */
export type AnnouncementKey = MessageKeys<Messages, NestedKeyOf<Messages>>;

/**
 * A built-in tool's name as a value: `Announcer` shows its title from the `tools` catalogue; `title` — what a plugin's
 * action reads by when the catalogue lacks it.
 */
export type BuiltinToolValue = {
  builtinTool: string;
  title?: string | undefined;
};

/** Another catalogue phrase as a value: `Announcer` translates it first (a waiting card's title in feed-widgets MC-7). */
export type MessageValue = {
  message: AnnouncementKey;
  values?: TranslationValues;
};

export type AnnouncementValues = Record<
  string,
  TranslationValues[string] | BuiltinToolValue | MessageValue
>;

/** A phrase as data: `Announcer` translates it when it shows it, so it follows the interface language (KD-5). */
export type Announcement = {
  key: AnnouncementKey;
  values?: AnnouncementValues;
};

/** A phrase of the live message; `seq` grows with every `announce`, so a repeated phrase is a new one. */
export type QueuedAnnouncement = { seq: number; announcement: Announcement };

export type AnnouncerState = {
  /**
   * The one live message of the shell's only polite live region: the phrases announced in the same task, each its own
   * node, so phrases announced together are spoken in turn (agent-guidance UXRD, Accessibility). A later `announce`
   * replaces the whole message; empty before the first `announce`.
   */
  queue: readonly QueuedAnnouncement[];
  announce: (key: AnnouncementKey, values?: AnnouncementValues) => void;
};

export type AnnouncerStore = StoreApi<AnnouncerState>;

/** `announcer` for one feed: what the feed announces while not `audible` is dropped. */
export function announcerWhile(
  announcer: AnnouncerStore,
  audible: () => boolean,
): AnnouncerStore {
  return createStore<AnnouncerState>()(() => ({
    queue: [],
    announce: (key, values) => {
      if (audible()) announcer.getState().announce(key, values);
    },
  }));
}

export function createAnnouncerStore(): AnnouncerStore {
  let seq = 0;
  /** Whether an earlier `announce` of the current task started the live message. */
  let batching = false;
  return createStore<AnnouncerState>()((set) => ({
    queue: [],
    announce: (key, values) => {
      seq += 1;
      const next = { seq, announcement: { key, values } };
      if (batching) {
        set((state) => ({ queue: [...state.queue, next] }));
        return;
      }
      batching = true;
      queueMicrotask(() => {
        batching = false;
      });
      set({ queue: [next] });
    },
  }));
}
