import path from 'node:path';
import { existsSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, ipcMain, Menu, net, protocol, session, webContents } from 'electron';
import { configureNimiElectronAppHostProfile } from '@nimiplatform/kit/shell/electron/host-profile';
import { isMediKeepApiPath, isMediKeepIntegrationApiPath, MediKeepBackend } from './backend.js';
import { RecordsCompanion } from './records-companion.js';

declare const __NIMI_ELECTRON_PRODUCTION__: boolean;

// Bind user data, session data, and temp to the Nimi-assigned Host profile before
// any session, window, or companion process initializes.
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

const APP_ID = 'io.github.nimiplatform.medikeep';
const NATIVE_BUNDLE_IDENTIFIER = 'ai.nimi.apps.io.github.nimiplatform.medikeep';
const IS_PRODUCTION_BUNDLE = typeof __NIMI_ELECTRON_PRODUCTION__ !== 'undefined'
  && __NIMI_ELECTRON_PRODUCTION__;
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(currentDir, '..');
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
const productionRendererUrl = 'https://medikeep.invalid/';
const developmentRendererUrl = readDevelopmentRendererUrl();
const rendererUrl = developmentRendererUrl || productionRendererUrl;
const allowedRendererUrls = [rendererUrl];

const QUIT_CLEANUP_TIMEOUT_MS = 4_500;
const AUTH_COOKIE_NAME = 'medapp_session';
let resettingRenderer = false;
let quitting = false;
let quitCleanupStarted = false;
let quitCleanupDone = false;
let backend: MediKeepBackend | undefined;
let companion: RecordsCompanion | undefined;

app.setName('MediKeep');
if (process.platform === 'win32') {
  app.setAppUserModelId(IS_PRODUCTION_BUNDLE ? NATIVE_BUNDLE_IDENTIFIER : `ai.nimi.dev.apps.${APP_ID}`);
}

const chromeHost = createNimiElectronAppChromeHost({
  metadata: { name: 'MediKeep', version: '0.76.1' },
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

function resolveStaticFileInside(baseDir: string, urlPathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) {
    return null;
  }
  const resolved = path.resolve(baseDir, `.${decoded}`);
  const normalizedBase = path.resolve(baseDir);
  const within = process.platform === 'win32'
    ? resolved.toLowerCase().startsWith(`${normalizedBase.toLowerCase()}${path.sep}`)
    : resolved.startsWith(`${normalizedBase}${path.sep}`);
  if (!within || !existsSync(resolved)) {
    return null;
  }
  try {
    return statSync(resolved).isFile() ? resolved : null;
  } catch {
    return null;
  }
}

function assertSameOriginRequest(request: Request, rendererOrigin: string): boolean {
  const origin = request.headers.get('origin');
  if (origin && origin !== rendererOrigin) {
    return false;
  }
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return false;
  }
  return true;
}

async function getAuthenticatedMediKeepCookieHeader(originUrl: string): Promise<string | null> {
  const stored = await session.defaultSession.cookies.get({
    url: originUrl,
    name: AUTH_COOKIE_NAME,
  });
  const cookie = stored.find((entry) => entry.name === AUTH_COOKIE_NAME);
  const value = cookie?.value?.trim().replace(/^"|"$/gu, '') ?? '';
  if (!value || value === 'deleted') {
    return null;
  }
  return `${AUTH_COOKIE_NAME}=${value}`;
}

async function clearMediKeepSessionCookies(originUrl: string): Promise<void> {
  await session.defaultSession.cookies.remove(originUrl, AUTH_COOKIE_NAME).catch(() => {});
  await session.defaultSession.cookies.remove(`${originUrl}/`, AUTH_COOKIE_NAME).catch(() => {});
}

