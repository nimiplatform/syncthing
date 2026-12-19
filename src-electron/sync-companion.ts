import type { SyncthingBackend } from './backend.js';

export const SYNCTHING_SYNC_INTEGRATION_ID = 'io.github.nimiplatform.syncthing.sync.v1';
export const SYNCTHING_SYNC_DISPLAY_NAME = 'Syncthing · Folder Sync';

export interface SyncListFolderItem {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly type: string;
  readonly paused: boolean;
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
  readonly sharedDeviceCount: number;
}

export interface SyncListFoldersOutput {
  readonly deviceId: string;
  readonly version: string;
  readonly folders: readonly SyncListFolderItem[];
}

export interface SyncFolderStatusOutput {
  readonly deviceId: string;
  readonly folderId: string;
  readonly label: string;
  readonly path: string;
  readonly type: string;
  readonly paused: boolean;
  readonly state: string;
  readonly stateChanged: string;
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
  readonly sequence: number;
  readonly ignorePatternCount: number;
}

export interface SyncTriggerRescanOutput {
  readonly ok: true;
  readonly scope: 'folder' | 'all';
  readonly folderId: string | null;
  readonly sub: string | null;
}

export class SyncthingSyncCompanion {
  constructor(private readonly backend: SyncthingBackend) {}

  async listFolders(): Promise<SyncListFoldersOutput> {
    const snapshot = await this.backend.getDiagnosticsSnapshot();
    return {
      deviceId: snapshot.deviceId,
      version: snapshot.version,
      folders: snapshot.folders.map((folder) => ({
        id: folder.id,
        label: folder.label,
        path: folder.path,
        type: folder.type,
        paused: folder.paused,
        state: folder.state,
        error: folder.error,
        globalFiles: folder.globalFiles,
        globalBytes: folder.globalBytes,
        localFiles: folder.localFiles,
        localBytes: folder.localBytes,
        inSyncFiles: folder.inSyncFiles,
        inSyncBytes: folder.inSyncBytes,
        needFiles: folder.needFiles,
        needBytes: folder.needBytes,
        errors: folder.errors,
        pullErrors: folder.pullErrors,
        sharedDeviceCount: folder.sharedDeviceCount,
      })),
    };
  }

  async getFolderStatus(folderId: string): Promise<SyncFolderStatusOutput> {
    const normalizedId = folderId.trim();
    if (!normalizedId) {
      throw new Error('SYNCTHING_INVALID_INPUT');
    }

    const [status, folders] = await Promise.all([
      this.backend.getSystemStatus(),
      this.backend.getConfigFolders(),
    ]);
    const folder = folders.find((item) => item.id === normalizedId);
    if (!folder) {
      throw new Error('SYNCTHING_FOLDER_NOT_FOUND');
    }

    const [dbStatus, dbIgnores] = await Promise.all([
      folder.paused
        ? Promise.resolve({ state: 'paused' } as Awaited<ReturnType<SyncthingBackend['getDbStatus']>>)
        : this.backend.getDbStatus(normalizedId),
      this.backend.getDbIgnores(normalizedId).catch(() => ({ ignore: [] })),
    ]);

    const activeIgnoreLines = (dbIgnores.ignore ?? []).filter((line) => {
      const trimmed = line.trim();
      return trimmed.length > 0 && !trimmed.startsWith('//');
    });

    return {
      deviceId: status.myID,
      folderId: folder.id,
      label: folder.label?.trim() || folder.id,
      path: folder.path,
      type: folder.type || 'sendreceive',
      paused: folder.paused === true,
      state: dbStatus.state || (folder.paused ? 'paused' : 'unknown'),
      stateChanged: dbStatus.stateChanged || '',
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
      sequence: dbStatus.sequence ?? 0,
      ignorePatternCount: activeIgnoreLines.length,
    };
  }

  async triggerRescan(folderId?: string, sub?: string): Promise<SyncTriggerRescanOutput> {
    const normalizedFolderId = folderId?.trim() || undefined;
    const normalizedSub = sub?.trim() || undefined;

    if (normalizedSub && !normalizedFolderId) {
      throw new Error('SYNCTHING_INVALID_INPUT');
    }

    if (normalizedFolderId) {
      const folders = await this.backend.getConfigFolders();
      const exists = folders.some((item) => item.id === normalizedFolderId);
      if (!exists) {
        throw new Error('SYNCTHING_FOLDER_NOT_FOUND');
      }
    }

    await this.backend.triggerDbScan(normalizedFolderId, normalizedSub);
    return {
      ok: true,
      scope: normalizedFolderId ? 'folder' : 'all',
      folderId: normalizedFolderId ?? null,
      sub: normalizedSub ?? null,
    };
  }
}

function parseJsonObject(inputJson: string): Record<string, unknown> {
  if (!inputJson || !inputJson.trim()) {
    return {};
  }
  const parsed: unknown = JSON.parse(inputJson);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('SYNCTHING_INVALID_INPUT');
  }
  return parsed as Record<string, unknown>;
}

export async function dispatchSyncIntegrationOperation(
  companion: SyncthingSyncCompanion,
  operation: string,
  inputJson: string,
): Promise<unknown> {
  const input = parseJsonObject(inputJson);

  if (operation === 'sync.list_folders') {
    return companion.listFolders();
  }

  if (operation === 'sync.folder_status') {
    const folderId = typeof input.folderId === 'string' ? input.folderId.trim() : '';
    if (!folderId) {
      throw new Error('SYNCTHING_INVALID_INPUT');
    }
    return companion.getFolderStatus(folderId);
  }

  if (operation === 'sync.trigger_rescan') {
    const folderId = typeof input.folderId === 'string' ? input.folderId.trim() : undefined;
    const sub = typeof input.sub === 'string' ? input.sub.trim() : undefined;
    return companion.triggerRescan(folderId, sub);
  }

  throw new Error('SYNCTHING_UNSUPPORTED_OPERATION');
}
