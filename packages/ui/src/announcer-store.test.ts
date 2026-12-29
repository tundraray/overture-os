import { describe, expect, it } from 'vitest';

import { createAnnouncerStore } from './announcer-store';

const keys = (store: ReturnType<typeof createAnnouncerStore>) =>
  store.getState().queue.map((item) => item.announcement.key);

describe('announcer-store — one live message at a time', () => {
  // Catches: the polite region keeping every earlier phrase («Waiting for your answer: …» lines pile up), and two cards
  //   that appear together losing the first phrase (agent-guidance UXRD, Accessibility: two phrases in turn).
  it('a later announce replaces the message; phrases of one task stay together', async () => {
    const store = createAnnouncerStore();

    store.getState().announce('announce.copied');
    store.getState().announce('announce.linkCopied');
    expect(keys(store)).toEqual(['announce.copied', 'announce.linkCopied']);

    await Promise.resolve();
    store.getState().announce('announce.messageQueued');
    expect(keys(store)).toEqual(['announce.messageQueued']);
  });
});
