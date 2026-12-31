import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  app,
  net,
  type OnBeforeRequestListenerDetails,
  type WebContents,
} from 'electron';

import type { Logger } from '@overture-os/common';

import type { DesktopActions } from '../shared/desktop';

import { DesktopError } from './desktop';
import {
  isInMcpApp,
  isMcpAppFrame,
  isMcpAppMaterial,
  MCP_APP_FRAMES,
  openMcpAppNetwork,
  type FrameRequest,
} from './mcp-app-frames';

/** The window's only page. It lives at the company server's address, and this process answers it. */
export const windowPage = `${__SERVER_ORIGIN__}/`;
const API = `${windowPage}api/`;
const FRAME_PATH = '/visualization-frame.html';
const VISUALIZATION_FRAME = __SERVER_ORIGIN__ + FRAME_PATH;

/** What Chromium's own PDF viewer is made of; all of it lies inside the app. */
const PDF_VIEWER = [
  'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/',
  'chrome://resources/',
];

/** Scripts come from the build alone: a file the API returns is never code of the window. */
const PAGE_POLICY = [
  "default-src 'self'",
  `script-src ${windowPage}assets/`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  `frame-src 'self' ${MCP_APP_FRAMES}`,
  "object-src 'none'",
  "base-uri 'none'",
].join('; ');

/** The routes that only the main process calls, in any spelling a server on the way may accept. */
function belongsToMainProcess(url: string) {
  const path = new URL(url).pathname.replaceAll(
    /%([2-7][\da-f])/gi,
    (_, code) => String.fromCharCode(Number.parseInt(code, 16)),
  );

  return /^\/+api\/+(auth\/+)?desktop(\/|$)/i.test(path);
}

/** A file the window made in its own memory. */
const isWindowFile = (url: string) => url.startsWith(`blob:${windowPage}`);

/** The pages that the window itself shows in a frame. */
const isFramePage = (url: string) =>
  url === VISUALIZATION_FRAME || isMcpAppFrame(url);

function isAllowed(
  window: WebContents,
  viewers: ReadonlySet<number>,
  {
    url,
    resourceType,
    webContentsId,
    frame,
    initiatorOrigin,
  }: OnBeforeRequestListenerDetails,
) {
  if (webContentsId !== undefined && viewers.has(webContentsId)) {
    return resourceType === 'mainFrame'
      ? isWindowFile(url)
      : PDF_VIEWER.some((own) => url.startsWith(own));
  }
  if (webContentsId !== window.id) return false;
  if (resourceType === 'mainFrame') return url === windowPage;
  if (resourceType === 'subFrame' && frame?.parent === window.mainFrame) {
    return isFramePage(url);
  }
  if (
    isInMcpApp(window.mainFrame, frame) ||
    (initiatorOrigin !== undefined && isMcpAppFrame(initiatorOrigin))
  ) {
    return isMcpAppMaterial(url, initiatorOrigin);
  }
  // Electron names the main frame as the sender for a nested frame that has loaded no page yet; its origin tells it apart.
  if (frame !== window.mainFrame || initiatorOrigin !== __SERVER_ORIGIN__) {
    return false;
  }
  if (isWindowFile(url)) return resourceType === 'image';

  return url.startsWith(windowPage) && !belongsToMainProcess(url);
}

