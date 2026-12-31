import { describe, expect, it } from 'vitest';

import { grantedToolItems, widgetHidden } from './overview-widget';

const TOOL = { server: 'tracker', tool: 'create_ticket', title: null };
const UNREAD = null;
const NONE = { grantedTools: [] };
const SOME = { grantedTools: [TOOL] };

// A failed read never looks like «nothing is allowed» or like an endless skeleton.
describe('the widget of the tools allowed to a conversation', () => {
  it.each([
    ['not read yet', UNREAD, false, false, 'loading'],
    ['not read, the read failed', UNREAD, true, false, 'error'],
    ['not read, reading again', UNREAD, true, true, 'loading'],
    ['tools read, the re-read failed', SOME, true, false, 'rows'],
    ['no tools read, the re-read failed', NONE, true, false, 'error'],
    ['no tools read, reading again', NONE, true, true, 'loading'],
    ['no tools', NONE, false, false, 'hidden'],
  ])('%s', (_case, view, failed, retrying, expected) => {
    const widget = grantedToolItems({
      view,
      failed,
      retrying,
      retry: () => {},
    });

    const shown =
      widget.status === 'ready'
        ? widgetHidden(widget)
          ? 'hidden'
          : 'rows'
        : widget.status;

    expect(shown).toBe(expected);
  });
});
