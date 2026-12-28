import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { FilesWidget, GrantedToolsView } from '@overture-os/ui';
import type { GrantedTool, ThreadFile } from '@overture-os/contracts';
import { render, screen } from '@/test/render';

describe('the shared conversation overview', () => {
  it('opens the files tab from the heading and the selected file from its own row', async () => {
    const file: ThreadFile = {
      id: '16daa429-1e07-4c0c-85d8-11c21fb945dc',
      name: 'notes.txt',
      kind: 'text',
      size: 5,
      mediaType: 'text/plain',
      createdAt: '2026-03-01T10:00:00.000Z',
      addedBy: null,
    };
    const showFiles = vi.fn();
    const showFile = vi.fn();
    render(
      <FilesWidget
        widget={{ status: 'ready', items: [file] }}
        onOpen={showFiles}
        renderTarget={(item, className, children) => (
          <button
            type="button"
            className={className}
            aria-label={item.name}
            onClick={() => showFile(item.id)}
          >
            {children}
          </button>
        )}
      />,
    );
    const user = userEvent.setup();
    const heading = screen.getByRole('button', { name: 'Files, 1' });
    await user.click(heading);
    expect(showFiles).toHaveBeenCalledWith(heading);
    await user.click(screen.getByRole('button', { name: 'notes.txt' }));
    expect(showFile).toHaveBeenCalledWith(file.id);
  });

  it('keeps a refused permission available for retry, then removes only the revoked row', async () => {
    const tools: GrantedTool[] = [
      { server: 'training', tool: 'note', title: 'Save a note' },
      { server: 'training', tool: 'draft', title: null },
    ];
    const announced = vi.fn();
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error('refused'))
      .mockResolvedValueOnce(undefined);
    function TestOverview() {
      const [items, setItems] = useState(tools);
      return (
        <GrantedToolsView
          widget={{ status: 'ready', items }}
          stillGranted={(tool) =>
            items.some(
              (row) => row.server === tool.server && row.tool === tool.tool,
            )
          }
          onRevoked={announced}
          revokeTool={async (tool) => {
            await send(tool);
            setItems(
              items.filter(
                (row) => row.tool !== tool.tool || row.server !== tool.server,
              ),
            );
          }}
        />
      );
    }
    const user = userEvent.setup();
    render(<TestOverview />);
    const name = 'Revoke permission: Save a note, training';
    await user.click(screen.getByRole('button', { name }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't revoke. Try again.",
    );
    expect(announced).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name }));
    expect(screen.queryByRole('button', { name })).toBeNull();
    expect(
      screen.getByRole('button', {
        name: 'Revoke permission: draft, training',
      }),
    ).toBeEnabled();
    expect(announced).toHaveBeenCalledWith('Save a note');
  });
});
