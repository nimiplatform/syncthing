import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

export const SYNCTHING_GUI_PREFIX = '/syncthing';

const FORWARDED_REQUEST_HEADERS = [
  'content-type',
  'accept',
  'accept-language',
  'authorization',
  'range',
  'if-none-match',
  'if-modified-since',
  'cache-control',
] as const;

export interface SyncthingLaunchOptions {
  readonly homeDir: string;
  readonly port: number;
  readonly apiKey: string;
}

export interface SyncthingBackendOptions {
  readonly preferredPort?: number;
  readonly homeDir?: string;
  readonly apiKey?: string;
  readonly startupTimeoutMs?: number;
}

export interface SyncthingDaemonInfo {
  readonly guiUrl: string;
  readonly port: number;
  readonly homeDir: string;
  readonly deviceId: string;
  readonly version: string;
  readonly status: 'ready';
}

export interface SyncthingSystemStatus {
  readonly myID: string;
  readonly uptime?: number;
  readonly startTime?: string;
  readonly tilde?: string;
  readonly goroutines?: number;
  readonly alloc?: number;
  readonly sys?: number;
  readonly pathSeparator?: string;
  readonly discoveryEnabled?: boolean;
  readonly discoveryMethods?: number;
  readonly discoveryErrors?: Record<string, string>;
  readonly connectionServiceStatus?: Record<string, { readonly error?: string | null; readonly lanAddresses?: readonly string[]; readonly wanAddresses?: readonly string[] }>;
}

export interface SyncthingSystemVersion {
  readonly version: string;
  readonly codename?: string;
  readonly longVersion?: string;
  readonly extra?: string;
  readonly os?: string;
  readonly arch?: string;
  readonly isBeta?: boolean;
  readonly isCandidate?: boolean;
  readonly isRelease?: boolean;
}

export interface SyncthingSystemError {
  readonly when: string;
  readonly message: string;
}

export interface SyncthingConfigFolder {
  readonly id: string;
  readonly label?: string;
  readonly path: string;
  readonly type?: string;
  readonly paused?: boolean;
  readonly rescanIntervalS?: number;
  readonly fsWatcherEnabled?: boolean;
  readonly ignorePerms?: boolean;
  readonly devices?: ReadonlyArray<{ readonly deviceID: string }>;
  readonly versioning?: { readonly type?: string; readonly params?: Record<string, string> };
}

export interface SyncthingConfigDevice {
  readonly deviceID: string;
  readonly name?: string;
  readonly paused?: boolean;
  readonly addresses?: readonly string[];
  readonly compression?: string;
  readonly introducer?: boolean;
}

export interface SyncthingConfigOptions {
  readonly listenAddresses?: readonly string[];
  readonly globalAnnounceEnabled?: boolean;
  readonly localAnnounceEnabled?: boolean;
  readonly relaysEnabled?: boolean;
  readonly natEnabled?: boolean;
  readonly urAccepted?: number;
  readonly crashReportingEnabled?: boolean;
  readonly autoUpgradeIntervalH?: number;
}

export interface SyncthingConnectionEntry {
  readonly address?: string;
  readonly type?: string;
  readonly connected?: boolean;
  readonly paused?: boolean;
  readonly clientVersion?: string;
  readonly inBytesTotal?: number;
  readonly outBytesTotal?: number;
  readonly isLocal?: boolean;
}

export interface SyncthingConnectionsResponse {
  readonly connections?: Record<string, SyncthingConnectionEntry>;
  readonly total?: {
    readonly inBytesTotal?: number;
    readonly outBytesTotal?: number;
  };
}

