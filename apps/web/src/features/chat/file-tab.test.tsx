import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ConversationFileTab, FileView } from '@overture-os/ui';
import { TEXT_PREVIEW_BYTES } from '@overture-os/client';
import type { ThreadFile } from '@overture-os/contracts';
import { render, screen } from '@/test/render';

const file: ThreadFile = {
  id: '16daa429-1e07-4c0c-85d8-11c21fb945dc',
  name: 'notes.txt',
  kind: 'text',
  size: TEXT_PREVIEW_BYTES + 10,
  mediaType: 'text/plain',
  createdAt: '2026-03-01T10:00:00.000Z',
  addedBy: null,
};
const tab = {
  kind: 'file' as const,
  threadId: 'thread',
  fileId: file.id,
  name: file.name,
};

describe('the shared conversation file tab', () => {
  it('does not request the contents when the file is absent from the conversation', async () => {
    const readFileText = vi.fn();
    render(
      <ConversationFileTab
        tab={tab}
        api={{ listThreadFiles: async () => ({ files: [] }), readFileText }}
        onClose={vi.fn()}
        download={vi.fn()}
        renderView={() => null}
      />,
    );
    expect(await screen.findByText("Couldn't open the file.")).toBeVisible();
    expect(readFileText).not.toHaveBeenCalled();
  });

  it('renders the long text as text, reports truncation, and downloads the original file', async () => {
    const readFileText = vi.fn().mockResolvedValue('Training <b>example</b>');
    const download = vi.fn();
    render(
      <ConversationFileTab
        tab={tab}
        api={{ listThreadFiles: async () => ({ files: [file] }), readFileText }}
        onClose={vi.fn()}
        download={download}
        renderView={(view) => (
          <FileView
            {...view}
            download={download}
            renderMarkdown={(text) => text}
          />
        )}
      />,
    );
    expect(
      await screen.findByRole('region', { name: 'Text of “notes.txt”' }),
    ).toHaveTextContent('Training <b>example</b>');
    expect(readFileText).toHaveBeenCalledWith(file.id);
    expect(screen.getAllByText(/Showing the first 200 KB/)).toHaveLength(2);
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Download' }));
    expect(download).toHaveBeenCalledWith(file);
  });
});
