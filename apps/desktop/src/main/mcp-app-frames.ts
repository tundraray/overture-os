import {
  session,
  type OnBeforeRequestListenerDetails,
  type WebFrameMain,
} from 'electron';

const FRAME_DOMAIN = 'scf.auiusercontent.com';
/** Where the page may take the frame of an MCP App from, as the content policy writes it. */
export const MCP_APP_FRAMES = `https://*.${FRAME_DOMAIN}`;

/** Whether an address or an origin is of the site that serves the frames of MCP Apps. */
export function isMcpAppFrame(address: string) {
  const url = URL.parse(address);
  return url?.protocol === 'https:' && url.host.endsWith(`.${FRAME_DOMAIN}`);
}

/** Whether the frame is the one of an MCP App or lies inside it. */
export function isInMcpApp(
  mainFrame: WebFrameMain,
  frame: WebFrameMain | null | undefined,
) {
  let outer = frame;
  while (outer?.parent && outer.parent !== mainFrame) outer = outer.parent;
  return !!outer?.parent && isMcpAppFrame(outer.origin);
}

/** What an MCP App may load: a file it made itself and any secure address but the company server's. */
export function isMcpAppMaterial(url: string, initiatorOrigin?: string) {
  const { protocol, host } = new URL(url);
  if (protocol === 'blob:') return url.startsWith(`blob:${initiatorOrigin}/`);

  return (
    ['https:', 'wss:'].includes(protocol) &&
    host !== new URL(__SERVER_ORIGIN__).host
  );
}

export type FrameRequest = Pick<
  OnBeforeRequestListenerDetails,
  'resourceType' | 'initiatorOrigin'
>;

/**
 * Loads what an MCP App asks for, in a session of its own: neither the window's nor the server's cookies are there. The
 * page's own check of the other site's consent does not see these requests, so this session makes it.
 */
export function openMcpAppNetwork() {
  const network = session.fromPartition('mcp-apps');

  network.webRequest.onBeforeRequest(({ url }, reply) =>
    reply({ cancel: !isMcpAppMaterial(url) }),
  );

  return (
    request: Request,
    { resourceType, initiatorOrigin }: FrameRequest,
    signal: AbortSignal,
  ) => {
    const headers = new Headers(request.headers);
    // A script or a font reads the answer; anything else is only shown.
    if (initiatorOrigin && ['xhr', 'font'].includes(resourceType)) {
      headers.set('origin', initiatorOrigin);
      // The session sets its own; one set here would need the other site's consent.
      headers.delete('user-agent');
    }

    return network.fetch(request, { headers, signal, credentials: 'omit' });
  };
}