export interface SyncthingDbStatus {
  readonly state: string;
  readonly stateChanged?: string;
  readonly error?: string;
  readonly globalBytes?: number;
  readonly globalDeleted?: number;
  readonly globalDirectories?: number;
  readonly globalFiles?: number;
  readonly globalSymlinks?: number;
  readonly globalTotalItems?: number;
  readonly inSyncBytes?: number;
  readonly inSyncFiles?: number;
  readonly localBytes?: number;
  readonly localDeleted?: number;
  readonly localDirectories?: number;
  readonly localFiles?: number;
  readonly localSymlinks?: number;
  readonly localTotalItems?: number;
  readonly needBytes?: number;
  readonly needDeletes?: number;
  readonly needDirectories?: number;
  readonly needFiles?: number;
  readonly needSymlinks?: number;
  readonly needTotalItems?: number;
  readonly errors?: number;
  readonly pullErrors?: number;
  readonly receiveOnlyTotalItems?: number;
  readonly sequence?: number;
  readonly ignorePatterns?: boolean;
}

export interface SyncthingDbIgnores {
  readonly ignore: readonly string[] | null;
  readonly expanded?: readonly string[] | null;
}

export interface SyncthingFolderDiagnostics {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly type: string;
  readonly paused: boolean;
  readonly fsWatcherEnabled: boolean;
  readonly rescanIntervalS: number;
  readonly versioningType: string;
  readonly sharedDeviceCount: number;
  readonly state: string;
  readonly error: string;
  readonly globalFiles: number;
  readonly globalBytes: number;
  readonly localFiles: number;
  readonly localBytes: number;
  readonly inSyncFiles: number;
  readonly inSyncBytes: number;
  readonly needFiles: number;
  readonly needBytes: number;
  readonly errors: number;
  readonly pullErrors: number;
  readonly ignoreLines: readonly string[];
}

export interface SyncthingDiagnosticsSnapshot {
  readonly capturedAt: string;
  readonly deviceId: string;
  readonly shortDeviceId: string;
  readonly version: string;
  readonly longVersion: string;
  readonly uptimeSeconds: number;
  readonly homeDir: string;
  readonly guiPort: number;
  readonly connectedPeerCount: number;
  readonly configuredPeerCount: number;
  readonly peers: ReadonlyArray<{
    readonly deviceId: string;
    readonly name: string;
    readonly connected: boolean;
    readonly paused: boolean;
    readonly address: string;
    readonly type: string;
  }>;
  readonly folders: readonly SyncthingFolderDiagnostics[];
  readonly systemErrors: readonly SyncthingSystemError[];
}

export function shouldProxyToSyncthingGui(pathname: string): boolean {
  return pathname === SYNCTHING_GUI_PREFIX
    || pathname.startsWith(`${SYNCTHING_GUI_PREFIX}/`)
    || pathname === '/rest/debug/support';
}

export function stripSyncthingGuiPrefix(pathname: string): string {
  if (pathname === SYNCTHING_GUI_PREFIX || pathname === `${SYNCTHING_GUI_PREFIX}/`) {
    return '/';
  }
  if (pathname.startsWith(`${SYNCTHING_GUI_PREFIX}/`)) {
    return pathname.slice(SYNCTHING_GUI_PREFIX.length);
  }
  return pathname;
}

export function isSandboxProtectedSyncthingPath(syncthingPath: string): boolean {
  if (syncthingPath === '/rest/debug/support') {
    return false;
  }
  return syncthingPath === '/rest' || syncthingPath.startsWith('/rest/');
}

export function buildSyncthingArgs(options: SyncthingLaunchOptions): string[] {
  return [
    '--home',
    options.homeDir,
    'serve',
    '--no-browser',
    '--no-restart',
    '--no-upgrade',
    '--gui-address',
    `http://127.0.0.1:${options.port}`,
    '--gui-apikey',
    options.apiKey,
    '--log-file',
    '-',
  ];
}

