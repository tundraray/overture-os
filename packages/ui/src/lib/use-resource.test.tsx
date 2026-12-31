import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiRequestError } from '@overture-os/client';

import { act, fireEvent, render, renderHook, screen } from '../test-support';

import { useDebouncedValue, USER_SEARCH_DELAY_MS } from './use-debounced-value';
import { usePagedResource, useResource, type Page } from './use-resource';

afterEach(() => {
  vi.useRealTimers();
});

/** A read the test answers by hand, in any order. */
function controlledReads<T>() {
  const pending = new Map<string, PromiseWithResolvers<T>>();

  const read = vi.fn((arg: string) => {
    const resolvers = Promise.withResolvers<T>();
    pending.set(arg, resolvers);
    return resolvers.promise;
  });

  const answer = (arg: string, value: T) =>
    act(async () => {
      pending.get(arg)?.resolve(value);
    });

  const fail = (arg: string, error: unknown) =>
    act(async () => {
      pending.get(arg)?.reject(error);
    });

  return { read, answer, fail };
}

type Person = { name: string };

/** The user screen's search in miniature: debounced text keys a paged read. */
function SearchProbe({
  loadPage,
}: {
  loadPage: (query: string, cursor: string | null) => Promise<Page<Person>>;
}) {
  const [text, setText] = useState('');
  const query = useDebouncedValue(text, USER_SEARCH_DELAY_MS);

  const people = usePagedResource(
    (cursor) => loadPage(query, cursor),
    query,
    'admin',
  );

  return (
    <>
      <input
        aria-label="Search"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <ul aria-label="Users">
        {people.items.map((person) => (
          <li key={person.name}>{person.name}</li>
        ))}
      </ul>
    </>
  );
}

const shownNames = () =>
  screen.queryAllByRole('listitem').map((item) => item.textContent);

describe('read on open', () => {
  it.each<[string, () => Promise<void>]>([
    [
      'an answer for a previous key is dropped',
      async () => {
        const reads = controlledReads<string>();

        const { result, rerender } = renderHook(
          ({ key }) => useResource(() => reads.read(key), key, 'admin'),
          {
            initialProps: { key: 'roles' },
          },
        );

        rerender({ key: 'users' });
        await reads.answer('users', 'Users');
        await reads.answer('roles', 'Roles');
        expect(result.current.status).toBe('ready');
        expect(result.current.data).toBe('Users');
      },
    ],
    [
      'a failed reload keeps the data on screen, a 404 on reload takes it away',
      async () => {
        const reads = controlledReads<string>();

        const { result } = renderHook(() =>
          useResource(() => reads.read('r1'), 'r1', 'admin'),
        );

        await reads.answer('r1', 'Analysts');
        act(() => result.current.reload());

        await reads.fail(
          'r1',
          new ApiRequestError({
            kind: 'network',
            method: 'GET',
            path: '/api/admin/roles/r1',
          }),
        );

        expect(result.current.status).toBe('ready');
        expect(result.current.data).toBe('Analysts');

        act(() => result.current.reload());

        await reads.fail(
          'r1',
          new ApiRequestError({
            kind: 'not_found',
            method: 'GET',
            path: '/api/admin/roles/r1',
            status: 404,
            code: 'ROLE_NOT_FOUND',
          }),
        );

        expect(result.current.status).toBe('error');
        expect(result.current.data).toBeUndefined();
      },
    ],
    [
      'a failed reload of a list keeps the loaded pages, and «Show more» works again',
      async () => {
        const reads = controlledReads<Page<string>>();

        const { result } = renderHook(() =>
          usePagedResource(
            (cursor) => reads.read(cursor ?? 'first'),
            'users',
            'admin',
          ),
        );

        await reads.answer('first', { items: ['Anna'], nextCursor: 'c2' });
        act(() => result.current.loadMore());
        await reads.answer('c2', { items: ['Bob'], nextCursor: 'c3' });
        // The reload overtakes a page still on its way.
        act(() => result.current.loadMore());
        act(() => result.current.reload());

        await reads.fail(
          'first',
          new ApiRequestError({
            kind: 'network',
            method: 'GET',
            path: '/api/admin/users',
          }),
        );

        expect(result.current.status).toBe('ready');
        expect(result.current.items).toEqual(['Anna', 'Bob']);

        act(() => result.current.loadMore());
        await reads.answer('c3', { items: ['Clara'], nextCursor: null });
        expect(result.current.items).toEqual(['Anna', 'Bob', 'Clara']);
      },
    ],
    [
      '«Show more» pressed during a reload sends nothing, so the rows of the reload are shown',
      async () => {
        const reads = controlledReads<Page<string>>();

        const { result } = renderHook(() =>
          usePagedResource(
            (cursor) => reads.read(cursor ?? 'first'),
            'users',
            'admin',
          ),
        );

        await reads.answer('first', { items: ['Anna'], nextCursor: 'c2' });
        act(() => result.current.reload());
        act(() => result.current.loadMore());

        await reads.answer('first', {
          items: ['Anna', 'Bob'],
          nextCursor: 'c2',
        });

        expect(reads.read.mock.calls.map(([cursor]) => cursor)).toEqual([
          'first',
          'first',
        ]);

        expect(result.current.items).toEqual(['Anna', 'Bob']);
      },
    ],
    [
      'a search reads 300 ms after the last keystroke and shows the answer for «anna» even when «an» answers later',
      async () => {
        vi.useFakeTimers();
        const reads = controlledReads<Page<Person>>();
        const loadPage = (query: string) => reads.read(query);
        render(<SearchProbe loadPage={loadPage} />);
        const search = screen.getByRole('textbox', { name: 'Search' });

        fireEvent.change(search, { target: { value: 'a' } });

        act(() => {
          vi.advanceTimersByTime(100);
        });

        fireEvent.change(search, { target: { value: 'an' } });

        act(() => {
          vi.advanceTimersByTime(299);
        });

        expect(reads.read.mock.calls.map(([query]) => query)).toEqual(['']);

        act(() => {
          vi.advanceTimersByTime(1);
        });

        expect(reads.read.mock.calls.map(([query]) => query)).toEqual([
          '',
          'an',
        ]);

        fireEvent.change(search, { target: { value: 'anna' } });

        act(() => {
          vi.advanceTimersByTime(300);
        });

        expect(reads.read.mock.calls.map(([query]) => query)).toEqual([
          '',
          'an',
          'anna',
        ]);

        await reads.answer('anna', {
          items: [{ name: 'Anna Peters' }],
          nextCursor: null,
        });

        await reads.answer('an', {
          items: [{ name: 'Andrew Smith' }, { name: 'Anna Peters' }],
          nextCursor: null,
        });

        expect(shownNames()).toEqual(['Anna Peters']);
      },
    ],
  ])('%s', async (_name, play) => {
    await play();
  });
});
