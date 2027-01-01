import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import type { BlockEditor } from '@ui/documents/block-editor';
import { CommentsList } from '@ui/features/chat/comments/comments-list';
import { useComments } from '@ui/features/chat/comments/use-comments';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import {
  COMMENTS,
  commentsHandler,
  documentHandler,
  ownerDocument,
} from '../testing/documents';
import { PanelTab } from '../testing/panel-tab';
import { find } from '../testing/play';

import { DocumentStory, pressIn, selectPhrase } from './harness';

function List() {
  const comments = useComments({
    documentId: 7,
    updatedAt: ownerDocument().updatedAt,
    enabled: true,
    liveThreadId: null,
    onTextChanged: () => undefined,
  });

  return (
    <CommentsList
      comments={comments}
      handTo={ownerDocument().threadId}
      onQuote={() => undefined}
      onCancelNew={comments.cancelNew}
    />
  );
}

/** Selects a phrase and presses «Comment», the last button of the toolbar over it. */
const newComment = async (editor: BlockEditor) => {
  // The marks of the existing comments stand first, then the selection stays.
  await find('mark', editor.view.dom);
  await selectPhrase(editor, 'payment gateway');
  await pressIn(document, '[role="toolbar"] button:last-of-type');
};

/** The list on its own, as a narrow document shows it in place of the text. */
function ListPanel() {
  return (
    <ShellServicesProvider>
      <PanelTab>
        <List />
      </PanelTab>
    </ShellServicesProvider>
  );
}

const meta = preview.meta({
  title: 'Blocks/Documents/Document comments',
  component: ListPanel,
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '560px' },
      description: {
        component: [
          'Talk about phrases of a document: a mark on the phrase in the text and the list beside it, in the order of the phrases. A comment changes no text. Files, pictures and apps take no comments. The lists of a project and the runs of a task are not this: they have no quote, no place in a text, no replies and no “resolved”.',
          '',
          '**Layout.** From 880 px of the document’s width a column beside the text, standing there before the first comment so that nothing moves; narrower, in place of the text behind “Comments”, with a way back.',
          '',
          '**Pressing.** A press on a mark chooses its comment and scrolls the column to it; of several comments on a phrase the one with the shortest quote comes first, the next press takes the next. Where the comments are not beside the text, a popover under the phrase leads to them. “Hand to agent” is only the owner’s, while the conversation exists; the comment stays open until it is resolved. When the text changed before a comment was sent, the typed words stay and the phrase is selected again.',
          '',
          '**Text.** The quote is the phrase as it was and does not change with the document; the owner of an open comment sees it whole, since all of it goes to the agent with “Hand to agent”. The author’s name is always shown, the viewer’s own too. Deleting asks first: a comment cannot be brought back. A deleted comment with replies says it is deleted and keeps its quote and replies. A comment whose phrase is gone says so; its quote is not pressed.',
          '',
          '**Keyboard.** After the text Tab goes into the column: the filter, then the parts of each comment. Enter on a quote moves focus to the phrase in the text, F6 returns to the comment. The field is named “Comment” or “Reply”, described by the quote: Enter sends, Shift+Enter starts a line (under a finger Enter starts a line); Esc in an empty field closes the form. Marks are not stops of Tab.',
          '',
          '**Focus.** An opened form takes it into the field; cancel returns it where the form was opened from; a sent comment takes it; resolving or deleting moves it to the next comment, or to the heading when none is left.',
          '',
          '**Screen reader.** The column is “Comments” (`complementary`), each comment an `article` named “{author}, {time}: {start of the quote}”, the phrase a `mark` described as having a comment. “Comment added”, “Resolved” and “Handed to the agent” are announced politely, errors as alerts. The chosen comment has `aria-current`, its mark a line, so colour is not the only sign.',
        ].join('\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(commentsHandler(COMMENTS));
  },
});

export const Open = meta.story();

export const Resolved = meta.story({
  tags: ['!autodocs'],
  play: ({ canvasElement }) =>
    pressIn(canvasElement, '[role="radio"][aria-checked="false"]'),
});

export const Replying = meta.story({
  tags: ['!autodocs'],
  // «Reply» is the first of the actions under the first comment.
  play: ({ canvasElement }) =>
    pressIn(canvasElement, 'article > div.-ms-2 button'),
});

export const Empty = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(commentsHandler([]));
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/documents/:documentId/comments', async () => {
        await delay('infinite');
        return HttpResponse.json({ comments: [] });
      }),
    );
  },
});

export const Failed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(
        '/api/documents/:documentId/comments',
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
  },
});

export const BesideTheText = meta.story({
  tags: ['!autodocs'],
  render: () => <DocumentStory wide />,
  beforeEach: ({ msw }) => {
    msw.use(documentHandler(ownerDocument()));
  },
});

export const NewComment = meta.story({
  tags: ['!autodocs'],
  render: () => <DocumentStory wide act={newComment} />,
  beforeEach: ({ msw }) => {
    msw.use(documentHandler(ownerDocument()));
  },
});

export const BehindTheButton = meta.story({
  tags: ['!autodocs'],
  render: () => <DocumentStory />,
  beforeEach: ({ msw }) => {
    msw.use(documentHandler(ownerDocument()));
  },
});

export const PhoneWidth = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
