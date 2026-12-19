import {
  getNimiShell,
  requireNimiRuntime,
  waitForNimiShell,
  type NimiAppScope,
  type NimiRequireRuntimeResult,
  type NimiShellElement,
} from '@nimiplatform/app-shell';
import type {
  NimiAppIntegrationProvider,
  NimiIntegrationProviderOperation,
} from '@nimiplatform/sdk/app';
import { countActiveStignoreRules } from '@/core/stignore';
import { loadClusterState } from '@/core/storage';
import type { FolderType, SyncthingClusterState } from '@/core/types';

export const SYNCTHING_INTEGRATION_ID = 'io.github.nimiplatform.syncthing.mesh.v1';
export const SYNCTHING_INTEGRATION_DISPLAY_NAME =
  'Syncthing · P2P Sync Mesh Health & Folders';
export const MESH_GET_HEALTH_OP = 'mesh.get_health';
export const MESH_LIST_FOLDERS_OP = 'mesh.list_folders';

export interface MeshHealthOutput {
  readonly localDeviceId: string;
  readonly localDeviceName: string;
  readonly healthStatus: 'healthy' | 'degraded' | 'paused';
  readonly connectedPeerCount: number;
  readonly totalPeerCount: number;
  readonly totalFolderCount: number;
  readonly pausedFolderCount: number;
  readonly unresolvedConflictCount: number;
  readonly activeIgnoreRuleCount: number;
  readonly aggregateDownKbps: number;
  readonly aggregateUpKbps: number;
}

export interface MeshFolderSummary {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly type: FolderType;
  readonly state: string;
  readonly paused: boolean;
  readonly syncPercent: number;
  readonly versioning: string;
  readonly sharedDeviceCount: number;
  readonly activeIgnoreRuleCount: number;
  readonly unresolvedConflictCount: number;
}

export interface MeshListFoldersOutput {
  readonly totalFolders: number;
  readonly totalActiveIgnoreRules: number;
  readonly folders: readonly MeshFolderSummary[];
}

const MESH_GET_HEALTH_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {},
});

const MESH_GET_HEALTH_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    localDeviceId: { type: 'string' },
    localDeviceName: { type: 'string' },
    healthStatus: { type: 'string', enum: ['healthy', 'degraded', 'paused'] },
    connectedPeerCount: { type: 'integer' },
    totalPeerCount: { type: 'integer' },
    totalFolderCount: { type: 'integer' },
    pausedFolderCount: { type: 'integer' },
    unresolvedConflictCount: { type: 'integer' },
    activeIgnoreRuleCount: { type: 'integer' },
    aggregateDownKbps: { type: 'number' },
    aggregateUpKbps: { type: 'number' },
  },
  required: [
    'localDeviceId',
    'localDeviceName',
    'healthStatus',
    'connectedPeerCount',
    'totalPeerCount',
    'totalFolderCount',
    'pausedFolderCount',
    'unresolvedConflictCount',
    'activeIgnoreRuleCount',
    'aggregateDownKbps',
    'aggregateUpKbps',
  ],
});

const MESH_LIST_FOLDERS_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    onlyPaused: { type: 'boolean' },
    folderType: {
      type: 'string',
      enum: ['sendreceive', 'sendonly', 'receiveonly', 'receiveencrypted'],
    },
  },
});

const MESH_LIST_FOLDERS_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    totalFolders: { type: 'integer' },
    totalActiveIgnoreRules: { type: 'integer' },
    folders: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          label: { type: 'string' },
          path: { type: 'string' },
          type: { type: 'string' },
          state: { type: 'string' },
          paused: { type: 'boolean' },
          syncPercent: { type: 'number' },
          versioning: { type: 'string' },
          sharedDeviceCount: { type: 'integer' },
          activeIgnoreRuleCount: { type: 'integer' },
          unresolvedConflictCount: { type: 'integer' },
        },
        required: [
          'id',
          'label',
          'path',
          'type',
          'state',
          'paused',
          'syncPercent',
          'versioning',
          'sharedDeviceCount',
          'activeIgnoreRuleCount',
          'unresolvedConflictCount',
        ],
      },
    },
  },
  required: ['totalFolders', 'totalActiveIgnoreRules', 'folders'],
});

