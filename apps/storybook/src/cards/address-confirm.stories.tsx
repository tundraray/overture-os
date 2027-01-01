import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import { AddressConfirmDialog } from '@ui/features/chat/content/address-confirm';

const HREF =
  'https://status.example.com/incidents/2026-12-20?service=checkout&window=last-night';

const meta = preview.meta({
  title: 'Blocks/Chat cards/Address confirm',
  component: AddressConfirmDialog,
  args: {
    address: { kind: 'new-tab', href: HREF },
    onClose: fn(),
    title: 'Open an address from the visualization?',
    source: 'inline-vis',
  },
  parameters: {
    docs: {
      story: { inline: false, height: '420px' },
      description: {
        component: [
          'The confirmation before an address an isolated page asked for is opened: a visualization or a server’s widget.',
          '',
          '**Text.** The address is shown character by character, never cut, shortened to a domain or made a link, so it can be selected and copied.',
          '',
          '**Behaviour.** “Open” opens a web address in a new tab and a mail address in the mail program. “Cancel”, Esc and a press beside the dialog open nothing. Addresses the page sends while the dialog is open are dropped.',
          '',
          '**Keyboard and focus.** An `alertdialog` named by its title, described by the text and the address. Focus starts on “Cancel”, so an Enter right after it appears opens nothing; Tab stays between “Cancel” and “Open”. After closing in any way focus returns to the frame.',
        ].join('\n'),
      },
    },
  },
});

export const Web = meta.story();

export const Mail = meta.story({
  args: { address: { kind: 'mail', href: 'mailto:oncall@corp.example' } },
});

export const LongAddress = meta.story({
  args: {
    address: { kind: 'new-tab', href: `${HREF}&trace=${'a1b2c3'.repeat(60)}` },
  },
});

export const Narrow = meta.story({
  args: LongAddress.input.args,
  globals: { viewport: { value: 'mobile2' } },
});
