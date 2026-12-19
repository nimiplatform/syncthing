import { describe, expect, it, vi } from 'vitest';
import type { NimiAppIntegrationProvider } from '@nimiplatform/sdk/app';
import { createSeedClusterState } from '@/core/seed';
import {
  dispatchSyncthingIntegrationOperation,
  MESH_GET_HEALTH_OP,
  MESH_LIST_FOLDERS_OP,
  selectMeshFolders,
  selectMeshHealth,
  serveSyncthingMeshIntegrationScope,
  SYNCTHING_INTEGRATION_ID,
  SYNCTHING_INTEGRATION_OPERATIONS,
} from './mesh-provider';
import {
  attachPassiveNimiLifecycle,
  registerActiveNimiOperation,
} from './runtime';

describe('Syncthing Nimi v2 integration provider (io.github.nimiplatform.syncthing.mesh.v1)', () => {
  it('declares read-only operations with retryPolicy none and supportsCancel false', () => {
    expect(SYNCTHING_INTEGRATION_ID).toBe('io.github.nimiplatform.syncthing.mesh.v1');
    expect(SYNCTHING_INTEGRATION_OPERATIONS).toHaveLength(2);
    for (const op of SYNCTHING_INTEGRATION_OPERATIONS) {
      expect(op.effect).toBe('read');
      expect(op.retryPolicy).toBe('none');
      expect(op.supportsCancel).toBe(false);
    }
  });

  it('computes mesh.get_health and mesh.list_folders accurately', () => {
    const seed = createSeedClusterState();
    const health = selectMeshHealth(seed);
    expect(health.localDeviceName).toBe('Desktop Workstation');
    expect(health.connectedPeerCount).toBe(3);
    expect(health.totalPeerCount).toBe(3);
    expect(health.totalFolderCount).toBe(4);
    expect(health.unresolvedConflictCount).toBe(3);
    expect(health.healthStatus).toBe('degraded');
    expect(health.activeIgnoreRuleCount).toBeGreaterThan(20);

    // Resolving all conflicts & syncing folders yields healthy status
    const cleanState = {
      ...seed,
      conflicts: seed.conflicts.map((c) => ({ ...c, resolved: true })),
      folders: seed.folders.map((f) => ({ ...f, state: 'idle' as const })),
    };
    expect(selectMeshHealth(cleanState).healthStatus).toBe('healthy');

    // Pausing all folders yields paused status
    const pausedState = {
      ...cleanState,
      folders: cleanState.folders.map((f) => ({ ...f, paused: true })),
    };
    expect(selectMeshHealth(pausedState).healthStatus).toBe('paused');

    const allFolders = selectMeshFolders(seed);
    expect(allFolders.totalFolders).toBe(4);
    const receiveOnly = selectMeshFolders(seed, { folderType: 'receiveonly' });
    expect(receiveOnly.totalFolders).toBe(1);
    expect(receiveOnly.folders[0]?.id).toBe('family-photos');
  });

  it('dispatches valid operations and fails closed on invalid inputs or unknown operations', () => {
    const reader = { readClusterState: () => createSeedClusterState() };
    const health = dispatchSyncthingIntegrationOperation(reader, MESH_GET_HEALTH_OP, '{}');
    expect('healthStatus' in health).toBe(true);

    const folders = dispatchSyncthingIntegrationOperation(
      reader,
      MESH_LIST_FOLDERS_OP,
      JSON.stringify({ folderType: 'sendreceive' }),
    );
    expect('folders' in folders && folders.folders.length).toBe(3);

    expect(() =>
      dispatchSyncthingIntegrationOperation(reader, MESH_LIST_FOLDERS_OP, '{invalid'),
    ).toThrow('SYNCTHING_INVALID_INPUT');

    expect(() =>
      dispatchSyncthingIntegrationOperation(reader, 'mesh.delete_all', '{}'),
    ).toThrow('SYNCTHING_UNSUPPORTED_OPERATION');
  });

  it('registers, polls, completes calls, and unregisters on abort', async () => {
    const seed = createSeedClusterState();
    const controller = new AbortController();
    let pollCount = 0;

    const provider: NimiAppIntegrationProvider = {
      registerProvider: vi.fn(async () => ({
        targetRef: 'target-mesh-1',
        integrationId: SYNCTHING_INTEGRATION_ID,
      })) as unknown as NimiAppIntegrationProvider['registerProvider'],
      pollProvider: vi.fn(async () => {
        pollCount += 1;
        if (pollCount === 1) {
          return {
            calls: [
              {
                callId: 'call-1',
                targetRef: 'target-mesh-1',
                operation: MESH_GET_HEALTH_OP,
                inputJson: '{}',
              },
            ],
          };
        }
        controller.abort();
        return { calls: [] };
      }) as unknown as NimiAppIntegrationProvider['pollProvider'],
      completeProvider: vi.fn(async () => undefined) as unknown as NimiAppIntegrationProvider['completeProvider'],
      unregisterProvider: vi.fn(async () => undefined) as unknown as NimiAppIntegrationProvider['unregisterProvider'],
    };

    await serveSyncthingMeshIntegrationScope(
      provider,
      { readClusterState: () => seed },
      controller.signal,
    );

    expect(provider.registerProvider).toHaveBeenCalledTimes(1);
    expect(provider.completeProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        callId: 'call-1',
        errorCode: '',
      }),
    );
    expect(provider.unregisterProvider).toHaveBeenCalledWith({
      targetRef: 'target-mesh-1',
    });
  });

  it('retains local workspace across transient nimi:scope-change({ scope: null, retained: true })', () => {
    const shellEl = document.createElement('div');
    const onTransient = vi.fn();
    const onCleared = vi.fn();
    const cancelOp = vi.fn();

    registerActiveNimiOperation(cancelOp);
    const detach = attachPassiveNimiLifecycle({
      shell: shellEl as never,
      onTransientDisconnect: onTransient,
      onAccountSessionCleared: onCleared,
    });

    shellEl.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: { scope: null, retained: true, reason: 'transient-disconnect' },
      }),
    );

    expect(cancelOp).toHaveBeenCalledTimes(1);
    expect(onTransient).toHaveBeenCalledTimes(1);
    expect(onCleared).not.toHaveBeenCalled();

    detach();
  });
});