export function buildSyncthingBackendEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string | undefined> {
  return {
    HOME: baseEnv.HOME,
    USERPROFILE: baseEnv.USERPROFILE,
    SYSTEMROOT: baseEnv.SYSTEMROOT,
    TEMP: baseEnv.TEMP,
    TMP: baseEnv.TMP,
    TMPDIR: baseEnv.TMPDIR,
    PATH: baseEnv.PATH,
    TZ: baseEnv.TZ,
    LOCALAPPDATA: baseEnv.LOCALAPPDATA,
    APPDATA: baseEnv.APPDATA,
    // Run Syncthing directly in a single process (no monitor subprocess) so Electron
    // owns the exact child PID and terminates it cleanly on exit with zero orphans.
    STMONITORED: 'yes',
    STNOUPGRADE: '1',
    STNOBROWSER: '1',
    STNORESTART: '1',
    STVERSIONEXTRA: 'nimi',
  };
}

function tryListenPort(port: number): Promise<number | null> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', () => resolve(null));
    server.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : null;
      server.close(() => resolve(boundPort));
    });
  });
}

export async function selectAvailablePort(preferredPort = 0): Promise<number> {
  if (Number.isInteger(preferredPort) && preferredPort > 0 && preferredPort <= 65535) {
    const bound = await tryListenPort(preferredPort);
    if (bound !== null) {
      return bound;
    }
  }
  const ephemeral = await tryListenPort(0);
  if (!ephemeral) {
    throw new Error('Unable to allocate a free loopback port for Syncthing.');
  }
  return ephemeral;
}

