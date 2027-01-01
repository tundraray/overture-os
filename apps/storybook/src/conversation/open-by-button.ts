import type { StoryContext } from '@storybook/nextjs-vite';

/** A `play` that presses the only button of the story. */
export async function openByButton({ canvas, userEvent }: StoryContext) {
  await userEvent.click(canvas.getByRole('button'));
}
