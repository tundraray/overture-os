import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { screen } from 'storybook/test';

import { DOCUMENT_MAX_CHARS } from '@overture-os/contracts';

import { apiError } from '@/test/api-error';
import type { BlockEditor } from '@ui/documents/block-editor';
import { documentHandler, ownerDocument } from '../testing/documents';
import { BORIS } from '../testing/people';
import { SLOW, text } from '../testing/play';

import { DocumentStory, pressIn, pressKey, typeAtEnd } from './harness';

const typed = (editor: BlockEditor) =>
  typeAtEnd(editor, ' Confirmed by the logs.');

/** Saves with the keys, once the row with "Save" says there is something to save. */
const save = async (editor: BlockEditor) => {
  await screen.findByRole(
    'button',
    { name: text('common.instructionField.save') },
    SLOW,
  );

  pressKey(editor.view.dom, 's', { code: 'KeyS', ctrlKey: true });
};

const saved = async (editor: BlockEditor) => {
  typed(editor);
  await save(editor);
};

const compared = async (editor: BlockEditor) => {
  await saved(editor);
  await pressIn(document, '[role="alert"] button:last-of-type');
};

/** A text of paragraphs `left` characters short of the limit. */
const longText = (left: number) => {
  const paragraph = `${'The gateway answered late. '.repeat(75)}\n\n`;
  const size = DOCUMENT_MAX_CHARS - left;
  return paragraph
    .repeat(Math.ceil(size / paragraph.length))
    .slice(0, size)
    .trim();
};

const saveAnswers = (answer: () => Response | Promise<Response>) =>
  http.put('/api/documents/:documentId', answer);

/** The document was saved by another person after it was opened. */
const changedUnder = () => {
  let reads = 0;

  return [
    http.get('/api/documents/:documentId', () =>
      HttpResponse.json(
        ownerDocument(
          reads++ === 0
            ? {}
            : {
                version: 4,
                writer: null,
                person: BORIS.name,
                updatedAt: '2026-12-20T15:02:00.000Z',
                text: `${ownerDocument().text}\n\nThe provider confirmed it.`,
              },
        ),
      ),
    ),
    saveAnswers(() =>
      apiError(409, 'DOCUMENT_VERSION_CONFLICT', 'The document changed'),
    ),
  ];
};

const meta = preview.meta({
  title: 'Blocks/Documents/Document editor',
  component: DocumentStory,
  args: { act: typed },
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '560px' },
      description: {
        component: [
          'The save row of a document being edited. It appears only when there is something to save, over the bottom of the tab, without moving the text; it goes when “Cancel” or undo brings the saved text back.',
          '',
          '“Save” and Ctrl/⌘+S save. While saving, the text and the buttons are not available. “Saved” stands for four seconds. A failed save keeps the text, and the same button repeats it. Near the limit of the length the row counts the characters left; over it the input is not cut, the save shows an error and nothing is sent.',
          '',
          'A comment is attached to the saved text, so an unsaved edit asks to save first. When the saved text changed under the edit, “Save” asks which text stays. A newer saved text goes into the editor in place while nothing is changed, with the scroll and the caret at the same block; under an unsaved edit a line says who changed the document and when. When the right to edit or the document is gone, the typed text stays on screen and can be copied.',
          '',
          '**Focus and announcements.** A choice takes focus when it appears. The state of the row is announced politely, errors and choices as alerts.',
        ].join('\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(documentHandler(ownerDocument()));
  },
});

export const Changed = meta.story();

export const Saving = meta.story({
  tags: ['!autodocs'],
  args: { act: saved },
  beforeEach: ({ msw }) => {
    msw.use(
      saveAnswers(async () => {
        await delay('infinite');
        return HttpResponse.json(ownerDocument());
      }),
    );
  },
});

export const Saved = meta.story({
  tags: ['!autodocs'],
  args: { act: saved },
  beforeEach: ({ msw }) => {
    msw.use(
      saveAnswers(() => HttpResponse.json(ownerDocument({ version: 4 }))),
    );
  },
});

export const SaveFailed = meta.story({
  tags: ['!autodocs'],
  args: { act: saved },
  beforeEach: ({ msw }) => {
    msw.use(saveAnswers(() => new HttpResponse(null, { status: 500 })));
  },
});

export const NearLimit = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(documentHandler(ownerDocument({ text: longText(3000) })));
  },
});

export const OverLimit = meta.story({
  tags: ['!autodocs'],
  args: {
    act: async (editor) => {
      typeAtEnd(editor, ' More words.'.repeat(400));
      await save(editor);
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(documentHandler(ownerDocument({ text: longText(3000) })));
  },
});

export const ChangedUnderTheEdit = meta.story({
  tags: ['!autodocs'],
  args: { act: saved },
  beforeEach: ({ msw }) => {
    msw.use(...changedUnder());
  },
});

export const ComparedWithCurrent = meta.story({
  tags: ['!autodocs'],
  args: { act: compared },
  beforeEach: ({ msw }) => {
    msw.use(...changedUnder());
  },
});

export const AccessLost = meta.story({
  tags: ['!autodocs'],
  args: { act: saved },
  beforeEach: ({ msw }) => {
    msw.use(
      saveAnswers(() => apiError(403, 'ITEM_FORBIDDEN', 'No right to edit')),
    );
  },
});

export const PhoneWidth = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
