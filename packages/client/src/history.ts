import {
  sameMentionRef,
  type AgentPageView,
  type ConversationView,
  type HistoryEntry,
  type HistoryQuery,
} from '@overture-os/contracts';

/**
 * Pages from `fromSeq` until `nextAfterSeq` is null: the last page and the entries after `fromSeq`. Without
 * `fromSeq` the first page is the last window of the history.
 */
export async function readToEnd<Page extends ConversationView | AgentPageView>(
  readPage: (query: HistoryQuery) => Promise<Page>,
  fromSeq: number | null,
): Promise<{
  page: Page;
  pages: Page[];
  added: HistoryEntry[];
  lastSeq: number;
}> {
  const added: HistoryEntry[] = [];
  const pages: Page[] = [];
  let lastSeq = fromSeq ?? 0;
  let page = await readPage(fromSeq === null ? {} : { afterSeq: fromSeq });

  for (;;) {
    pages.push(page);

    for (const entry of page.entries) {
      // The next page may overlap the last entry.
      if (entry.seq > lastSeq) {
        added.push(entry);
        lastSeq = entry.seq;
      }
    }

    if (page.nextAfterSeq === null) return { page, pages, added, lastSeq };

    page = await readPage({ afterSeq: page.nextAfterSeq });
  }
}

/** Tool results, launched agents and procedure progress update the answer at its existing sequence number. */
export async function readOpenToolEntries(
  readPage: (query: HistoryQuery) => Promise<ConversationView | AgentPageView>,
  entries: readonly HistoryEntry[],
) {
  const updated = new Map<number, HistoryEntry>();

  const parents = entries.filter(
    (entry) =>
      entry.kind === 'model_answer' &&
      entry.content.toolCalls.some(
        ({ state, procedure }) =>
          state !== 'done' ||
          procedure?.status === 'pending' ||
          procedure?.status === 'running',
      ),
  );

  await Promise.all(
    parents.map(async ({ seq }) => {
      const page = await readPage({ afterSeq: seq - 1 });
      const entry = page.entries.find((candidate) => candidate.seq === seq);
      if (entry !== undefined) updated.set(seq, entry);
    }),
  );

  return updated;
}

export function windowMarks(
  initial: Pick<ConversationView, 'starredSeqs' | 'unavailableMentions'>,
  pages: readonly (ConversationView | AgentPageView)[],
) {
  const starred = new Set(initial.starredSeqs);
  const unavailable = [...initial.unavailableMentions];

  for (const page of pages) {
    if (!('chat' in page)) continue;

    for (const seq of page.starredSeqs) starred.add(seq);

    for (const ref of page.unavailableMentions) {
      if (!unavailable.some((other) => sameMentionRef(other, ref))) {
        unavailable.push(ref);
      }
    }
  }

  return {
    starredSeqs: [...starred],
    unavailableMentions: unavailable,
  };
}
