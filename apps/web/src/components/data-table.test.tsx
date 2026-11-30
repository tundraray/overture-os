import { render, screen, waitFor } from '@/test/render';
import { UsersIcon } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import { setTestMedia } from '@/test/setup';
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

// UXRD Accessibility «A table row left», design-admin.md C3 · web.
describe('DataTable', () => {
  it.each([
    {
      left: 'B',
      before: ['A', 'B', 'C'],
      reducedMotion: false,
      focused: 'Remove: C',
    },
    {
      left: 'B',
      before: ['A', 'B', 'C'],
      reducedMotion: true,
      focused: 'Remove: C',
    },
    {
      left: 'B',
      before: ['A', 'B'],
      reducedMotion: false,
      focused: 'Remove: A',
    },
    { left: 'A', before: ['A'], reducedMotion: true, focused: 'h1' },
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

  // jsdom measures nothing: the cell's wrapper must state the content's width, or the button is clipped to 0 px.
  it('keeps a row action button in a wrapper as wide as its content', () => {
    render(<Screen names={['A']} />);

    const cell = screen
      .getByRole('button', { name: 'Remove: A' })
      .closest('td');
    expect(cell?.firstElementChild).toHaveClass('min-w-max');
  });
});
