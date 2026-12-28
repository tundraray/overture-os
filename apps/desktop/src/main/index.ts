import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow } from 'electron';
import { consoleSink, createLogger } from '@overture-os/common';
import { registerBridge } from './bridge';
import { createDesktop } from './desktop';

const logger = createLogger({ sinks: [consoleSink()], minLevel: 'debug' });

async function openWindow() {
  await app.whenReady();
  const renderer = join(__dirname, '../renderer/index.html');
  const entry = pathToFileURL(renderer).href;
  const visualizationFrame = new URL('visualization-frame.html', entry).href;
  const assets = new URL('assets/', entry).href;
  const window = new BrowserWindow({
    width: 1200,
    height: 800,
    icon: join(__dirname, '../renderer/assets/icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      partition: 'desktop-window',
    },
  });
  const contents = window.webContents;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-frame-navigate', (event) => {
    if (
      event.isMainFrame ||
      event.url !== visualizationFrame ||
      event.initiator !== contents.mainFrame
    ) {
      event.preventDefault();
    }
  });
  contents.session.setPermissionRequestHandler(
    (_contents, _permission, reply) => reply(false),
  );
  contents.session.setPermissionCheckHandler(() => false);
  contents.session.webRequest.onBeforeRequest(
    ({ url, resourceType, webContentsId, frame }, reply) => {
      const asset =
        url.startsWith(assets) &&
        /^[\w.-]+\.[\w]+$/.test(url.slice(assets.length));
      const preview =
        webContentsId === contents.id &&
        resourceType === 'image' &&
        url.startsWith('blob:file:');
      const allowed =
        resourceType === 'subFrame'
          ? url === visualizationFrame && webContentsId === contents.id
          : resourceType === 'mainFrame'
            ? url === entry
            : frame === contents.mainFrame && (asset || preview);
      reply({ cancel: !allowed });
    },
  );
  registerBridge(contents, entry, createDesktop(contents, logger), logger);
  await window.loadFile(renderer);
  logger.info('desktop window opened', { version: app.getVersion() });
}

app.on('window-all-closed', () => app.quit());
void openWindow().catch((error: unknown) => {
  logger.error('desktop startup failed', {
    errorType: error instanceof Error ? error.name : typeof error,
  });
  app.quit();
});
