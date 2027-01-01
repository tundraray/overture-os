import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TEXT_PREVIEW_BYTES } from '@overture-os/client';
import type { ThreadFile } from '@overture-os/contracts';

import { ShellServicesContext } from '../../lib/shell/shell-services';
import { createTestShellServices, render, screen } from '../../test-support';

import { FileTab } from './file-tab';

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

afterEach(() => vi.restoreAllMocks());

/** Opens the tab of `notes.txt` in a conversation that holds it. */
function openTab() {
  const services = createTestShellServices();
  const { apiClient } = services;

  vi.spyOn(apiClient, 'listThreadFiles').mockResolvedValue({
    files: [file],
  });

  const readFileText = vi
    .spyOn(apiClient, 'readFileText')
    .mockResolvedValue('Training <b>example</b>');

  const saveFile = vi.spyOn(apiClient, 'saveFile').mockResolvedValue();

  render(
    <ShellServicesContext.Provider value={services}>
      <FileTab tab={tab} onClose={vi.fn()} />
    </ShellServicesContext.Provider>,
  );

  return { readFileText, saveFile };
}

describe('FileTab', () => {
  it('renders the long text as text, reports truncation, and downloads the original file', async () => {
    const { readFileText, saveFile } = openTab();

    expect(
      await screen.findByRole('region', { name: 'Text of “notes.txt”' }),
    ).toHaveTextContent('Training <b>example</b>');

    expect(readFileText).toHaveBeenCalledWith(file.id);
    expect(screen.getAllByText(/Showing the first 200 KB/)).toHaveLength(2);

    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Download' }));

    expect(saveFile).toHaveBeenCalledWith(file);
  });
});
