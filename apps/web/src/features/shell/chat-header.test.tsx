import { render, screen } from '@/test/render';
import { describe, expect, it, vi } from 'vitest';
import { SidebarProvider } from '@/components/ui/sidebar';
import { SIDEBAR_DEFAULT_WIDTH } from '@/lib/shell/sidebar-settings';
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
});
