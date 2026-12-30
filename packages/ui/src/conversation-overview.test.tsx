import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { GrantedTool } from '@overture-os/contracts';
import { GrantedToolsView } from './granted-tools';
import { render, screen } from './test-support';

describe('the granted tools of the conversation overview', () => {
  it('keeps a refused permission available for retry, then removes only the revoked row', async () => {
    const tools: GrantedTool[] = [
      { server: 'training', tool: 'note', title: 'Save a note' },
      { server: 'training', tool: 'draft', title: null },
      {
        server: 'plugin:project_folder',
        tool: 'add_note',
        title: 'Add note',
      },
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
    // A plugin's action reads by the names of the action and the plugin, never by their keys.
    expect(
      screen.getByRole('button', {
        name: 'Revoke permission: Add note, Project folder',
      }),
    ).toBeEnabled();
  });
});
