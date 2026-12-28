import { beforeEach, describe, expect, it } from 'vitest';
import { rememberDesktopConnect, takeDesktopConnect } from './desktop-connect';

const request = {
  threadId: 'thread',
  decisionId: 'connect',
  server: 'backoffice',
  port: 4098,
  state: 'A'.repeat(43),
};
beforeEach(() => sessionStorage.clear());
describe('the desktop connection return', () => {
  it('only consumes the matching server and conversation in this browser tab', () => {
    rememberDesktopConnect(request);
    expect(
      takeDesktopConnect('/chat/other', {
        kind: 'failed',
        server: 'backoffice',
      }),
    ).toBeNull();
    expect(
      takeDesktopConnect('/chat/thread', {
        kind: 'connected',
        server: 'other',
      }),
    ).toBeNull();
    expect(
      takeDesktopConnect('/chat/thread', {
        kind: 'failed',
        server: 'backoffice',
      }),
    ).toBe(
      `http://127.0.0.1:4098/mcp-connected?state=${request.state}&outcome=failed`,
    );
    expect(
      takeDesktopConnect('/chat/thread', {
        kind: 'failed',
        server: 'backoffice',
      }),
    ).toBeNull();
  });
  it('leaves ordinary Web returns alone', () => {
    expect(
      takeDesktopConnect('/chat/thread', {
        kind: 'connected',
        server: 'backoffice',
      }),
    ).toBeNull();
  });
});
