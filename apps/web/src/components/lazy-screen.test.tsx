import dynamic from 'next/dynamic';
import { expect, it } from 'vitest';
import { render, screen } from '@/test/render';
import { orOnFailure, ScreenLoadError } from './lazy-screen';

// Fails when a screen's code that did not arrive throws in render, which takes the whole shell away.
it('a screen whose code did not load shows the error with a retry', async () => {
  const Screen = dynamic(
    () =>
      orOnFailure(Promise.reject(new Error('chunk failed')), ScreenLoadError),
    { loading: () => null },
  );

  render(<Screen />);

  expect(await screen.findByText("Couldn't load.")).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
});
