import { afterEach, describe, expect, it, vi } from 'vitest';

import { render, screen } from '@/test/render';

import ShellError from './error';

describe('ShellError', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows a fixed message and logs only the digest, never the error text', () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    const error = Object.assign(new Error('secret render failure'), {
      digest: 'digest-123',
    });

    render(<ShellError error={error} retry={() => {}} />);

    expect(
      screen.getByRole('heading', { name: 'Something went wrong' }),
    ).toBeInTheDocument();

    expect(
      screen.getByRole('button', { name: 'Reload page' }),
    ).toBeInTheDocument();

    expect(screen.queryByText(/secret render failure/)).not.toBeInTheDocument();
    expect(consoleError).toHaveBeenCalledOnce();

    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining(
        '"level":"error","message":"chat shell: render failed","fields":{"digest":"digest-123"}}',
      ),
    );
  });
});
