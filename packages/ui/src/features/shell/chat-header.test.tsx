import { http, HttpResponse } from 'msw';
import { expect, it, vi } from 'vitest';

import { SidebarProvider } from '../../elements/sidebar';
import { TooltipProvider } from '../../elements/tooltip';
import { PageHeaderSlotProvider } from '../../shared/page-header';
import {
  createTestLiveSource,
  createTestShellServices,
  render,
  screen,
  server,
  waitFor,
} from '../../test-support';
import { TestAppPlatform } from '../../testing/app-platform';

import { ChatHeader } from './chat-header';
import { ChatRuntimeProvider } from './chat-runtime-provider';

const THREAD = '3f0f7b1c-7d0b-4a55-9a55-0d6f1a2b3c41';

// Catches: «New chat» or another title over a conversation that is still opening or is gone.
it('the title is a skeleton while the conversation opens and is empty once it is not found', async () => {
  const opened = Promise.withResolvers<void>();

  server.use(
    http.get('/api/threads', () =>
      HttpResponse.json({ threads: [], nextCursor: null }),
    ),
    http.get('/api/threads/:id', async () => {
      await opened.promise;
      return HttpResponse.json(
        {
          statusCode: 404,
          message: 'Thread not found',
          errorCode: 'THREAD_NOT_FOUND',
        },
        { status: 404 },
      );
    }),
  );

  createTestLiveSource();
  const services = createTestShellServices();

  const address = `/chat/${THREAD}`;

  render(
    <TestAppPlatform
      overrides={{ usePath: () => address, address: () => address }}
    >
      <SidebarProvider>
        <TooltipProvider>
          <ChatRuntimeProvider services={services}>
            <PageHeaderSlotProvider>
              <ChatHeader
                placeView="opening"
                workspaceOpen={false}
                onToggleWorkspace={vi.fn()}
              />
            </PageHeaderSlotProvider>
          </ChatRuntimeProvider>
        </TooltipProvider>
      </SidebarProvider>
    </TestAppPlatform>,
  );

  const heading = screen.getByRole('heading', { level: 1 });
  expect(heading).toHaveAttribute('aria-busy', 'true');
  expect(heading).toHaveTextContent('');
  expect(heading.querySelector('[data-slot="skeleton"]')).not.toBeNull();

  opened.resolve();
  await waitFor(() => expect(heading).not.toHaveAttribute('aria-busy'));
  expect(heading).toHaveTextContent('');
  expect(heading.querySelector('[data-slot="skeleton"]')).toBeNull();
});
