export interface SyncthingDaemonInfo {
  readonly guiUrl: string;
  readonly port: number;
  readonly homeDir: string;
  readonly deviceId: string;
  readonly version: string;
  readonly status: 'ready';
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

export interface SyncthingSystemError {
  readonly when: string;
  readonly message: string;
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

export interface SyncthingHostBridge {
  readonly getDaemonInfo: () => Promise<SyncthingDaemonInfo>;
  readonly getDiagnostics: () => Promise<SyncthingDiagnosticsSnapshot>;
  readonly applyIgnores: (
    folderId: string,
    ignoreLines: readonly string[],
  ) => Promise<{ readonly ok: true; readonly folderId: string; readonly ignore: readonly string[] }>;
  readonly triggerRescan: (
    folderId?: string,
  ) => Promise<{ readonly ok: true; readonly scope: 'folder' | 'all'; readonly folderId: string | null; readonly sub: string | null }>;
  readonly openHomeDir: () => Promise<boolean>;
  readonly invokeSyncOperation: (operation: string, inputJson: string) => Promise<unknown>;
}

export function getSyncthingHostBridge(): SyncthingHostBridge | null {
  const win = typeof window !== 'undefined'
    ? (window as unknown as { syncthingHost?: SyncthingHostBridge })
    : undefined;
  return win?.syncthingHost ?? null;
}

export async function fetchSyncthingDaemonInfo(): Promise<SyncthingDaemonInfo> {
  const host = getSyncthingHostBridge();
  if (!host) {
    throw new Error('Syncthing desktop host bridge is unavailable.');
  }
  return host.getDaemonInfo();
}

export async function fetchSyncthingDiagnostics(): Promise<SyncthingDiagnosticsSnapshot> {
  const host = getSyncthingHostBridge();
  if (!host) {
    throw new Error('Syncthing desktop host bridge is unavailable.');
  }
  return host.getDiagnostics();
}

export async function applySyncthingFolderIgnores(
  folderId: string,
  ignoreLines: readonly string[],
): Promise<{ readonly ok: true; readonly folderId: string; readonly ignore: readonly string[] }> {
  const host = getSyncthingHostBridge();
  if (!host) {
    throw new Error('Syncthing desktop host bridge is unavailable.');
  }
  return host.applyIgnores(folderId, ignoreLines);
}

export async function openSyncthingHomeDirectory(): Promise<boolean> {
  const host = getSyncthingHostBridge();
  if (!host) {
    return false;
  }
  return host.openHomeDir();
}
