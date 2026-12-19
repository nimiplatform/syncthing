export type FolderType = 'sendreceive' | 'sendonly' | 'receiveonly' | 'receiveencrypted';

export type FolderSyncState = 'idle' | 'syncing' | 'scanning' | 'paused' | 'out-of-sync';

export type VersioningType = 'none' | 'simple' | 'staggered' | 'trashcan';

export type TransportProtocol = 'quic-lan' | 'tcp-lan' | 'quic-wan' | 'tcp-wan' | 'relay';

export type DeviceStatus = 'connected' | 'syncing' | 'paused' | 'disconnected';

export type DeviceCompression = 'metadata' | 'always' | 'never';

export interface SyncDevice {
  readonly id: string;
  readonly shortId: string;
  readonly name: string;
  readonly role: 'local' | 'remote';
  readonly addresses: readonly string[];
  readonly compression: DeviceCompression;
  readonly introducer: boolean;
  readonly paused: boolean;
  readonly status: DeviceStatus;
  readonly transport: TransportProtocol;
  readonly tlsVersion: 'TLS 1.3';
  readonly addressLabel: string;
  readonly latencyMs: number;
  readonly downRateKbps: number;
  readonly upRateKbps: number;
  readonly maxSendKbps: number;
  readonly maxRecvKbps: number;
  readonly lastSeen: string;
  readonly platform: string;
}

export interface SyncFolder {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly type: FolderType;
  readonly state: FolderSyncState;
  readonly paused: boolean;
  readonly rescanIntervalS: number;
  readonly fsWatcherEnabled: boolean;
  readonly versioning: VersioningType;
  readonly sharedWith: readonly string[];
  readonly globalFiles: number;
  readonly localFiles: number;
  readonly globalBytes: number;
  readonly localBytes: number;
  readonly syncPercent: number;
  readonly lastScan: string;
  readonly stignore: string;
  readonly samplePaths: readonly string[];
}

export type ConflictResolution = 'local' | 'remote' | 'merged';

export interface SyncConflict {
  readonly id: string;
  readonly folderId: string;
  readonly folderLabel: string;
  readonly originalPath: string;
  readonly conflictFilename: string;
  readonly sourceDeviceId: string;
  readonly sourceDeviceName: string;
  readonly sourceShortId: string;
  readonly detectedAt: string;
  readonly localModifiedAt: string;
  readonly remoteModifiedAt: string;
  readonly localContent: string;
  readonly remoteContent: string;
  readonly resolved: boolean;
  readonly resolution?: ConflictResolution;
  readonly resolvedContent?: string;
  readonly resolvedAt?: string;
}

export interface SyncthingClusterState {
  readonly version: number;
  readonly localDeviceId: string;
  readonly devices: readonly SyncDevice[];
  readonly folders: readonly SyncFolder[];
  readonly conflicts: readonly SyncConflict[];
  readonly activeFolderId: string;
  readonly updatedAt: string;
}

export type WorkspaceTab = 'mesh' | 'ignore' | 'conflicts';