/** Decides everything the window may load, open and ask the system for. */
export async function openWindowAccess({
  window,
  build,
  forward,
  openInBrowser,
  logger,
}: {
  window: WebContents;
  /** The folder of the built page. */
  build: string;
  forward: (request: Request, cancelled: AbortSignal) => Promise<Response>;
  openInBrowser: DesktopActions['openInBrowser'];
  logger: Logger;
}) {
  const { session } = window;

  const files = new Map([
    ['/', 'index.html'],
    [FRAME_PATH, 'visualization-frame.html'],
  ]);

  for (const name of await readdir(join(build, 'assets'))) {
    files.set(`/assets/${name}`, join('assets', name));
  }

  /** The windows that show a file of the page, by the id of their contents. */
  const viewers = new Set<number>();

  /** The requests in flight by their id, oldest first; `answering` is false until the handler below takes one. */
  const requests = new Map<
    number,
    FrameRequest & {
      method: string;
      url: string;
      cancelled: AbortController;
      answering: boolean;
    }
  >();

  /** The handler's `Request` has no id and never tells that the page gave it up, so it is found by its address. */
  function take({ method, url }: Request) {
    for (const waiting of requests.values()) {
      if (
        waiting.answering ||
        waiting.method !== method ||
        waiting.url !== url
      ) {
        continue;
      }

      waiting.answering = true;
      return waiting;
    }

    throw new Error(
      'A request reached the handler without passing the filter.',
    );
  }

  const finish = ({ id }: { id: number }) => requests.delete(id);
  session.webRequest.onCompleted(finish);

  session.webRequest.onErrorOccurred((details) => {
    requests.get(details.id)?.cancelled.abort();
    finish(details);
  });

  session.webRequest.onBeforeRequest((details, reply) => {
    const allowed = isAllowed(window, viewers, details);
    if (allowed) {
      requests.set(details.id, {
        method: details.method,
        url: details.url,
        resourceType: details.resourceType,
        initiatorOrigin: details.initiatorOrigin,
        cancelled: new AbortController(),
        answering: false,
      });
    } else {
      logger.info('desktop window request refused', {
        type: details.resourceType,
        origin: new URL(details.url).origin,
        fromMainFrame: details.frame === window.mainFrame,
        initiatorOrigin: details.initiatorOrigin,
      });
    }

    reply({ cancel: !allowed });
  });

  const loadForMcpApp = openMcpAppNetwork();

  session.protocol.handle(
    new URL(windowPage).protocol.slice(0, -1),
    async (request) => {
      const waiting = take(request);
      const { signal } = waiting.cancelled;
      if (request.url.startsWith(API)) return forward(request, signal);

      const { origin, pathname } = new URL(request.url);
      if (origin !== __SERVER_ORIGIN__) {
        return loadForMcpApp(request, waiting, signal).catch(
          (error: unknown) => {
            if (!signal.aborted) {
              logger.info('desktop mcp app request failed', { origin, error });
            }

            return Response.error();
          },
        );
      }

      const file = files.get(pathname);
      if (file === undefined) return new Response(null, { status: 404 });

      const content = await net.fetch(pathToFileURL(join(build, file)).href);
      if (pathname === '/') {
        content.headers.set('Content-Security-Policy', PAGE_POLICY);
      }

      return content;
    },
  );

  window.setWindowOpenHandler(({ url }) => {
    // The page opens an empty window and then sends a PDF of its own there.
    if (url === 'about:blank') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          autoHideMenuBar: true,
          webPreferences: { preload: undefined },
        },
      };
    }

    void openInBrowser(url).catch((error: unknown) => {
      if (error instanceof DesktopError) {
        logger.info('desktop link refused', { error });
      } else {
        logger.error('desktop link not opened', { error });
      }
    });

    return { action: 'deny' };
  });

  window.on('did-create-window', ({ webContents: viewer }) => {
    const { id } = viewer;
    viewers.add(id);
    viewer.once('destroyed', () => viewers.delete(id));
    viewer.setWindowOpenHandler(() => ({ action: 'deny' }));

    viewer.on('will-navigate', (event) => {
      if (!isWindowFile(event.url)) event.preventDefault();
    });
  });

  window.on('will-frame-navigate', (event) => {
    const { frame, initiator, url } = event;

    // The page may reload itself, and a frame of the window opens what the window asks; the filter above bounds a page
    // inside an MCP App.
    const mayNavigate = (): boolean => {
      if (frame === window.mainFrame) {
        return initiator === window.mainFrame && url === windowPage;
      }

      return frame?.parent === window.mainFrame
        ? initiator === window.mainFrame && isFramePage(url)
        : isInMcpApp(window.mainFrame, frame);
    };

    if (!mayNavigate()) event.preventDefault();
  });

  // Unanswered, Electron gives any site the first certificate of the Windows store.
  app.on(
    'select-client-certificate',
    (event, _contents, site, _certificates, choose) => {
      const { hostname, port } = new URL(windowPage);
      if (site === `${hostname}:${port || 443}`) return;

      event.preventDefault();
      choose();
    },
  );

  const mayUse = (permission: string, isMainFrame: boolean) =>
    isMainFrame && permission === 'clipboard-sanitized-write';

  session.setPermissionRequestHandler((_contents, permission, reply, details) =>
    reply(mayUse(permission, details.isMainFrame)),
  );

  session.setPermissionCheckHandler((_contents, permission, _origin, details) =>
    mayUse(permission, details.isMainFrame),
  );
}
