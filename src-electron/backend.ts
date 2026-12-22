import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

export interface MediKeepHealthInfo {
  readonly ok: boolean;
  readonly app: string;
  readonly version: string;
  readonly python_version: string;
  readonly sqlite_version: string;
  readonly alembic_revision: string | null;
  readonly database_path: string;
  readonly static_dir: string;
  readonly tables_count: number;
}

export interface MediKeepBackendOptions {
  readonly appRoot: string;
  readonly userDataDir: string;
  readonly packaged: boolean;
  readonly pythonBin?: string;
  readonly injectNimiOverlay?: boolean;
  readonly developmentOrigin?: string;
}

export interface MediKeepReadyState {
  readonly port: number;
  readonly dataDir: string;
  readonly dbPath: string;
  readonly staticDir: string;
  readonly health: MediKeepHealthInfo;
}

const FORWARDED_REQUEST_HEADERS = [
  'authorization',
  'content-type',
  'accept',
  'accept-language',
  'cookie',
  'referer',
  'range',
  'if-none-match',
  'if-modified-since',
  'x-requested-with',
  'x-request-id',
] as const;

const GRACEFUL_STOP_TIMEOUT_MS = 2_500;
const FORCE_KILL_WAIT_MS = 1_500;

export const MEDIKEEP_PRODUCTION_CORS_ORIGIN = 'https://medikeep.invalid';

function normalizeApiPathname(pathname: string): string {
  try {
    return path.posix.normalize(decodeURIComponent(pathname)).toLowerCase();
  } catch {
    const partiallyDecoded = pathname.replace(/%[0-9a-f]{2}/giu, (match) => {
      const code = Number.parseInt(match.slice(1), 16);
      return code < 0x80 ? String.fromCharCode(code) : match;
    });
    return path.posix.normalize(partiallyDecoded).toLowerCase();
  }
}

export function isMediKeepInternalApiPath(pathname: string): boolean {
  const normalized = normalizeApiPathname(pathname);
  return normalized === '/_nimi_api' || normalized.startsWith('/_nimi_api/');
}

export function isMediKeepIntegrationApiPath(pathname: string): boolean {
  const normalized = normalizeApiPathname(pathname);
  return normalized === '/_nimi_api/integration' || normalized.startsWith('/_nimi_api/integration/');
}

export function isMediKeepApiPath(pathname: string): boolean {
  const normalized = normalizeApiPathname(pathname);
  return normalized === '/api' || normalized.startsWith('/api/') || isMediKeepInternalApiPath(pathname);
}

export function resolveMediKeepCorsAllowedOrigins(
  packaged: boolean,
  developmentOrigin?: string,
): string {
  if (packaged) {
    return MEDIKEEP_PRODUCTION_CORS_ORIGIN;
  }
  const origins = [MEDIKEEP_PRODUCTION_CORS_ORIGIN];
  const trimmedDev = developmentOrigin?.trim() ?? '';
  if (trimmedDev && !origins.includes(trimmedDev)) {
    origins.push(trimmedDev);
  }
  return origins.join(',');
}

