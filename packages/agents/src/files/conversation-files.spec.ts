import type { FileSummary } from '@overture-os/contracts';
import type { FilesRepository, SettingsRepository } from '@overture-os/db';

import type { History, NewHistoryEntry } from '../session/history';
import type { HistoryEntry } from '../session/history-entries';
import type { Sessions } from '../session/sessions';

import { ConversationFiles } from './conversation-files';

const file = (id: string, name: string): FileSummary => ({
  id,
  name,
  mediaType: 'text/csv',
  kind: 'text',
  size: 10,
});

const WRITTEN = file('file-1', 'written.csv');
const ATTACHED = file('file-2', 'attached.csv');
/** In the tree, but only a subagent's history refers to it. */
const OTHERS = file('file-3', 'others.csv');

function message(files: FileSummary[]): NewHistoryEntry {
  return {
    kind: 'user_message',
    content: {
      text: 'look',
      tools: [],
      schedule: null,
      sentAt: null,
      files,
      mentions: [],
      context: null,
      installationId: null,
    },
  };
}

/** The files the entries of the tree refer to, and the owner's file no entry refers to yet. */
const ROWS = [ATTACHED, WRITTEN, OTHERS].map((summary) => ({
  ...summary,
  createdAt: new Date(0),
  addedBy: null,
  addedByName: null,
  addedByType: null,
}));

function filesOf(history: readonly HistoryEntry[]): ConversationFiles {
  return new ConversationFiles(
    {
      listInTree: async (
        _root: string,
        _owner: string,
        unwritten: readonly string[],
      ) =>
        ROWS.filter(
          ({ id }) => id !== ATTACHED.id || unwritten.includes(ATTACHED.id),
        ),
    } as unknown as FilesRepository,
    {} as SettingsRepository,
    { after: async () => history } as unknown as History,
    {
      get: async () => ({ parentId: null, forkedThroughSeq: null }),
    } as unknown as Sessions,
  );
}

// Red if the model is told of an attached file only a step after the message it came with.
it('the files of an agent include the one of a message the step delivers and has not written', async () => {
  const files = filesOf([
    { seq: 1, createdAt: new Date(0), ...message([WRITTEN]) } as HistoryEntry,
  ]);

  const listed = await files.listOfAgent('agent-1', 'agent-1', 'user-1', [
    message([ATTACHED]),
  ]);

  expect(listed.map(({ name }) => name)).toEqual([
    'attached.csv',
    'written.csv',
  ]);
});
