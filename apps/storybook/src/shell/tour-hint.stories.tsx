import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { screen, userEvent } from 'storybook/test';

import { Tour } from '@ui/features/shell/tour';
import { WebShell } from '../environments';
import { signedIn, uses } from '../handlers';
import { text } from '../testing/play';

import { list } from './data';

const newcomer = uses(
  list(),
  signedIn({ tourDone: false, createdAt: '2026-12-10T00:00:00.000Z' }),
  http.put(
    '/api/auth/me/tour-done',
    () => new HttpResponse(null, { status: 204 }),
  ),
);

const next = (times: number) => async () => {
  for (let step = 0; step < times; step += 1) {
    await userEvent.click(
      await screen.findByRole(
        'button',
        { name: text('shell.tour.next') },
        { timeout: 5000 },
      ),
    );
  }
};

const meta = preview.meta({
  title: 'Blocks/App shell/Tour hint',
  component: Tour,
  render: () => <WebShell path="/" />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `A card of the first-run tour at a real element of the page, with the rest darkened. It is not a tooltip and nothing but the tour uses it. The steps: new chat, "+" of the message field, the panel button, notifications.

- The title is the element's label on screen; the text is at most 140 characters and does not say "click here". The buttons are "Skip", "Next" and "Done" or the step's own action.
- A modal \`dialog\` named by the title and described by the step's number and text. Focus is trapped and starts on the main button at every step, so the new step is read. Esc is "Skip".
- The highlighted element cannot be pressed and is out of the Tab order; a click on the darkened page does nothing.
- While an action is asked for, the buttons are disabled; a refusal is an \`alert\`. A step whose element is missing is passed over.
- Below 768 px the card is at full width at the bottom, or under the header when the element is in the lower half.`,
      },
    },
  },
  ...newcomer,
});

export const FirstStep = meta.story();

export const SecondStep = meta.story({ tags: ['!autodocs'], play: next(1) });

export const ThirdStep = meta.story({ tags: ['!autodocs'], play: next(2) });

export const LastStep = meta.story({ tags: ['!autodocs'], play: next(3) });

export const NarrowScreen = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
