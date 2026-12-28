import { afterEach, expect, it, vi } from 'vitest';
import type { LiveEvent } from '@overture-os/contracts';
import { act, render, screen, waitFor } from '@/test/render';
import {
  ThreadDocumentsScope,
  useThreadDocuments,
} from '../../../../../desktop/src/renderer/conversation-documents';

afterEach(() => vi.unstubAllGlobals());

it('shares the document list across readers and stops tracking the previous conversation', async () => {
  const read = vi.fn(async () => ({ documents: [] }));
  type Listener = (source: string | null, event: LiveEvent) => void;
  const listeners = new Set<Listener>();
  vi.stubGlobal('desktop', {
    getThreadDocuments: read,
    onEvent(listener: Listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  function Reader({ id }: { id: string }) {
    return (
      <span>
        {id} {useThreadDocuments(id).status}
      </span>
    );
  }
  function workspace(id: string | null) {
    return (
      <ThreadDocumentsScope threadId={id}>
        <Reader id="first" />
        <Reader id="second" />
        <ThreadDocumentsScope threadId={id}>
          {id && <Reader id={id} />}
        </ThreadDocumentsScope>
      </ThreadDocumentsScope>
    );
  }
  async function change(threadId: string) {
    await act(async () => {
      for (const listener of listeners) {
        listener('root', {
          type: 'change',
          data: { threadId, agentId: threadId, kind: 'documents' },
        });
      }
    });
  }
  const { rerender } = render(workspace('first'));
  await waitFor(() =>
    expect(screen.getAllByText('first ready')).toHaveLength(2),
  );
  expect(read.mock.calls).toEqual([['first']]);
  expect(listeners.size).toBe(1);

  await change('first');
  expect(read.mock.calls).toEqual([['first'], ['first']]);

  rerender(workspace('second'));
  await waitFor(() =>
    expect(screen.getAllByText('second ready')).toHaveLength(2),
  );
  await change('first');
  expect(read.mock.calls).toEqual([['first'], ['first'], ['second']]);
  expect(listeners.size).toBe(1);

  rerender(workspace(null));
  expect(listeners.size).toBe(0);
  expect(read).toHaveBeenCalledTimes(3);
});
