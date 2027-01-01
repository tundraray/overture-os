import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { useState } from 'react';

import { DocumentText } from '@ui/documents/document-parts';
import {
  DocumentHistory,
  type HistoryView,
  type VersionMode,
} from '@ui/documents/document-versions';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { ownerDocument, versionHandlers } from '../testing/documents';
import { PanelTab } from '../testing/panel-tab';

import { pressIn } from './harness';

function History({
  view: initial = { name: 'versions', from: null },
  mode: initialMode = 'changes',
  readOnly = false,
}: {
  view?: HistoryView;
  mode?: VersionMode;
  readOnly?: boolean;
}) {
  const [view, setView] = useState(initial);
  const [mode, setMode] = useState(initialMode);

  return (
    <ShellServicesProvider>
      <PanelTab>
        <DocumentHistory
          liveThreadId={null}
          document={ownerDocument({ readOnly })}
          view={view}
          onView={setView}
          versionMode={mode}
          onVersionMode={setMode}
          onBack={() => undefined}
          onReverted={() => undefined}
          onRefused={() => undefined}
          renderText={(text) => <DocumentText text={text} />}
        />
      </PanelTab>
    </ShellServicesProvider>
  );
}

const meta = preview.meta({
  title: 'Blocks/Documents/Document versions',
  component: History,
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '440px' },
      description: {
        component:
          'The views “Versions” and “Version” of a document: the variant of the version history without texts in the list. The whole row is a button that opens the version, which starts with its changes against the previous one. Version 1 has nothing to compare and shows its text. “Restore this version” is missing on the current version and in a conversation that takes no changes. Back in the list, focus returns to the row of the version that was open; after a restore it goes to “Versions” in the tab’s actions and the restore is announced.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(...versionHandlers);
  },
});

export const Versions = meta.story();

export const VersionChanges = meta.story({
  args: { view: { name: 'version', version: 2 } },
});

export const VersionText = meta.story({
  args: { view: { name: 'version', version: 2 }, mode: 'text' },
});

export const FirstVersion = meta.story({
  args: { view: { name: 'version', version: 1 } },
});

export const ReadOnly = meta.story({
  args: { view: { name: 'version', version: 2 }, readOnly: true },
});

export const RestoreFailed = meta.story({
  tags: ['!autodocs'],
  args: { view: { name: 'version', version: 2 } },
  beforeEach: ({ msw }) => {
    msw.use(
      http.post(
        '/api/documents/:documentId/revert',
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
  },
  // «Restore this version» is the last button under the changes.
  play: ({ canvasElement }) =>
    pressIn(canvasElement, 'article > div.justify-end button'),
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/documents/:documentId/versions', async () => {
        await delay('infinite');
        return HttpResponse.json({ versions: [] });
      }),
    );
  },
});

export const Failed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(
        '/api/documents/:documentId/versions',
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
  },
});