export const SYNCTHING_INTEGRATION_OPERATIONS: readonly NimiIntegrationProviderOperation[] =
  Object.freeze([
    {
      name: MESH_GET_HEALTH_OP,
      displayName: 'Inspect Syncthing mesh health',
      description:
        'Returns local device ID, peer connectivity counts, folder totals, unresolved conflict counts, active .stignore rule counts, and aggregate throughput.',
      inputSchemaJson: MESH_GET_HEALTH_INPUT_SCHEMA,
      outputSchemaJson: MESH_GET_HEALTH_OUTPUT_SCHEMA,
      effect: 'read',
      supportsCancel: false,
      retryPolicy: 'none',
    },
    {
      name: MESH_LIST_FOLDERS_OP,
      displayName: 'List configured Syncthing folders',
      description:
        'Returns configured P2P sync folders with sync state, versioning mode, shared peer counts, active .stignore rule counts, and unresolved conflict counts.',
      inputSchemaJson: MESH_LIST_FOLDERS_INPUT_SCHEMA,
      outputSchemaJson: MESH_LIST_FOLDERS_OUTPUT_SCHEMA,
      effect: 'read',
      supportsCancel: false,
      retryPolicy: 'none',
    },
  ]);

export interface SyncthingClusterReader {
  readonly readClusterState: () => SyncthingClusterState;
}

export function selectMeshHealth(state: SyncthingClusterState): MeshHealthOutput {
  const localDevice =
    state.devices.find((d) => d.id === state.localDeviceId) ??
    state.devices.find((d) => d.role === 'local') ??
    state.devices[0];
  const remotePeers = state.devices.filter((d) => d.role === 'remote');
  const connectedPeerCount = remotePeers.filter(
    (d) => !d.paused && (d.status === 'connected' || d.status === 'syncing'),
  ).length;
  const pausedFolderCount = state.folders.filter((f) => f.paused).length;
  const unresolvedConflictCount = state.conflicts.filter((c) => !c.resolved).length;
  const activeIgnoreRuleCount = state.folders.reduce(
    (sum, folder) => sum + countActiveStignoreRules(folder.stignore),
    0,
  );
  const aggregateDownKbps = remotePeers.reduce(
    (sum, peer) => sum + (peer.paused ? 0 : peer.downRateKbps),
    0,
  );
  const aggregateUpKbps = remotePeers.reduce(
    (sum, peer) => sum + (peer.paused ? 0 : peer.upRateKbps),
    0,
  );

  let healthStatus: MeshHealthOutput['healthStatus'] = 'healthy';
  if (state.folders.length > 0 && pausedFolderCount === state.folders.length) {
    healthStatus = 'paused';
  } else if (
    unresolvedConflictCount > 0 ||
    connectedPeerCount < remotePeers.length ||
    state.folders.some((f) => f.state === 'out-of-sync')
  ) {
    healthStatus = 'degraded';
  }

  return {
    localDeviceId: localDevice?.id ?? state.localDeviceId,
    localDeviceName: localDevice?.name ?? 'Desktop Workstation',
    healthStatus,
    connectedPeerCount,
    totalPeerCount: remotePeers.length,
    totalFolderCount: state.folders.length,
    pausedFolderCount,
    unresolvedConflictCount,
    activeIgnoreRuleCount,
    aggregateDownKbps,
    aggregateUpKbps,
  };
}

