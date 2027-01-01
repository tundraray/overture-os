import preview from '#.storybook/preview';

import { ROLE_LEVEL_TABLE } from '@/features/admin/levels/level-table';
import { NoMatchesRow } from '@/features/admin/levels/no-matches-row';
import { Table, TableBody } from '@ui/elements/table';

const meta = preview.meta({
  title: 'Blocks/Admin panel/No matches row',
  component: NoMatchesRow,
  args: {
    table: ROLE_LEVEL_TABLE,
    colSpan: 4,
    text: 'No servers match this search',
    onReset: () => undefined,
  },
  decorators: [
    (Story) => (
      <Table>
        <TableBody>
          <Story />
        </TableBody>
      </Table>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The row an access editor shows under its head when the filter hides every row; "Reset the filter" brings them all back.',
      },
    },
  },
});

export const Default = meta.story({});
