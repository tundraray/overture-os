import { describe, expect, it } from 'vitest';

import { conversationMatch } from '@overture-os/contracts/testing';

import { render, screen, ShellServicesProvider } from '../test-support';

import { SearchResult } from './search-result';

// A title match whose found word lies past the row's one-line truncation showed no mark at all.
describe('SearchResult — the title of a title match', () => {
  it.each([
    {
      name: 'keeps a title found near its start',
      title: 'Timeout of thirty',
      marks: [{ start: 11, end: 17 }],
      shown: 'Timeout of thirty',
      marked: 'thirty',
    },
    {
      name: 'starts from the word boundary before a far mark',
      title: 'Timeout of thirty seconds in payment-service',
      marks: [{ start: 29, end: 36 }],
      shown: '…seconds in payment-service',
      marked: 'payment',
    },
    {
      name: 'leaves out a long word that would hide the mark again',
      title: 'Supercalifragilisticexpialidocious kangaroo',
      marks: [{ start: 35, end: 43 }],
      shown: '…kangaroo',
      marked: 'kangaroo',
    },
    {
      name: 'leaves out a hyphenated word whole instead of cutting it',
      title: 'Why payment-service needs timeout',
      marks: [{ start: 26, end: 33 }],
      shown: '…needs timeout',
      marked: 'timeout',
    },
  ])('$name', ({ title, marks, shown, marked }) => {
    const match = conversationMatch({
      threadId: 't1',
      title,
      place: 'title',
      seq: null,
      titleMarks: marks,
      snippet: null,
    });

    render(
      <ShellServicesProvider>
        <ul>
          <SearchResult
            match={match}
            opened={false}
            now={new Date(match.at)}
            link={<button type="button" />}
          />
        </ul>
      </ShellServicesProvider>,
    );

    const mark = screen.getByText(marked, { selector: 'mark' });
    expect(mark.parentElement).toHaveTextContent(shown);
    expect(mark.parentElement?.textContent).toBe(shown);
  });
});