export function selectMeshFolders(
  state: SyncthingClusterState,
  params: {
    readonly onlyPaused?: boolean;
    readonly folderType?: FolderType;
  } = {},
): MeshListFoldersOutput {
  const conflictsByFolder = new Map<string, number>();
  for (const conflict of state.conflicts) {
    if (!conflict.resolved) {
      conflictsByFolder.set(
        conflict.folderId,
        (conflictsByFolder.get(conflict.folderId) ?? 0) + 1,
      );
    }
  }

  let filtered = [...state.folders];
  if (params.onlyPaused === true) {
    filtered = filtered.filter((f) => f.paused);
  }
  if (params.folderType) {
    filtered = filtered.filter((f) => f.type === params.folderType);
  }

  let totalActiveIgnoreRules = 0;
  const folders: MeshFolderSummary[] = filtered.map((folder) => {
    const activeIgnoreRuleCount = countActiveStignoreRules(folder.stignore);
    totalActiveIgnoreRules += activeIgnoreRuleCount;
    return {
      id: folder.id,
      label: folder.label,
      path: folder.path,
      type: folder.type,
      state: folder.paused ? 'paused' : folder.state,
      paused: folder.paused,
      syncPercent: folder.syncPercent,
      versioning: folder.versioning,
      sharedDeviceCount: folder.sharedWith.length,
      activeIgnoreRuleCount,
      unresolvedConflictCount: conflictsByFolder.get(folder.id) ?? 0,
    };
  });

  return {
    totalFolders: folders.length,
    totalActiveIgnoreRules,
    folders,
  };
}

const VALID_FOLDER_TYPES = new Set<FolderType>([
  'sendreceive',
  'sendonly',
  'receiveonly',
  'receiveencrypted',
]);

export function dispatchSyncthingIntegrationOperation(
  reader: SyncthingClusterReader,
  operation: string,
  inputJson: string,
): MeshHealthOutput | MeshListFoldersOutput {
  let parsedInput: Record<string, unknown> = {};
  if (inputJson && inputJson.trim()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(inputJson);
    } catch {
      throw new Error('SYNCTHING_INVALID_INPUT');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('SYNCTHING_INVALID_INPUT');
    }
    parsedInput = parsed as Record<string, unknown>;
  }

  if (operation === MESH_GET_HEALTH_OP) {
    return selectMeshHealth(reader.readClusterState());
  }

  if (operation === MESH_LIST_FOLDERS_OP) {
    const rawType =
      typeof parsedInput.folderType === 'string'
        ? (parsedInput.folderType as FolderType)
        : undefined;
    if (rawType && !VALID_FOLDER_TYPES.has(rawType)) {
      throw new Error('SYNCTHING_INVALID_INPUT');
    }
    return selectMeshFolders(reader.readClusterState(), {
      onlyPaused:
        typeof parsedInput.onlyPaused === 'boolean' ? parsedInput.onlyPaused : undefined,
      folderType: rawType,
    });
  }

  throw new Error('SYNCTHING_UNSUPPORTED_OPERATION');
}

/**
 * Resolves the integration provider directly from `scope.client.integration`
 * without importing runtime code from `@nimiplatform/sdk`.
 */
export function resolveSyncthingIntegrationProvider(
  scope: NimiAppScope,
): NimiAppIntegrationProvider | null {
  const candidate = (
    scope.client as { integration?: Partial<NimiAppIntegrationProvider> }
  ).integration;
  if (
    candidate &&
    typeof candidate.registerProvider === 'function' &&
    typeof candidate.unregisterProvider === 'function' &&
    typeof candidate.pollProvider === 'function' &&
    typeof candidate.completeProvider === 'function'
  ) {
    return candidate as NimiAppIntegrationProvider;
  }
  return null;
}

/**
 * On-demand runtime helper for integration setup, intentionally omitting `action`.
 */
