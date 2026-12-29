import { join } from 'node:path';
import { app, BrowserWindow } from 'electron';
import { consoleSink, createLogger } from '@overture-os/common';
import { build } from '../../package.json';
import { registerBridge } from './bridge';
import { createDesktop } from './desktop';
import { openWindowAccess, windowPage } from './window-access';

const logger = createLogger({ sinks: [consoleSink()], minLevel: 'debug' });

// Windows shows a notification only for an app whose id is the one of its installed shortcut.
app.setAppUserModelId(build.appId);

async function openWindow() {
  await app.whenReady();
  const page = join(__dirname, '../renderer');
  const window = new BrowserWindow({
    width: 1200,
    height: 800,
    show: false,
    icon: join(page, 'assets/icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      partition: 'persist:desktop-window',
    },
  });
  // The window appears with the page's first frame, already in the saved mode.
  window.once('ready-to-show', () => window.show());
  const contents = window.webContents;
  const { actions, forward } = createDesktop(contents, logger);
  await openWindowAccess({
    window: contents,
    build: page,
    forward,
    openInBrowser: actions.openInBrowser,
    logger,
  });
  registerBridge(contents, windowPage, actions, logger);
  await window.loadURL(windowPage);
  logger.info('desktop window opened', { version: app.getVersion() });
}

app.on('window-all-closed', () => app.quit());
void openWindow().catch((error: unknown) => {
  logger.error('desktop startup failed', { error });
  app.quit();
});
