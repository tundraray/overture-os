import type {
  AgentPageView,
  ConversationView,
  HistoryEntry,
  HistoryQuery,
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