export async function requireSyncthingIntegrationRuntime(
  options: {
    readonly silent?: boolean;
    readonly signal?: AbortSignal;
  } = {},
): Promise<NimiRequireRuntimeResult> {
  return requireNimiRuntime({
    feature: 'Syncthing Mesh Health Integration',
    ...(options.silent !== undefined ? { silent: options.silent } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });
}

export async function serveSyncthingMeshIntegrationScope(
  provider: NimiAppIntegrationProvider,
  reader: SyncthingClusterReader,
  signal: AbortSignal,
): Promise<void> {
  const target = await provider.registerProvider({
    integrationId: SYNCTHING_INTEGRATION_ID,
    displayName: SYNCTHING_INTEGRATION_DISPLAY_NAME,
    skill:
      'Inspect Syncthing P2P mesh health, connected peers, unresolved sync conflicts, configured folders, and .stignore rule counts.',
    operations: [...SYNCTHING_INTEGRATION_OPERATIONS],
  });

  try {
    while (!signal.aborted) {
      let batch;
      try {
        batch = await provider.pollProvider({ waitMs: 25_000 });
      } catch {
        if (signal.aborted) break;
        await new Promise((resolve) => setTimeout(resolve, 1500));
        continue;
      }

      for (const call of batch.calls) {
        if (signal.aborted) return;
        let resultJson = '';
        let errorCode = '';
        try {
          if (call.targetRef !== target.targetRef) {
            throw new Error('SYNCTHING_TARGET_MISMATCH');
          }
          const payload = dispatchSyncthingIntegrationOperation(
            reader,
            call.operation,
            call.inputJson,
          );
          resultJson = JSON.stringify(payload);
        } catch (cause) {
          resultJson = '';
          errorCode =
            cause instanceof Error && /^SYNCTHING_[A-Z_]+$/u.test(cause.message)
              ? cause.message
              : 'SYNCTHING_OPERATION_FAILED';
        }

        if (!signal.aborted) {
          await provider
            .completeProvider({
              callId: call.callId,
              resultJson,
              errorCode,
            })
            .catch(() => undefined);
        }
      }
    }
  } finally {
    await provider
      .unregisterProvider({ targetRef: target.targetRef })
      .catch(() => undefined);
  }
}

/**
 * Passively attaches to `<nimi-shell>` and registers `io.github.nimiplatform.syncthing.mesh.v1`
 * whenever a connected Runtime scope exposes `scope.client.integration`.
 */
export function attachSyncthingMeshIntegrationProvider(
  options: {
    readonly shell?: NimiShellElement | null;
    readonly reader?: SyncthingClusterReader;
  } = {},
): () => void {
  const reader: SyncthingClusterReader = options.reader ?? {
    readClusterState: () => loadClusterState(),
  };

  let disposed = false;
  let activeController: AbortController | null = null;
  let activeScopeRef: NimiAppScope | null = null;
  let boundShell: NimiShellElement | null = null;

  const stopCurrent = (): void => {
    activeController?.abort();
    activeController = null;
    activeScopeRef = null;
  };

  const startForScope = (scope: NimiAppScope | null | undefined): void => {
    if (disposed) return;
    if (!scope || scope.signal.aborted) {
      stopCurrent();
      return;
    }
    if (activeScopeRef === scope) return;
    stopCurrent();

    const provider = resolveSyncthingIntegrationProvider(scope);
    if (!provider) return;

    const controller = new AbortController();
    activeController = controller;
    activeScopeRef = scope;

    const onScopeAbort = () => controller.abort();
    scope.signal.addEventListener('abort', onScopeAbort, { once: true });

    void serveSyncthingMeshIntegrationScope(provider, reader, controller.signal)
      .catch(() => {
        // Provider unavailable or integration.provide inactive on this session.
      })
      .finally(() => {
        scope.signal.removeEventListener('abort', onScopeAbort);
        if (activeController === controller) {
          activeController = null;
          activeScopeRef = null;
        }
      });
  };

  const onScopeChange = (event: Event): void => {
    const detail = (event as CustomEvent<{ scope?: NimiAppScope | null }>).detail;
    startForScope(detail?.scope ?? null);
  };

  const onDisconnected = (): void => {
    stopCurrent();
  };

  const onRevoked = (): void => {
    stopCurrent();
  };

  const bind = (shell: NimiShellElement): void => {
    if (disposed || boundShell === shell) return;
    boundShell = shell;
    shell.addEventListener('nimi:scope-change', onScopeChange);
    shell.addEventListener('nimi:disconnected', onDisconnected);
    shell.addEventListener('nimi:revoked', onRevoked);
    startForScope(shell.scope);
  };

  const immediate = options.shell ?? getNimiShell();
  if (immediate) {
    bind(immediate);
  } else if (typeof document !== 'undefined') {
    void waitForNimiShell({ timeoutMs: 15_000 })
      .then((shell) => bind(shell))
      .catch(() => undefined);
  }

  return () => {
    disposed = true;
    stopCurrent();
    if (boundShell) {
      boundShell.removeEventListener('nimi:scope-change', onScopeChange);
      boundShell.removeEventListener('nimi:disconnected', onDisconnected);
      boundShell.removeEventListener('nimi:revoked', onRevoked);
      boundShell = null;
    }
  };
}
