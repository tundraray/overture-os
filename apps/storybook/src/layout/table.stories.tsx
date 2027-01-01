import preview from '#.storybook/preview';

import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@ui/elements/table';

const meta = preview.meta({
  title: 'Components/Tables and lists/Table',
  component: Table,
  parameters: {
    docs: {
      description: {
        component: `The bare table parts. A list of records takes the data table, which adds links, actions and the read states; use these parts only for a table it cannot draw.

A table has a caption that names it, visually hidden if the screen already shows the name. A narrow area scrolls the table inside its own block, not the page.`,
      },
    },
  },
  render: () => (
    <Table>
      <TableCaption className="sr-only">Prices by model</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">Model</TableHead>
          <TableHead scope="col" className="text-right">
            Input
          </TableHead>
          <TableHead scope="col" className="text-right">
            Output
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell>Claude Haiku 4.5</TableCell>
          <TableCell className="text-right tabular-nums">$1.00</TableCell>
          <TableCell className="text-right tabular-nums">$5.00</TableCell>
        </TableRow>
        <TableRow data-state="selected">
          <TableCell>Selected row</TableCell>
          <TableCell className="text-right tabular-nums">$3.00</TableCell>
          <TableCell className="text-right tabular-nums">$15.00</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  ),
});

export const Default = meta.story();
