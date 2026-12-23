import path from 'node:path';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, ipcMain, Menu, net, protocol, session, shell, webContents } from 'electron';
import { configureNimiElectronAppHostProfile } from '@nimiplatform/kit/shell/electron/host-profile';
import {
  shouldProxyToSyncthingGui,
  SyncthingBackend,
} from './backend.js';
import { SyncthingSessionController } from './session-lifecycle.js';
import {
  dispatchSyncIntegrationOperation,
  SyncthingSyncCompanion,
} from './sync-companion.js';

declare const __NIMI_ELECTRON_PRODUCTION__: boolean;

// Bind user data, session data and temp to the Nimi-assigned Host profile before
// any session, window, or embedded Syncthing daemon initializes.
try {
  configureNimiElectronAppHostProfile(app);
} catch (error) {
  process.stderr.write(`[nimi-app-host-profile] ${error instanceof Error ? error.message : String(error)}\n`);
  app.exit(78);
  throw error;
}

const {
  createNimiElectronAppChromeHost,
  isAllowedElectronRendererUrl,
  NIMI_ELECTRON_APP_ASSET_PROTOCOL_REGISTRATION,
  registerNimiElectronAppBridge,
} = await import('@nimiplatform/kit/shell/electron/main');

const APP_ID = 'io.github.nimiplatform.syncthing';
const NATIVE_BUNDLE_IDENTIFIER = 'ai.nimi.apps.io.github.nimiplatform.syncthing';
const IS_PRODUCTION_BUNDLE = typeof __NIMI_ELECTRON_PRODUCTION__ !== 'undefined'
  && __NIMI_ELECTRON_PRODUCTION__;
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(currentDir, '..');
// Home launches the development main script directly, so Electron's version can be the host's.
const { version: appVersion } = JSON.parse(readFileSync(path.join(appRoot, 'package.json'), 'utf8'));
const appIconPath = path.join(
  currentDir,
  process.platform === 'win32'
    ? 'app-icon.ico'
    : process.platform === 'darwin'
      ? 'app-icon-macos.png'
      : 'app-icon.png',
);
if (IS_PRODUCTION_BUNDLE && !existsSync(appIconPath)) {
  throw new Error('Packaged App icon is missing.');
}
const windowIcon = existsSync(appIconPath) ? appIconPath : undefined;
const preloadPath = path.join(currentDir, 'preload.cjs');
const productionRendererUrl = 'https://syncthing.invalid/';
const developmentRendererUrl = readDevelopmentRendererUrl();
const rendererUrl = developmentRendererUrl || productionRendererUrl;
const allowedRendererUrls = [rendererUrl];

const sessionController = new SyncthingSessionController<SyncthingBackend, SyncthingSyncCompanion>({
  createBackend: () => new SyncthingBackend(appRoot, app.getPath('userData'), IS_PRODUCTION_BUNDLE),
  createCompanion: (activeBackend) => new SyncthingSyncCompanion(activeBackend),
  getAllWindows: () => BrowserWindow.getAllWindows(),
  createMainWindow: () => createMainWindow(),
  logError: (message) => {
    process.stderr.write(`${message}\n`);
  },
});

app.setName('Syncthing');
if (process.platform === 'win32') {
  app.setAppUserModelId(IS_PRODUCTION_BUNDLE ? NATIVE_BUNDLE_IDENTIFIER : `ai.nimi.dev.apps.${APP_ID}`);
}

const chromeHost = createNimiElectronAppChromeHost({
  metadata: { name: 'Syncthing', version: appVersion },
  allowedRendererUrls,
  app,
  titleBarStyle: 'native',
  menu: {
    buildFromTemplate: (template) => Menu.buildFromTemplate(template as Electron.MenuItemConstructorOptions[]),
    setApplicationMenu: (menu) => Menu.setApplicationMenu(menu as Electron.Menu | null),
  },
});

protocol.registerSchemesAsPrivileged([
  NIMI_ELECTRON_APP_ASSET_PROTOCOL_REGISTRATION,
]);

function assertAllowedIpcSender(event: Electron.IpcMainInvokeEvent): void {
  const senderUrl = event.senderFrame?.url || event.sender.getURL();
  if (!isAllowedElectronRendererUrl(senderUrl, allowedRendererUrls)) {
    throw new Error('Unauthorized renderer origin.');
  }
}

function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function safeParseUrl(rawUrl: string): URL | null {
  try {
    return new URL(rawUrl);
  } catch {
    return null;
  }
}