async function waitForSyncthingReady(
  port: number,
  apiKey: string,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<{ readonly deviceId: string; readonly version: string }> {
  const deadline = Date.now() + timeoutMs;
  const statusUrl = `http://127.0.0.1:${port}/rest/system/status`;
  const versionUrl = `http://127.0.0.1:${port}/rest/system/version`;

  while (Date.now() < deadline) {
    signal.throwIfAborted();
    try {
      const statusRes = await fetch(statusUrl, {
        method: 'GET',
        headers: {
          'X-API-Key': apiKey,
          Accept: 'application/json',
        },
        signal: AbortSignal.any([signal, AbortSignal.timeout(1500)]),
      });
      if (statusRes.status === 200) {
        const statusJson = (await statusRes.json()) as Partial<SyncthingSystemStatus>;
        if (typeof statusJson.myID === 'string' && statusJson.myID.length > 0) {
          let version = 'v2.2.0';
          try {
            const verRes = await fetch(versionUrl, {
              method: 'GET',
              headers: { 'X-API-Key': apiKey, Accept: 'application/json' },
              signal: AbortSignal.any([signal, AbortSignal.timeout(1500)]),
            });
            if (verRes.ok) {
              const verJson = (await verRes.json()) as Partial<SyncthingSystemVersion>;
              if (typeof verJson.version === 'string' && verJson.version) {
                version = verJson.version;
              }
            }
          } catch {
            // Keep default fallback version if version endpoint briefly raced.
          }
          return { deviceId: statusJson.myID, version };
        }
      }
    } catch {
      // Daemon is still initializing certificates, SQLite DB, and HTTP listener.
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  throw new Error(`Syncthing daemon did not respond on ${statusUrl} within ${timeoutMs}ms.`);
}

export class SyncthingBackend {
  private child?: ChildProcessWithoutNullStreams;
  private lifetime = new AbortController();
  private readonly apiKey: string;
  private readonly homeDir: string;
  private readonly startupTimeoutMs: number;
  private ready: Promise<SyncthingDaemonInfo>;
  private activeInfo?: SyncthingDaemonInfo;
  private stopPromise?: Promise<void>;

  constructor(
    private readonly appRoot: string,
    private readonly userDataDir: string,
    private readonly packaged: boolean,
    private readonly options: SyncthingBackendOptions = {},
  ) {
    this.apiKey = options.apiKey?.trim() || randomBytes(24).toString('hex');
    this.homeDir = options.homeDir ?? path.join(this.userDataDir, 'syncthing-home');
    this.startupTimeoutMs = options.startupTimeoutMs ?? 30_000;
    this.ready = this.start();
    this.ready.catch(() => this.stop());
  }

  resolveBinaryPath(): string {
    const exeName = process.platform === 'win32' ? 'syncthing.exe' : 'syncthing';
    if (this.packaged) {
      const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
      if (!resourcesPath) {
        throw new Error('Electron resourcesPath is unavailable in packaged mode.');
      }
      return path.join(resourcesPath, 'syncthing-backend', exeName);
    }
    return path.join(this.appRoot, 'dist-electron', 'bin', exeName);
  }

  getHomeDir(): string {
    return this.homeDir;
  }

  getPid(): number | null {
    return this.child?.pid ?? null;
  }

  getCurrentInfo(): SyncthingDaemonInfo | null {
    return this.activeInfo ?? null;
  }

  private async start(): Promise<SyncthingDaemonInfo> {
    await mkdir(this.homeDir, { recursive: true, mode: 0o700 });
    this.lifetime.signal.throwIfAborted();

    const binaryPath = this.resolveBinaryPath();
    if (!existsSync(binaryPath)) {
      throw new Error(
        `Syncthing Go binary not found at ${binaryPath}. Run "pnpm run build:backend" first.`,
      );
    }

    const port = await selectAvailablePort(this.options.preferredPort ?? 0);
    this.lifetime.signal.throwIfAborted();

    const args = buildSyncthingArgs({
      homeDir: this.homeDir,
      port,
      apiKey: this.apiKey,
    });
    const env = buildSyncthingBackendEnv();

    const child = spawn(binaryPath, args, {
      cwd: this.homeDir,
      stdio: 'pipe',
      windowsHide: true,
      env,
    });
    this.child = child;

    let recentOutput = '';
    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      recentOutput = `${recentOutput}${text}`.slice(-2500);
      process.stderr.write(text);
    });
    child.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      recentOutput = `${recentOutput}${text}`.slice(-2500);
    });

    const processExitController = new AbortController();
    let exitError: Error | null = null;

    child.once('error', (err) => {
      exitError = err;
      processExitController.abort();
    });
    child.once('exit', (code, signal) => {
      exitError = new Error(
        `Syncthing daemon exited unexpectedly (${signal || `code ${String(code)}`}).${recentOutput ? `\n${recentOutput}` : ''}`,
      );
      processExitController.abort();
    });

    const bootSignal = AbortSignal.any([this.lifetime.signal, processExitController.signal]);
    let booted: { readonly deviceId: string; readonly version: string };
    try {
      booted = await waitForSyncthingReady(port, this.apiKey, bootSignal, this.startupTimeoutMs);
    } catch (err) {
      if (exitError) {
        throw exitError;
      }
      throw err;
    }

    const info: SyncthingDaemonInfo = {
      guiUrl: `http://127.0.0.1:${port}`,
      port,
      homeDir: this.homeDir,
      deviceId: booted.deviceId,
      version: booted.version,
      status: 'ready',
    };
    this.activeInfo = info;
    return info;
  }

  async waitForReady(): Promise<SyncthingDaemonInfo> {
    return this.ready;
  }

  async waitForPort(): Promise<number> {
    const info = await this.ready;
    return info.port;
  }

  async requestRest(
    endpointPath: string,
    init: {
      readonly method?: string;
      readonly body?: unknown;
      readonly query?: Record<string, string | number | boolean | undefined>;
      readonly timeoutMs?: number;
    } = {},
  ): Promise<Response> {
    const info = await this.ready;
    const url = new URL(endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`, info.guiUrl);
    if (init.query) {
      for (const [key, value] of Object.entries(init.query)) {
        if (value !== undefined && value !== '') {
          url.searchParams.set(key, String(value));
        }
      }
    }

    const headers = new Headers({
      'X-API-Key': this.apiKey,
      Accept: 'application/json',
    });
    const method = init.method ?? 'GET';
    let bodyText: string | undefined;
    if (init.body !== undefined) {
      headers.set('Content-Type', 'application/json');
      bodyText = JSON.stringify(init.body);
    }

    const signal = AbortSignal.any([
      this.lifetime.signal,
      AbortSignal.timeout(init.timeoutMs ?? 15_000),
    ]);

    return fetch(url, {
      method,
      headers,
      ...(bodyText !== undefined ? { body: bodyText } : {}),
      signal,
    });
  }

  async requestRestJson<T>(
    endpointPath: string,
    init: {
      readonly method?: string;
      readonly body?: unknown;
      readonly query?: Record<string, string | number | boolean | undefined>;
      readonly timeoutMs?: number;
    } = {},
  ): Promise<T> {
    const response = await this.requestRest(endpointPath, init);
    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      throw new Error(
        `Syncthing REST ${init.method ?? 'GET'} ${endpointPath} failed (${response.status}): ${errorText.trim() || response.statusText}`,
      );
    }
    const text = await response.text();
    if (!text.trim()) {
      return {} as T;
    }
    return JSON.parse(text) as T;
  }

  async getSystemStatus(): Promise<SyncthingSystemStatus> {
    return this.requestRestJson<SyncthingSystemStatus>('/rest/system/status');
  }

  async getSystemVersion(): Promise<SyncthingSystemVersion> {
    return this.requestRestJson<SyncthingSystemVersion>('/rest/system/version');
  }

  async getSystemConnections(): Promise<SyncthingConnectionsResponse> {
    return this.requestRestJson<SyncthingConnectionsResponse>('/rest/system/connections');
  }

  async getSystemErrors(): Promise<readonly SyncthingSystemError[]> {
    const payload = await this.requestRestJson<{ readonly errors?: readonly SyncthingSystemError[] | null }>(
      '/rest/system/error',
    );
    return Array.isArray(payload.errors) ? payload.errors : [];
  }

  async getConfigFolders(): Promise<readonly SyncthingConfigFolder[]> {
    const folders = await this.requestRestJson<readonly SyncthingConfigFolder[]>('/rest/config/folders');
    return Array.isArray(folders) ? folders : [];
  }

  async getConfigDevices(): Promise<readonly SyncthingConfigDevice[]> {
    const devices = await this.requestRestJson<readonly SyncthingConfigDevice[]>('/rest/config/devices');
    return Array.isArray(devices) ? devices : [];
  }

  async getConfigOptions(): Promise<SyncthingConfigOptions> {
    return this.requestRestJson<SyncthingConfigOptions>('/rest/config/options');
  }

  async upsertConfigFolder(folder: Record<string, unknown>): Promise<void> {
    const response = await this.requestRest('/rest/config/folders', {
      method: 'POST',
      body: folder,
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Syncthing folder configuration failed (${response.status}): ${text.trim()}`);
    }
  }

  async setFolderPaused(folderId: string, paused: boolean): Promise<void> {
    const normalizedId = folderId.trim();
    if (!normalizedId) {
      throw new Error('Syncthing folder ID is required to change pause state.');
    }
    const response = await this.requestRest(`/rest/config/folders/${encodeURIComponent(normalizedId)}`, {
      method: 'PATCH',
      body: { paused },
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Syncthing folder pause update failed (${response.status}): ${text.trim()}`);
    }
  }

  async getDbStatus(folderId: string): Promise<SyncthingDbStatus> {
    return this.requestRestJson<SyncthingDbStatus>('/rest/db/status', {
      query: { folder: folderId },
    });
  }

  async getDbIgnores(folderId: string): Promise<SyncthingDbIgnores> {
    return this.requestRestJson<SyncthingDbIgnores>('/rest/db/ignores', {
      query: { folder: folderId },
    });
  }

  async setDbIgnores(folderId: string, ignoreLines: readonly string[]): Promise<SyncthingDbIgnores> {
    return this.requestRestJson<SyncthingDbIgnores>('/rest/db/ignores', {
      method: 'POST',
      query: { folder: folderId },
      body: { ignore: [...ignoreLines] },
    });
  }

  async triggerDbScan(folderId?: string, sub?: string): Promise<void> {
    const response = await this.requestRest('/rest/db/scan', {
      method: 'POST',
      query: {
        ...(folderId ? { folder: folderId } : {}),
        ...(sub ? { sub } : {}),
      },
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Syncthing scan request failed (${response.status}): ${text.trim()}`);
    }
  }

  async getDiagnosticsSnapshot(): Promise<SyncthingDiagnosticsSnapshot> {
    const info = await this.ready;
    const [status, version, connections, systemErrors, folders, devices] = await Promise.all([
      this.getSystemStatus(),
      this.getSystemVersion(),
      this.getSystemConnections().catch(() => ({ connections: {} }) as SyncthingConnectionsResponse),
      this.getSystemErrors().catch(() => [] as readonly SyncthingSystemError[]),
      this.getConfigFolders(),
      this.getConfigDevices().catch(() => [] as readonly SyncthingConfigDevice[]),
    ]);

    const folderDiagnostics = await Promise.all(
      folders.map(async (folder): Promise<SyncthingFolderDiagnostics> => {
        const [dbStatus, dbIgnores] = await Promise.all([
          folder.paused
            ? Promise.resolve<SyncthingDbStatus>({ state: 'paused' })
            : this.getDbStatus(folder.id).catch(() => ({ state: 'unknown' }) as SyncthingDbStatus),
          this.getDbIgnores(folder.id).catch(() => ({ ignore: [] }) as SyncthingDbIgnores),
        ]);
        const sharedDeviceCount = Math.max(
          0,
          (folder.devices ?? []).filter((d) => d.deviceID !== status.myID).length,
        );
        return {
          id: folder.id,
          label: folder.label?.trim() || folder.id,
          path: folder.path,
          type: folder.type || 'sendreceive',
          paused: folder.paused === true,
          fsWatcherEnabled: folder.fsWatcherEnabled !== false,
          rescanIntervalS: typeof folder.rescanIntervalS === 'number' ? folder.rescanIntervalS : 3600,
          versioningType: folder.versioning?.type || 'none',
          sharedDeviceCount,
          state: dbStatus.state || (folder.paused ? 'paused' : 'unknown'),
          error: dbStatus.error || '',
          globalFiles: dbStatus.globalFiles ?? 0,
          globalBytes: dbStatus.globalBytes ?? 0,
          localFiles: dbStatus.localFiles ?? 0,
          localBytes: dbStatus.localBytes ?? 0,
          inSyncFiles: dbStatus.inSyncFiles ?? 0,
          inSyncBytes: dbStatus.inSyncBytes ?? 0,
          needFiles: dbStatus.needFiles ?? 0,
          needBytes: dbStatus.needBytes ?? 0,
          errors: dbStatus.errors ?? 0,
          pullErrors: dbStatus.pullErrors ?? 0,
          ignoreLines: Array.isArray(dbIgnores.ignore) ? dbIgnores.ignore : [],
        };
      }),
    );

    const connMap = connections.connections ?? {};
    const peers = devices
      .filter((dev) => dev.deviceID !== status.myID)
      .map((dev) => {
        const live = connMap[dev.deviceID];
        return {
          deviceId: dev.deviceID,
          name: dev.name?.trim() || dev.deviceID.slice(0, 7),
          connected: live?.connected === true,
          paused: dev.paused === true || live?.paused === true,
          address: live?.address || '',
          type: live?.type || '',
        };
      });

    return {
      capturedAt: new Date().toISOString(),
      deviceId: status.myID,
      shortDeviceId: status.myID.slice(0, 7),
      version: version.version || info.version,
      longVersion: version.longVersion || version.version || info.version,
      uptimeSeconds: typeof status.uptime === 'number' ? status.uptime : 0,
      homeDir: info.homeDir,
      guiPort: info.port,
      connectedPeerCount: peers.filter((p) => p.connected).length,
      configuredPeerCount: peers.length,
      peers,
      folders: folderDiagnostics,
      systemErrors,
    };
  }

  async proxyGuiRequest(
    pathname: string,
    search: string,
    request: Request,
  ): Promise<Response> {
    const info = await this.ready;
    const signal = AbortSignal.any([request.signal, this.lifetime.signal]);
    signal.throwIfAborted();

    const syncthingPath = stripSyncthingGuiPrefix(pathname);
    const targetUrl = new URL(info.guiUrl);
    targetUrl.pathname = syncthingPath;
    targetUrl.search = search;

    const headers = new Headers();
    for (const name of FORWARDED_REQUEST_HEADERS) {
      const value = request.headers.get(name);
      if (value) {
        headers.set(name, value);
      }
    }
    // Attach the host-managed loopback API key so Syncthing's Web GUI and REST API
    // work seamlessly inside the same-origin Electron viewport without leaking the key to DOM JS.
    headers.set('X-API-Key', this.apiKey);

    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    const upstream = await fetch(targetUrl, {
      method: request.method,
      headers,
      ...(hasBody ? { body: request.body, duplex: 'half' } : {}),
      signal,
      redirect: 'manual',
    } as RequestInit);

    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.delete('set-cookie');
    responseHeaders.delete('content-encoding');
    responseHeaders.delete('content-length');
    responseHeaders.delete('transfer-encoding');
    responseHeaders.set('x-content-type-options', 'nosniff');
    if (isSandboxProtectedSyncthingPath(syncthingPath)) {
      responseHeaders.set('content-security-policy', "sandbox; default-src 'none'");
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  }

  stop(): void {
    if (!this.lifetime.signal.aborted) {
      this.lifetime.abort();
    }
    this.activeInfo = undefined;
    if (this.child && !this.child.killed && this.child.exitCode === null) {
      this.child.kill();
    }
    this.child = undefined;
  }

  async stopAsync(): Promise<void> {
    if (this.stopPromise) {
      return this.stopPromise;
    }

    const child = this.child;
    const info = this.activeInfo;
    if (!this.lifetime.signal.aborted) {
      this.lifetime.abort();
    }
    this.activeInfo = undefined;
    this.child = undefined;

    if (!child || child.exitCode !== null) {
      return;
    }

    this.stopPromise = (async () => {
      const waitForExit = (timeoutMs: number): Promise<boolean> =>
        new Promise<boolean>((resolve) => {
          if (child.exitCode !== null) {
            resolve(true);
            return;
          }
          const timer = setTimeout(() => {
            child.off('exit', onExit);
            resolve(child.exitCode !== null);
          }, timeoutMs);
          const onExit = () => {
            clearTimeout(timer);
            resolve(true);
          };
          child.once('exit', onExit);
        });

      // Request graceful shutdown via Syncthing REST API first so SQLite WAL and
      // config.xml flush cleanly on Windows as well as POSIX platforms.
      if (info?.guiUrl) {
        try {
          await fetch(`${info.guiUrl}/rest/system/shutdown`, {
            method: 'POST',
            headers: { 'X-API-Key': this.apiKey },
            signal: AbortSignal.timeout(2_000),
          });
        } catch {
          // Ignore transport errors during shutdown; fall through to wait/kill.
        }
        const exitedGracefully = await waitForExit(3_500);
        if (exitedGracefully) {
          return;
        }
      }

      if (!child.killed && child.exitCode === null) {
        child.kill();
      }
      await waitForExit(2_500);
    })();

    return this.stopPromise;
  }
}
