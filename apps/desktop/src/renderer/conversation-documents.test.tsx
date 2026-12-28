import { afterEach, expect, it, vi } from 'vitest';
import type { Document, LiveEvent } from '@overture-os/contracts';
import { act, render, screen, waitFor } from '@testing-library/react';
import { IntlProvider } from 'use-intl';
import { formats, uiMessages } from '@overture-os/ui';
import {
  DocumentProvider,
  DocumentTab,
  ThreadDocumentsScope,
  useThreadDocuments,
} from './conversation-documents';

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
  const { rerender } = render(workspace('first'), {
    wrapper: ({ children }) => (
      <IntlProvider locale="en" messages={uiMessages.en} formats={formats}>
        {children}
      </IntlProvider>
    ),
  });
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

it.each([
  { failure: new Error('connection lost'), shown: 'Saved text' },
  {
    failure: { code: 'DOCUMENT_NOT_FOUND' },
    shown: 'This document no longer exists',
  },
])(
  'after a reconnect a document whose first read failed shows: $shown',
  async ({ failure, shown }) => {
    const document: Document = {
      id: 1,
      title: 'Report',
      description: '',
      report: false,
      chars: 10,
      writing: false,
      updatedAt: '2026-01-01T00:00:00.000Z',
      text: 'Saved text',
      owner: { id: 'user-1', name: 'Ann' },
      access: 'view',
    };
    const listeners = new Set<(source: null, event: LiveEvent) => void>();
    vi.stubGlobal('desktop', {
      getDocument: vi.fn(async () => document).mockRejectedValueOnce(failure),
      setUnsavedChangesPrompt: async () => {},
      onEvent(listener: (source: null, event: LiveEvent) => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    });
    render(
      <DocumentProvider>
        <DocumentTab
          documentId={1}
          draftKey="document:1"
          threadId="thread"
          openThread={async () => {}}
          onClose={() => {}}
        />
      </DocumentProvider>,
      {
        wrapper: ({ children }) => (
          <IntlProvider locale="en" messages={uiMessages.en} formats={formats}>
            {children}
          </IntlProvider>
        ),
      },
    );
    await screen.findByRole('button', { name: /Try again|Close tab/ });

    await act(async () => {
      for (const listener of listeners)
        listener(null, { type: 'ready', data: {} });
    });

    expect(await screen.findByText(shown)).toBeInTheDocument();
  },
);