void app.whenReady().then(async () => {
  if (process.platform === 'darwin' && !IS_PRODUCTION_BUNDLE && windowIcon) {
    app.dock?.setIcon(windowIcon);
  }

  registerNimiElectronAppBridge({
    chromeHost,
    appId: APP_ID,
    allowedRendererUrls,
    assetMediaPlatform: { protocol, webRequest: session.defaultSession.webRequest, webContents },
    ipcMain,
    onSessionInvalidated: (cause) => {
      sessionController.handleSessionInvalidated(cause);
    },
  });

  ipcMain.handle('syncthing:get-daemon-info', async (event) => {
    assertAllowedIpcSender(event);
    const activeBackend = await sessionController.ensureBackend();
    return activeBackend.waitForReady();
  });

  ipcMain.handle('syncthing:get-diagnostics', async (event) => {
    assertAllowedIpcSender(event);
    const activeBackend = sessionController.getBackend();
    if (!activeBackend) {
      throw new Error('Syncthing daemon is not running.');
    }
    return activeBackend.getDiagnosticsSnapshot();
  });

  ipcMain.handle(
    'syncthing:apply-ignores',
    async (event, payload: { folderId?: unknown; ignoreLines?: unknown }) => {
      assertAllowedIpcSender(event);
      const activeBackend = sessionController.getBackend();
      if (!activeBackend) {
        throw new Error('Syncthing daemon is not running.');
      }
      const folderId = typeof payload?.folderId === 'string' ? payload.folderId.trim() : '';
      if (!folderId) {
        throw new Error('Folder ID is required.');
      }
      const folders = await activeBackend.getConfigFolders();
      if (!folders.some((item) => item.id === folderId)) {
        throw new Error('Selected Syncthing folder does not exist.');
      }
      const ignoreLines = Array.isArray(payload?.ignoreLines)
        ? payload.ignoreLines.filter((line): line is string => typeof line === 'string')
        : [];
      const saved = await activeBackend.setDbIgnores(folderId, ignoreLines);
      await activeBackend.triggerDbScan(folderId).catch(() => undefined);
      return {
        ok: true,
        folderId,
        ignore: saved.ignore ?? [],
      };
    },
  );

  ipcMain.handle('syncthing:trigger-rescan', async (event, payload: { folderId?: unknown }) => {
    assertAllowedIpcSender(event);
    const activeCompanion = sessionController.getSyncCompanion();
    if (!activeCompanion) {
      throw new Error('Syncthing daemon is not running.');
    }
    const folderId = typeof payload?.folderId === 'string' && payload.folderId.trim()
      ? payload.folderId.trim()
      : undefined;
    return activeCompanion.triggerRescan(folderId);
  });

  ipcMain.handle('syncthing:open-home-dir', async (event) => {
    assertAllowedIpcSender(event);
    const activeBackend = sessionController.getBackend();
    if (!activeBackend) {
      return false;
    }
    const errText = await shell.openPath(activeBackend.getHomeDir());
    return errText === '';
  });

  ipcMain.handle(
    'syncthing:sync-op',
    async (event, payload: { operation?: unknown; inputJson?: unknown }) => {
      assertAllowedIpcSender(event);
      const activeCompanion = sessionController.getSyncCompanion();
      if (!activeCompanion) {
        throw new Error('SYNCTHING_UNAVAILABLE');
      }
      const operation = typeof payload?.operation === 'string' ? payload.operation : '';
      const inputJson = typeof payload?.inputJson === 'string' ? payload.inputJson : '{}';
      return dispatchSyncIntegrationOperation(activeCompanion, operation, inputJson);
    },
  );

  const renderer = new URL(rendererUrl);
  protocol.handle(renderer.protocol.slice(0, -1), async (request) => {
    const url = new URL(request.url);
    if (url.host !== renderer.host) {
      return new Response(null, { status: 403 });
    }

    if (shouldProxyToSyncthingGui(url.pathname)) {
      const origin = request.headers.get('origin');
      if ((origin && origin !== renderer.origin) || request.headers.get('sec-fetch-site') === 'cross-site') {
        return new Response(null, { status: 403 });
      }
      const activeBackend = sessionController.getBackend();
      if (!activeBackend) {
        return Response.json(
          { error: 'Embedded Syncthing daemon is not running.' },
          { status: 503 },
        );
      }
      try {
        return await activeBackend.proxyGuiRequest(url.pathname, url.search, request);
      } catch (error) {
        process.stderr.write(`[syncthing-proxy] ${error instanceof Error ? error.message : String(error)}\n`);
        return Response.json(
          { error: 'Embedded Syncthing daemon is temporarily unavailable.' },
          { status: 503 },
        );
      }
    }

    if (developmentRendererUrl) {
      return net.fetch(request, { bypassCustomProtocolHandlers: true });
    }

    const baseDir = path.join(appRoot, 'dist', 'renderer');
    const requestedPath = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
    const resolvedFile = path.resolve(baseDir, `.${requestedPath}`);
    if (
      resolvedFile.startsWith(baseDir + path.sep)
      && existsSync(resolvedFile)
      && statSync(resolvedFile).isFile()
    ) {
      return net.fetch(pathToFileURL(resolvedFile).href);
    }

    return new Response(null, { status: 404 });
  });

  try {
    const initialBackend = await sessionController.ensureBackend();
    await initialBackend.waitForReady();
  } catch (error) {
    process.stderr.write(`[syncthing-backend] ${error instanceof Error ? error.message : String(error)}\n`);
  }

  if (!sessionController.isQuitting()) {
    await createMainWindow();
  }
  app.on('activate', () => {
    if (!sessionController.isQuitting() && BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (
    process.platform !== 'darwin'
    && !sessionController.isResettingRenderer()
    && BrowserWindow.getAllWindows().length === 0
  ) {
    app.quit();
  }
});

app.on('before-quit', (event) => {
  const stopTask = sessionController.beginQuit();
  if (stopTask) {
    event.preventDefault();
    void stopTask.finally(() => {
      app.quit();
    });
  }
});

async function createMainWindow(): Promise<void> {
  const renderer = new URL(rendererUrl);
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 640,
    minHeight: 560,
    title: 'Syncthing',
    icon: windowIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  chromeHost.bindWindow(win);

  win.webContents.setWindowOpenHandler(({ url }) => {
    const parsed = safeParseUrl(url);
    if (parsed && parsed.origin !== renderer.origin && isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    const parsed = safeParseUrl(url);
    if (
      !parsed
      || !isAllowedElectronRendererUrl(url, allowedRendererUrls)
      || shouldProxyToSyncthingGui(parsed.pathname)
    ) {
      event.preventDefault();
      if (parsed && parsed.origin !== renderer.origin && isSafeExternalUrl(url)) {
        void shell.openExternal(url);
      }
    }
  });

  win.webContents.on('will-frame-navigate', (event) => {
    if (event.isMainFrame || event.url === 'about:blank') {
      return;
    }
    const parsed = safeParseUrl(event.url);
    if (!parsed) {
      event.preventDefault();
      return;
    }
    const isEmbeddedSyncthing = parsed.origin === renderer.origin
      && shouldProxyToSyncthingGui(parsed.pathname);
    if (!isEmbeddedSyncthing) {
      event.preventDefault();
      if (parsed.origin !== renderer.origin && isSafeExternalUrl(event.url)) {
        void shell.openExternal(event.url);
      }
    }
  });

  try {
    await win.loadURL(rendererUrl);
  } catch (error) {
    if (!win.isDestroyed()) {
      throw error;
    }
  }
}

function readDevelopmentRendererUrl(): string {
  const flag = '--nimi-dev-renderer-url';
  const prefix = '--nimi-dev-renderer-url=';
  const hasDevelopmentRendererArgument = process.argv.some((value) => value === flag || value.startsWith(prefix));
  if (IS_PRODUCTION_BUNDLE && hasDevelopmentRendererArgument) {
    throw new Error('The production Electron bundle rejects --nimi-dev-renderer-url.');
  }
  if (process.argv.includes(flag)) {
    throw new Error('Nimi development renderer URL is missing.');
  }
  const values = process.argv.filter((value) => value.startsWith(prefix));
  if (values.length === 0) {
    return '';
  }
  if (values.length !== 1) {
    throw new Error('Nimi development renderer URL must be singular.');
  }
  const selected = values[0];
  if (!selected) {
    throw new Error('Nimi development renderer URL is missing.');
  }
  const raw = selected.slice(prefix.length);
  const parsed = new URL(raw);
  if (
    parsed.protocol !== 'http:'
    || !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsed.hostname.toLowerCase())
    || !parsed.port
    || parsed.username
    || parsed.password
    || (parsed.pathname !== '/' && parsed.pathname !== '')
    || parsed.search
    || parsed.hash
  ) {
    throw new Error('Nimi development renderer URL must be exact loopback.');
  }
  return parsed.origin;
}