export function buildMediKeepChildEnv(params: {
  readonly packaged: boolean;
  readonly developmentOrigin?: string;
  readonly dbPath: string;
  readonly secretKey: string;
  readonly uploadsDir: string;
  readonly backupsDir: string;
  readonly trashDir: string;
  readonly logsDir: string;
  readonly staticDir: string;
  readonly hostKey: string;
  readonly injectNimiOverlay: boolean;
  readonly baseEnv?: NodeJS.ProcessEnv;
}): NodeJS.ProcessEnv {
  const sourceEnv = params.baseEnv ?? process.env;
  const env: NodeJS.ProcessEnv = {
    PATH: '',
    LANG: 'en_US.UTF-8',
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost',
    DATABASE_URL: toSqliteUrl(params.dbPath),
    SECRET_KEY: params.secretKey,
    UPLOAD_DIR: params.uploadsDir,
    BACKUP_DIR: params.backupsDir,
    TRASH_DIR: params.trashDir,
    LOG_DIR: params.logsDir,
    STATIC_DIR: params.staticDir,
    LOG_LEVEL: 'WARNING',
    DEBUG: 'False',
    ENABLE_API_DOCS: 'False',
    ENABLE_SSL: 'False',
    AUTH_COOKIE_SECURE: 'False',
    ALLOW_USER_REGISTRATION: 'True',
    RELEASE_CHECK_ENABLED: 'False',
    WHATS_NEW_POPUP_ENABLED: 'False',
    ENABLE_SEQUENCE_MONITORING: 'False',
    SEQUENCE_CHECK_ON_STARTUP: 'False',
    CORS_ALLOWED_ORIGINS: resolveMediKeepCorsAllowedOrigins(params.packaged, params.developmentOrigin),
    MEDIKEEP_NIMI_HOST_KEY: params.hostKey,
    MEDIKEEP_NIMI_INJECT_OVERLAY: params.injectNimiOverlay ? '1' : '0',
    MEDIKEEP_WATCH_STDIN: '1',
  };

  for (const key of ['HOME', 'USERPROFILE', 'SYSTEMROOT', 'TEMP', 'TMP', 'TMPDIR', 'TZ'] as const) {
    const val = sourceEnv[key];
    if (val !== undefined) {
      env[key] = val;
    }
  }

  // Strictly scrub any PYTHON* or VIRTUAL_ENV variables; isolated mode (-I -X utf8 -u)
  // governs encoding, buffering, and site-packages resolution.
  for (const key of Object.keys(env)) {
    if (key.toUpperCase().startsWith('PYTHON') || key.toUpperCase() === 'VIRTUAL_ENV') {
      delete env[key];
    }
  }

  return env;
}

export function resolveMediKeepPythonPath(
  appRoot: string,
  packaged: boolean,
  explicitBin?: string,
): string {
  const win = process.platform === 'win32';
  const candidateRelPaths = win
    ? [path.join('python', 'python.exe')]
    : [path.join('python', 'bin', 'python3.12'), path.join('python', 'bin', 'python3')];
  if (packaged) {
    for (const rel of candidateRelPaths) {
      const packagedPython = path.join(process.resourcesPath, 'medikeep-runtime', rel);
      if (existsSync(packagedPython)) {
        return packagedPython;
      }
    }
    throw new Error(
      `Packaged portable MediKeep Python runtime not found under ${path.join(process.resourcesPath, 'medikeep-runtime', 'python')}.`,
    );
  }
  if (explicitBin && existsSync(explicitBin)) {
    return explicitBin;
  }
  const envBin = process.env.MEDIKEEP_PYTHON_RUNTIME_BIN?.trim();
  if (envBin && existsSync(envBin)) {
    return envBin;
  }
  const stagedRoot = path.join(appRoot, '.nimi', 'local', 'medikeep-runtime');
  for (const rel of candidateRelPaths) {
    const stagedPython = path.join(stagedRoot, rel);
    if (existsSync(stagedPython)) {
      return stagedPython;
    }
  }
  throw new Error(
    `Portable MediKeep Python runtime not found under ${path.join(stagedRoot, 'python')}. Run "pnpm run build:medikeep-runtime" first.`,
  );
}

export function resolveMediKeepServerScriptPath(appRoot: string, packaged: boolean): string {
  if (packaged) {
    return path.join(process.resourcesPath, 'medikeep-runtime', 'medikeep_nimi_server.py');
  }
  return path.join(appRoot, 'src-electron', 'medikeep_nimi_server.py');
}

export function resolveMediKeepProjectRoot(appRoot: string, packaged: boolean): string {
  if (packaged) {
    return path.join(process.resourcesPath, 'medikeep-runtime');
  }
  return appRoot;
}

export function resolveMediKeepStaticDir(appRoot: string, packaged: boolean): string {
  return path.join(resolveMediKeepProjectRoot(appRoot, packaged), 'frontend', 'build');
}

function toSqliteUrl(filePath: string): string {
  const normalized = path.resolve(filePath).replace(/\\/gu, '/');
  return `sqlite:///${normalized}`;
}

