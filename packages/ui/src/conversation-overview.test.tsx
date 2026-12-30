import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { GrantedTool } from '@overture-os/contracts';
import { GrantedToolsView, grantKeyOf } from './granted-tools';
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
      ...['python a.py', 'python b.py'].map((command) => ({
        server: 'plugin:project_folder',
        tool: 'run_program',
        title: 'Run program',
        command,
      })),
    ];
    const announced = vi.fn();
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error('refused'))
      .mockResolvedValue(undefined);
    function TestOverview() {
      const [items, setItems] = useState(tools);
      return (
        <GrantedToolsView
          widget={{ status: 'ready', items }}
          stillGranted={(tool) =>
            items.some((row) => grantKeyOf(row) === grantKeyOf(tool))
          }
          onRevoked={announced}
          revokeTool={async (tool) => {
            await send(tool);
            setItems(
              items.filter((row) => grantKeyOf(row) !== grantKeyOf(tool)),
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
    // Two commands of one action are two permissions: only the pressed one goes.
    await user.click(
      screen.getByRole('button', {
        name: 'Revoke permission: Run a program, python a.py, Project folder',
      }),
    );
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({ command: 'python a.py' }),
    );
    expect(screen.queryByText('python a.py')).toBeNull();
    expect(screen.getByText('python b.py')).toBeVisible();
  });
});
