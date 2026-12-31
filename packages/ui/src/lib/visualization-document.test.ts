import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

import {
  buildFrameDocument,
  readFrameMessage,
  type FrameMessage,
} from './visualization-document';

const TOKENS = { variables: { '--foreground': 'red' }, colorScheme: 'light' };

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );

  return `'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`;
}

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

// 5; invariants 2 and 3.
describe('buildFrameDocument', () => {
  // Red if a script of the frame reaches the network through a peer connection, which no content policy stops.
  it('no script of the frame finds the peer connection constructor', async () => {
    const doc = parse(
      await buildFrameDocument(
        '<script>seen(window.RTCPeerConnection)</script>',
        TOKENS,
      ),
    );

    const [frameScript, modelScript] = [...doc.querySelectorAll('script')].map(
      (script) => script.textContent ?? '',
    );

    const seen = vi.fn();
    const window = { RTCPeerConnection: class {} };
    runInNewContext(modelScript ?? '', { window, seen });
    expect(seen).toHaveBeenCalledExactlyOnceWith(undefined);

    // The frame's own script goes on to the page, which this context has not.
    const frameWindow = { RTCPeerConnection: class {} };

    expect(() =>
      runInNewContext(frameScript ?? '', { window: frameWindow }),
    ).toThrow('document is not defined');

    expect(frameWindow.RTCPeerConnection).toBeUndefined();
  });

  it.each<[string, string]>([
    ['a fragment', '<p>chart</p><script>draw()</script>'],
    [
      'a whole document with its own head and policy',
      '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src *"><script>draw()</script></head><body><p>chart</p></body></html>',
    ],
    [
      'a script inside svg and a JSON data block',
      '<svg><script>draw()</script></svg><script type="application/json">{"a":1}</script><script type="module">draw()</script>',
    ],
  ])('%s', async (_case, markup) => {
    const doc = parse(await buildFrameDocument(markup, TOKENS));
    const head = [...doc.head.children];

    expect(head[0]?.getAttribute('http-equiv')).toBe('Content-Security-Policy');

    expect(head[0]?.getAttribute('content')).toBe(
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:",
    );

    const second = head[1]?.getAttribute('content') ?? '';
    expect(head[1]?.getAttribute('http-equiv')).toBe('Content-Security-Policy');
    expect(second).toMatch(/^script-src( 'sha256-[A-Za-z0-9+/=]+')+$/);

    const executable = [...doc.querySelectorAll('script')].filter(
      (script) => script.getAttribute('type') !== 'application/json',
    );

    expect(executable.length).toBeGreaterThan(1);

    for (const script of executable) {
      const text = script.textContent ?? '';
      expect(text).toMatch(/^\nfor \(const k of \['RTCPeerConnection'/);
      expect(second).toContain(await sha256(text));
    }

    // A policy the model wrote lands in the body, where the browser does not read it.
    expect(
      doc.head.querySelectorAll('meta[http-equiv="Content-Security-Policy"]'),
    ).toHaveLength(2);
  });

  it('leaves a data block as the model wrote it', async () => {
    const doc = parse(
      await buildFrameDocument(
        '<script type="application/json">{"a":1}</script>',
        TOKENS,
      ),
    );

    expect(
      doc.querySelector('script[type="application/json"]')?.textContent,
    ).toBe('{"a":1}');
  });
});

// the model's code runs in the frame's window and can send anything; the host reads a message as data only.
// Catches: an error text of any length kept in React state and drawn (a million characters stretch the feed); a height
// that is not a finite number reaching the frame's style; a message of another shape taken for one of the three.
describe('readFrameMessage', () => {
  it.each<[string, unknown, FrameMessage | null]>([
    [
      'an over-long error is cut to 300 characters',
      { type: 'error', message: 'x'.repeat(1_000_000) },
      { type: 'error', message: 'x'.repeat(300) },
    ],
    ['an error that is not text', { type: 'error', message: { a: 1 } }, null],
    [
      'a height',
      { type: 'height', height: 1e9 },
      { type: 'height', height: 1e9 },
    ],
    ['an infinite height', { type: 'height', height: Infinity }, null],
    ['a height as text', { type: 'height', height: '120' }, null],
    ['a link without an address', { type: 'link', url: 'https://a.b' }, null],
    ['another type', { type: 'navigate', href: 'https://a.b' }, null],
    ['not an object', 'height', null],
  ])('%s', (_case, data, message) => {
    expect(readFrameMessage(data)).toEqual(message);
  });
});
