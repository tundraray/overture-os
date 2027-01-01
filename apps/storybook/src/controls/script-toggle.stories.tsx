import preview from '#.storybook/preview';

import { ScriptToggle } from '@ui/elements/script-toggle';

const SCRIPT = `const orders = await tools.shop.search({ status: 'failed' });
return orders.map((order) => order.id);`;

const meta = preview.meta({
  title: 'Components/Buttons/Script toggle',
  component: ScriptToggle,
  args: { script: SCRIPT, density: 'data' },
  parameters: {
    docs: {
      description: {
        component:
          'The "Script" row of a code run: a button with `aria-expanded`, closed by default, that opens the script exactly as it went to the tool, with numbered lines. In the tool-call block (`data`) the code is at most 320 px high and is a Tab stop, so arrows scroll it; in a decision card (`ui`) it shows whole. It renders the parts of a description list, so it stands right after its `dt`.',
      },
    },
  },
  render: (args) => (
    <dl className="grid max-w-md grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
      <dt className="text-muted-foreground text-caption font-medium">Script</dt>
      <ScriptToggle {...args} />
    </dl>
  ),
});

export const Closed = meta.story();

export const Open = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
  },
});

export const LongScript = meta.story({
  args: {
    script: Array.from(
      { length: 40 },
      (_, line) => `console.log('line ${line + 1}');`,
    ).join('\n'),
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
  },
});