async function allocateLoopbackPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Failed to allocate loopback port for MediKeep FastAPI server.'));
        return;
      }
      const { port } = address;
      server.close((closeErr) => {
        if (closeErr) reject(closeErr);
        else resolve(port);
      });
    });
  });
}

async function delay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    throw signal.reason ?? new Error('Aborted');
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error('Aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function waitWithTimeout(promise: Promise<void>, timeoutMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.then(() => true),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
      timer.unref?.();
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

async function forceKillProcessTree(child: ChildProcessWithoutNullStreams): Promise<void> {
  const pid = child.pid;
  if (!pid) {
    try {
      child.kill('SIGKILL');
    } catch {
      // Already exited.
    }
    return;
  }
  if (process.platform === 'win32') {
    await new Promise<void>((resolve) => {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.once('error', () => {
        try {
          child.kill();
        } catch {
          // Already exited.
        }
        resolve();
      });
      killer.once('exit', () => resolve());
    });
    return;
  }
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      child.kill('SIGTERM');
    } catch {
      // Already exited.
    }
  }
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 250);
    timer.unref?.();
  });
  if (child.exitCode === null && child.signalCode === null) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        child.kill('SIGKILL');
      } catch {
        // Already exited.
      }
    }
  }
}

export class MediKeepBackend {
  private child?: ChildProcessWithoutNullStreams;
  private exitPromise?: Promise<void>;
  private readonly lifetime = new AbortController();
  private readonly hostKey = randomBytes(32).toString('hex');
  private readonly ready: Promise<MediKeepReadyState>;
  private readonly dataDir: string;
  private readonly dbPath: string;
  private readonly secretKeyPath: string;

  constructor(private readonly options: MediKeepBackendOptions) {
    this.dataDir = path.join(options.userDataDir, 'medikeep-data');
    this.dbPath = path.join(this.dataDir, 'medikeep.db');
    this.secretKeyPath = path.join(this.dataDir, '.secret_key');
    this.ready = this.start();
    this.ready.catch(() => {
      void this.stop();
    });
  }

  getDataDir(): string {
    return this.dataDir;
  }

  getDbPath(): string {
    return this.dbPath;
  }

  getChildPid(): number | undefined {
    return this.child?.pid;
  }

  private async ensurePersistentSecretKey(): Promise<string> {
    if (existsSync(this.secretKeyPath)) {
      const existing = (await readFile(this.secretKeyPath, 'utf8')).trim();
      if (existing.length >= 32) {
        return existing;
      }
    }
    const generated = randomBytes(48).toString('base64url');
    await writeFile(this.secretKeyPath, `${generated}\n`, { encoding: 'utf8', mode: 0o600 });
    return generated;
  }

  private async prepareDataDirs(): Promise<{
    uploadsDir: string;
    backupsDir: string;
    trashDir: string;
    logsDir: string;
    secretKey: string;
  }> {
    const uploadsDir = path.join(this.dataDir, 'uploads');
    const backupsDir = path.join(this.dataDir, 'backups');
    const trashDir = path.join(uploadsDir, 'trash');
    const logsDir = path.join(this.dataDir, 'logs');
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    await mkdir(uploadsDir, { recursive: true, mode: 0o700 });
    await mkdir(backupsDir, { recursive: true, mode: 0o700 });
    await mkdir(trashDir, { recursive: true, mode: 0o700 });
    await mkdir(logsDir, { recursive: true, mode: 0o700 });
    const secretKey = await this.ensurePersistentSecretKey();
    return { uploadsDir, backupsDir, trashDir, logsDir, secretKey };
  }