async function buildProtocolCookieHeader(url: string, requestCookie: string | null): Promise<string> {
  const stored = await session.defaultSession.cookies.get({ url });
  const pairs = new Map<string, string>();
  for (const cookie of stored) {
    pairs.set(cookie.name, cookie.value);
  }
  if (requestCookie) {
    for (const part of requestCookie.split(';')) {
      const idx = part.indexOf('=');
      if (idx > 0) {
        const name = part.slice(0, idx).trim();
        const value = part.slice(idx + 1).trim();
        if (name && !pairs.has(name)) {
          pairs.set(name, value);
        }
      }
    }
  }
  return Array.from(pairs.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
}

async function persistProtocolSetCookies(originUrl: string, headers: Headers): Promise<void> {
  const setCookies = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  for (const raw of setCookies) {
    const parts = raw.split(';').map((p) => p.trim()).filter(Boolean);
    const first = parts.shift();
    if (!first) continue;
    const eq = first.indexOf('=');
    if (eq <= 0) continue;
    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();
    if (!name) continue;
    let cookiePath = '/';
    let httpOnly = false;
    let secure = originUrl.startsWith('https://');
    let sameSite: 'unspecified' | 'no_restriction' | 'lax' | 'strict' = 'lax';
    let expirationDate: number | undefined;
    let remove = false;
    for (const attr of parts) {
      const [rawKey, ...rest] = attr.split('=');
      const key = (rawKey ?? '').trim().toLowerCase();
      const val = rest.join('=').trim();
      if (key === 'path' && val) cookiePath = val;
      else if (key === 'httponly') httpOnly = true;
      else if (key === 'secure') secure = true;
      else if (key === 'samesite') {
        const lower = val.toLowerCase();
        if (lower === 'strict') sameSite = 'strict';
        else if (lower === 'none') sameSite = 'no_restriction';
        else sameSite = 'lax';
      } else if (key === 'max-age') {
        const secs = Number.parseInt(val, 10);
        if (Number.isFinite(secs)) {
          if (secs <= 0) remove = true;
          else expirationDate = Math.floor(Date.now() / 1000) + secs;
        }
      } else if (key === 'expires') {
        const ms = Date.parse(val);
        if (Number.isFinite(ms)) {
          if (ms <= Date.now()) remove = true;
          else expirationDate = Math.floor(ms / 1000);
        }
      }
    }
    const unquotedValue = value.replace(/^"|"$/gu, '');
    if (remove || unquotedValue === '' || unquotedValue === 'deleted') {
      await session.defaultSession.cookies.remove(originUrl, name).catch(() => {});
      await session.defaultSession.cookies.remove(`${originUrl}/`, name).catch(() => {});
    } else {
      await session.defaultSession.cookies.set({
        url: originUrl,
        name,
        value: unquotedValue,
        path: cookiePath,
        httpOnly,
        secure: originUrl.startsWith('https://') ? secure : false,
        sameSite,
        ...(expirationDate !== undefined ? { expirationDate } : {}),
      }).catch(() => {});
    }
  }
}

void app.whenReady().then(async () => {
  if (process.platform === 'darwin' && !IS_PRODUCTION_BUNDLE && windowIcon) {
    app.dock?.setIcon(windowIcon);
  }

  const renderer = new URL(rendererUrl);
  const overlayBaseDir = path.join(appRoot, 'dist', 'renderer');

  backend = new MediKeepBackend({
    appRoot,
    userDataDir: app.getPath('userData'),
    packaged: IS_PRODUCTION_BUNDLE,
    injectNimiOverlay: true,
    developmentOrigin: IS_PRODUCTION_BUNDLE ? undefined : (developmentRendererUrl || undefined),
  });
  void backend.waitForReady().then(
    ({ health }) => {
      process.stdout.write(
        `[medikeep-backend] Ready: MediKeep ${health.version} (Python ${health.python_version}, SQLite ${health.sqlite_version}, Alembic ${health.alembic_revision || 'head'})\n`,
      );
    },
    (error: unknown) => {
      process.stderr.write(`[medikeep-backend] ${error instanceof Error ? error.message : String(error)}\n`);
    },
  );

  registerNimiElectronAppBridge({
    chromeHost,
    appId: APP_ID,
    allowedRendererUrls,
    assetMediaPlatform: { protocol, webRequest: session.defaultSession.webRequest, webContents },
    ipcMain,
    onSessionReady: (services) => {
      companion?.stop();
      if (!backend) {
        return;
      }
      const nextCompanion = new RecordsCompanion(
        services.integration,
        backend,
        () => getAuthenticatedMediKeepCookieHeader(renderer.origin),
      );
      companion = nextCompanion;
      void nextCompanion.serve().catch((error: unknown) => {
        process.stderr.write(
          `[medikeep-records-companion] ${error instanceof Error ? error.message : 'Unavailable'}\n`,
        );
      });
    },
    // Unconditional PHI/session teardown on any invalidation (never gate on cause?.retryable).
    onSessionInvalidated: () => {
      companion?.stop();
      companion = undefined;
      resetAccountScopedRenderer(renderer.origin);
    },
  });

  protocol.handle(renderer.protocol.slice(0, -1), async (request) => {
    const url = new URL(request.url);
    if (url.host !== renderer.host) {
      return new Response(null, { status: 403 });
    }

    // Serve our on-demand Nimi overlay assets under /_nimi/*
    if (url.pathname.startsWith('/_nimi/')) {
      if (developmentRendererUrl) {
        return net.fetch(request, { bypassCustomProtocolHandlers: true });
      }
      const overlayFile = resolveStaticFileInside(overlayBaseDir, url.pathname);
      if (overlayFile) {
        return net.fetch(pathToFileURL(overlayFile).href);
      }
      return new Response(null, { status: 404 });
    }

    // Integration endpoints are main-process-only; block all renderer access with 403.
    if (isMediKeepIntegrationApiPath(url.pathname)) {
      return Response.json(
        { detail: 'Forbidden: integration endpoints are restricted to the main process.' },
        {
          status: 403,
          headers: {
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            'content-security-policy': "sandbox; default-src 'none'",
          },
        },
      );
    }

    if (isMediKeepApiPath(url.pathname)) {
      if (!assertSameOriginRequest(request, renderer.origin)) {
        return new Response(null, { status: 403 });
      }
    }

    if (!backend) {
      return Response.json(
        { detail: 'MediKeep local FastAPI + SQLite service is not running.' },
        { status: 503 },
      );
    }

    try {
      const cookieHeader = await buildProtocolCookieHeader(request.url, request.headers.get('cookie'));
      const response = await backend.proxyRequest(
        url.pathname,
        url.search,
        request,
        renderer.origin,
        cookieHeader || undefined,
      );
      await persistProtocolSetCookies(renderer.origin, response.headers);
      if (url.pathname === '/api/v1/auth/logout' || url.pathname === '/api/v1/auth/logout/') {
        await clearMediKeepSessionCookies(renderer.origin);
      }
      return response;
    } catch (error) {
      process.stderr.write(`[medikeep-proxy] ${error instanceof Error ? error.message : String(error)}\n`);
      return Response.json(
        { detail: 'MediKeep local FastAPI + SQLite service is starting or temporarily unavailable.' },
        { status: 503 },
      );
    }
  });

  await backend.waitForReady();
  await createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !resettingRenderer && BrowserWindow.getAllWindows().length === 0) {
    app.quit();
  }
});

