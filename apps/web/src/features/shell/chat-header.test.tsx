import { render, screen } from '@/test/render';
import { describe, expect, it, vi } from 'vitest';
import { SidebarProvider } from '@/components/ui/sidebar';
import { SIDEBAR_DEFAULT_WIDTH } from '@/features/shell/sidebar-settings';
import { ChatHeaderView, type HeaderTitle } from './chat-header';

type ViewOptions = { title: HeaderTitle; workspaceOpen?: boolean };

function renderHeaderView({ title, workspaceOpen = false }: ViewOptions) {
  return render(
    <SidebarProvider defaultOpen defaultWidth={SIDEBAR_DEFAULT_WIDTH}>
      <ChatHeaderView
        title={title}
        workspaceOpen={workspaceOpen}
        onToggleWorkspace={vi.fn()}
        onNewChat={vi.fn()}
      />
    </SidebarProvider>,
  );
}

describe('ChatHeaderView — HD-03 title by HeaderTitle (AC-07.2, AC-07.3, AC-12.1)', () => {
  it.each([
    {
      state: 'text',
      text: 'Checking the contract with Acme “Daisy” Ltd',
      pending: false,
    },
    { state: 'pending', text: 'New chat', pending: true },
  ])(
    '$state: the h1 shows «$text» and is the programmatic focus target',
    ({ text, pending }) => {
      renderHeaderView({ title: { kind: 'text', text, pending } });

      const heading = screen.getByRole('heading', { level: 1, name: text });
      expect(heading).toHaveTextContent(text);
      expect(heading).toHaveAttribute('tabindex', '-1');
      expect(heading).toHaveAttribute('data-shell-focus', 'page-title');
    },
  );

  it('hidden (`/`): the h1 is the visually hidden «New chat» and shows no title', () => {
    renderHeaderView({ title: { kind: 'hidden' } });

    const heading = screen.getByRole('heading', {
      level: 1,
      name: 'New chat',
    });
    expect(heading.querySelector('.sr-only')).toHaveTextContent('New chat');
    expect(screen.getAllByText('New chat')).toEqual([
      heading.querySelector('.sr-only'),
    ]);
  });

  it('loading: the h1 is busy with a skeleton and does not show «New chat» yet', () => {
    renderHeaderView({ title: { kind: 'loading' } });

    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveAttribute('aria-busy', 'true');
    expect(heading).toHaveTextContent('');
    expect(heading.querySelector('[data-slot="skeleton"]')).not.toBeNull();
    expect(screen.queryByText('New chat')).toBeNull();
  });

  it('empty (TH-06 / TH-07): the h1 shows no title, no skeleton and no «New chat»', () => {
    renderHeaderView({ title: { kind: 'empty' } });

    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent('');
    expect(heading).not.toHaveAttribute('aria-busy');
    expect(heading.querySelector('[data-slot="skeleton"]')).toBeNull();
    expect(
      screen.queryByRole('heading', { level: 1, name: 'New chat' }),
    ).toBeNull();
  });

  it.each([
    { workspaceOpen: false, name: 'Open panel', expanded: 'false' },
    { workspaceOpen: true, name: 'Hide panel', expanded: 'true' },
  ])(
    'HD-04 panel button (feed-widgets MC-1): workspaceOpen=$workspaceOpen → «$name», aria-expanded="$expanded"',
    ({ workspaceOpen, name, expanded }) => {
      renderHeaderView({ title: { kind: 'hidden' }, workspaceOpen });

      expect(screen.getByRole('button', { name })).toHaveAttribute(
        'aria-expanded',
        expanded,
      );
    },
  );
});