  private async start(): Promise<MediKeepReadyState> {
    const pythonBin = resolveMediKeepPythonPath(
      this.options.appRoot,
      this.options.packaged,
      this.options.pythonBin,
    );
    const serverScript = resolveMediKeepServerScriptPath(this.options.appRoot, this.options.packaged);
    if (!existsSync(serverScript)) {
      throw new Error(`MediKeep ASGI launcher script not found at ${serverScript}.`);
    }
    const projectRoot = resolveMediKeepProjectRoot(this.options.appRoot, this.options.packaged);
    const staticDir = resolveMediKeepStaticDir(this.options.appRoot, this.options.packaged);
    if (!existsSync(path.join(staticDir, 'index.html'))) {
      throw new Error(
        `Built upstream MediKeep frontend not found at ${staticDir}. Run "pnpm run build:medikeep-runtime" first.`,
      );
    }

    const { uploadsDir, backupsDir, trashDir, logsDir, secretKey } = await this.prepareDataDirs();
    this.lifetime.signal.throwIfAborted();

    const port = await allocateLoopbackPort();
    this.lifetime.signal.throwIfAborted();

    const env = buildMediKeepChildEnv({
      packaged: this.options.packaged,
      developmentOrigin: this.options.developmentOrigin,
      dbPath: this.dbPath,
      secretKey,
      uploadsDir,
      backupsDir,
      trashDir,
      logsDir,
      staticDir,
      hostKey: this.hostKey,
      injectNimiOverlay: this.options.injectNimiOverlay !== false,
    });

    const child = spawn(
      pythonBin,
      [
        '-I',
        '-B',
        '-X',
        'utf8',
        '-u',
        serverScript,
        '--host',
        '127.0.0.1',
        '--port',
        String(port),
        '--project-root',
        projectRoot,
        '--database-path',
        this.dbPath,
        '--static-dir',
        staticDir,
      ],
      {
        cwd: projectRoot,
        env,
        stdio: 'pipe',
        windowsHide: true,
        detached: process.platform !== 'win32',
      },
    );
    this.child = child;
    this.exitPromise = new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        resolve();
        return;
      }
      child.once('exit', () => resolve());
      child.once('error', () => resolve());
    });

    let stderrTail = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderrTail = `${stderrTail}${chunk.toString('utf8')}`.slice(-4096);
    });
    child.stdout.on('data', () => {
      // Drain stdout so uvicorn never blocks on a full pipe.
    });

    let exitedReason = '';
    child.once('error', (error) => {
      exitedReason = `Failed to spawn MediKeep Python (${pythonBin}): ${error.message}`;
    });
    child.once('exit', (code, sig) => {
      if (!this.lifetime.signal.aborted) {
        exitedReason = `MediKeep FastAPI server exited unexpectedly (${sig || `code ${String(code)}`}). ${stderrTail.trim()}`;
      }
    });

    const health = await this.waitForHealth(port, () => exitedReason);
    return {
      port,
      dataDir: this.dataDir,
      dbPath: this.dbPath,
      staticDir,
      health,
    };
  }

  private async waitForHealth(
    port: number,
    getExitedReason: () => string,
  ): Promise<MediKeepHealthInfo> {
    const deadline = Date.now() + 45_000;
    const healthUrl = `http://127.0.0.1:${port}/_nimi_api/health`;
    const headers = { 'x-nimi-host-key': this.hostKey };
    let lastError = 'MediKeep FastAPI server did not respond in time.';

    while (Date.now() < deadline) {
      this.lifetime.signal.throwIfAborted();
      const exited = getExitedReason();
      if (exited) {
        throw new Error(exited);
      }

      try {
        const resp = await fetch(healthUrl, {
          method: 'GET',
          headers,
          redirect: 'manual',
          signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(5_000)]),
        });
        if (resp.status === 200) {
          const payload = (await resp.json()) as Partial<MediKeepHealthInfo>;
          if (payload?.ok === true && typeof payload.version === 'string') {
            return payload as MediKeepHealthInfo;
          }
          lastError = 'MediKeep /_nimi_api/health returned unexpected JSON payload.';
        } else {
          lastError = `MediKeep /_nimi_api/health returned HTTP ${resp.status}`;
        }
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }

      await delay(150, this.lifetime.signal);
    }

    throw new Error(`MediKeep FastAPI backend startup timed out after 45s: ${lastError}`);
  }

  async waitForReady(): Promise<MediKeepReadyState> {
    return this.ready;
  }

  async apiRequest(
    pathname: string,
    search = '',
    init: {
      readonly method?: string;
      readonly body?: string | URLSearchParams;
      readonly headers?: Record<string, string>;
      readonly signal?: AbortSignal;
    } = {},
  ): Promise<Response> {
    const { port } = await this.ready;
    const signal = init.signal
      ? AbortSignal.any([init.signal, this.lifetime.signal])
      : this.lifetime.signal;
    signal.throwIfAborted();

    const targetUrl = new URL(`http://127.0.0.1:${port}`);
    targetUrl.pathname = pathname;
    targetUrl.search = search;

    const headers = new Headers(init.headers);
    headers.set('x-nimi-host-key', this.hostKey);
    if (typeof init.body === 'string' && !headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }

    return fetch(targetUrl, {
      method: init.method ?? 'GET',
      headers,
      ...(init.body !== undefined ? { body: init.body } : {}),
      signal,
      redirect: 'manual',
    });
  }

  async proxyRequest(
    pathname: string,
    search: string,
    request: Request,
    forwardedOrigin: string,
    cookieHeaderOverride?: string,
  ): Promise<Response> {
    if (isMediKeepIntegrationApiPath(pathname)) {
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

    const { port } = await this.ready;
    const signal = AbortSignal.any([request.signal, this.lifetime.signal]);
    signal.throwIfAborted();

    const targetUrl = new URL(`http://127.0.0.1:${port}`);
    targetUrl.pathname = pathname;
    targetUrl.search = search;

    const parsedOrigin = new URL(forwardedOrigin);
    const headers = new Headers();
    for (const name of FORWARDED_REQUEST_HEADERS) {
      const value = request.headers.get(name);
      if (value) {
        headers.set(name, value);
      }
    }
    if (cookieHeaderOverride) {
      headers.set('cookie', cookieHeaderOverride);
    }
    headers.set('x-nimi-host-key', this.hostKey);
    headers.set('x-forwarded-host', parsedOrigin.host);
    headers.set('x-forwarded-proto', parsedOrigin.protocol.slice(0, -1));

    const hasBody = request.method !== 'GET' && request.method !== 'HEAD' && request.body !== null;
    const upstream = await fetch(targetUrl, {
      method: request.method,
      headers,
      ...(hasBody ? { body: request.body, duplex: 'half' } : {}),
      signal,
      redirect: 'manual',
    } as RequestInit);

    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.delete('content-encoding');
    responseHeaders.delete('content-length');
    responseHeaders.delete('transfer-encoding');
    responseHeaders.set('x-content-type-options', 'nosniff');

    const location = responseHeaders.get('location');
    if (location) {
      try {
        const resolved = new URL(location, targetUrl);
        if (resolved.host === targetUrl.host) {
          responseHeaders.set('location', `${parsedOrigin.origin}${resolved.pathname}${resolved.search}${resolved.hash}`);
        }
      } catch {
        // Keep relative location header intact.
      }
    }

    if (isMediKeepInternalApiPath(pathname)) {
      responseHeaders.delete('set-cookie');
      responseHeaders.set('content-security-policy', "sandbox; default-src 'none'");
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  }

  async stop(): Promise<void> {
    if (!this.lifetime.signal.aborted) {
      this.lifetime.abort();
    }
    const child = this.child;
    const exitPromise = this.exitPromise;
    this.child = undefined;
    this.exitPromise = undefined;
    if (!child) {
      return;
    }

    try {
      if (!child.stdin.destroyed) {
        child.stdin.end();
      }
    } catch {
      // Child stdin may already be closed.
    }

    if (child.exitCode === null && child.signalCode === null && exitPromise) {
      const exitedGracefully = await waitWithTimeout(exitPromise, GRACEFUL_STOP_TIMEOUT_MS);
      if (!exitedGracefully && child.exitCode === null && child.signalCode === null) {
        await forceKillProcessTree(child);
        await waitWithTimeout(exitPromise, FORCE_KILL_WAIT_MS);
      }
    }
  }
}