app.on('before-quit', (event) => {
  if (quitCleanupDone) return;
  event.preventDefault();
  quitting = true;
  if (quitCleanupStarted) return;
  quitCleanupStarted = true;

  companion?.stop();
  companion = undefined;
  const activeBackend = backend;
  backend = undefined;

  let timer: ReturnType<typeof setTimeout> | undefined;
  void Promise.race([
    activeBackend ? activeBackend.stop() : Promise.resolve(),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, QUIT_CLEANUP_TIMEOUT_MS);
      timer.unref?.();
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
    quitCleanupDone = true;
    app.quit();
  });
});

function resetAccountScopedRenderer(rendererOrigin: string): void {
  const clearAccountState = async (): Promise<void> => {
    await clearMediKeepSessionCookies(rendererOrigin);
    await session.defaultSession.clearStorageData({
      origin: rendererOrigin,
      storages: ['cookies', 'localstorage', 'cachestorage'],
    }).catch(() => {});
  };

  const windows = BrowserWindow.getAllWindows();
  if (quitting || windows.length === 0) {
    void clearAccountState();
    return;
  }
  resettingRenderer = true;
  for (const win of windows) {
    win.destroy();
  }
  void clearAccountState()
    .then(() => {
      if (!quitting) {
        return createMainWindow();
      }
      return undefined;
    })
    .catch((error: unknown) => {
      process.stderr.write(`[nimi-app-session-reset] ${error instanceof Error ? error.message : String(error)}\n`);
    })
    .finally(() => {
      resettingRenderer = false;
    });
}

async function createMainWindow(): Promise<void> {
  const win = new BrowserWindow({
    width: 1380,
    height: 900,
    minWidth: 520,
    minHeight: 620,
    title: 'MediKeep',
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
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    try {
      const parsed = new URL(url);
      if (!isAllowedElectronRendererUrl(url, allowedRendererUrls) || isMediKeepApiPath(parsed.pathname)) {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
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
