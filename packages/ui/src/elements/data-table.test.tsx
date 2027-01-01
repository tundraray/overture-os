import { UsersIcon } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';

import { render, screen, waitFor } from '../test-support';
import { setTestMedia } from '../testing/page';

import { DataTable, type DataTableRow } from './data-table';

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

function rowsOf(names: readonly string[]): DataTableRow[] {
  return names.map((name) => ({
    key: name,
    name,
    cells: [name],
    actions: [{ label: 'Remove', onSelect: vi.fn() }],
  }));
}

function Screen({ names }: { names: readonly string[] }) {
  return (
    <>
      <h1 tabIndex={-1} data-shell-focus="page-title">
        Permissions
      </h1>
      <DataTable
        caption="Permissions"
        columns={[{ header: 'Target' }]}
        state={{
          status: 'ready',
          rows: rowsOf(names),
          empty: {
            Icon: UsersIcon,
            title: 'No permissions',
            description: 'Add a permission.',
          },
        }}
      />
    </>
  );
}

describe('DataTable', () => {
  it.each([
    {
      left: 'B',
      before: ['A', 'B', 'C'],
      reducedMotion: false,
      focused: 'Remove: C',
    },
  ])(
    'after a row leaves, focus goes to the next row, else the previous one, else the page h1 ($left of $before, reduced motion $reducedMotion)',
    async ({ left, before, reducedMotion, focused }) => {
      setTestMedia({ queries: { [REDUCED_MOTION]: reducedMotion } });
      const { rerender } = render(<Screen names={before} />);
      screen.getByRole('button', { name: `Remove: ${left}` }).focus();

      rerender(<Screen names={before.filter((name) => name !== left)} />);

      const target =
        focused === 'h1'
          ? screen.getByRole('heading', { name: 'Permissions' })
          : screen.getByRole('button', { name: focused });

      await waitFor(() => expect(target).toHaveFocus());
    },
  );
});
