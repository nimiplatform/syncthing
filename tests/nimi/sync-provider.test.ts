import { describe, expect, it, vi } from 'vitest';
import {
  serveSyncthingIntegrationScope,
  SYNCTHING_SYNC_DISPLAY_NAME,
  SYNCTHING_SYNC_INTEGRATION_ID,
  SYNCTHING_SYNC_OPERATIONS,
} from '../../src/nimi/sync-provider.js';

describe('Syncthing Nimi Integration provider (io.github.nimiplatform.syncthing.sync.v1)', () => {
  it('declares sync.list_folders, sync.folder_status, and sync.trigger_rescan operations', () => {
    expect(SYNCTHING_SYNC_INTEGRATION_ID).toBe('io.github.nimiplatform.syncthing.sync.v1');
    expect(SYNCTHING_SYNC_OPERATIONS.map((op) => op.name)).toEqual([
      'sync.list_folders',
      'sync.folder_status',
      'sync.trigger_rescan',
    ]);
    expect(SYNCTHING_SYNC_OPERATIONS[0]?.effect).toBe('read');
    expect(SYNCTHING_SYNC_OPERATIONS[1]?.effect).toBe('read');
    expect(SYNCTHING_SYNC_OPERATIONS[2]?.effect).toBe('write');
  });

  it('registers, dispatches calls, maps SYNCTHING_* error codes, and unregisters cleanly on abort', async () => {
    const controller = new AbortController();
    let pollCount = 0;

    const provider = {
      registerProvider: vi.fn().mockResolvedValue({ targetRef: 'target-syncthing-1' }),
      pollProvider: vi.fn().mockImplementation(async () => {
        pollCount += 1;
        if (pollCount === 1) {
          return {
            calls: [
              {
                callId: 'call-1',
                targetRef: 'target-syncthing-1',
                operation: 'sync.list_folders',
                inputJson: '{}',
              },
              {
                callId: 'call-2',
                targetRef: 'target-syncthing-1',
                operation: 'sync.folder_status',
                inputJson: JSON.stringify({ folderId: 'missing' }),
              },
            ],
          };
        }
        controller.abort();
        return { calls: [] };
      }),
      completeProvider: vi.fn().mockResolvedValue(undefined),
      unregisterProvider: vi.fn().mockResolvedValue(undefined),
    };

    const executor = vi.fn().mockImplementation(async (operation: string) => {
      if (operation === 'sync.list_folders') {
        return { deviceId: 'DEV-123', version: 'v2.2.0', folders: [] };
      }
      throw new Error('SYNCTHING_FOLDER_NOT_FOUND');
    });

    await serveSyncthingIntegrationScope(provider as never, executor, controller.signal);

    expect(provider.registerProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        integrationId: SYNCTHING_SYNC_INTEGRATION_ID,
        displayName: SYNCTHING_SYNC_DISPLAY_NAME,
      }),
    );

    expect(provider.completeProvider).toHaveBeenNthCalledWith(1, {
      callId: 'call-1',
      resultJson: JSON.stringify({ deviceId: 'DEV-123', version: 'v2.2.0', folders: [] }),
      errorCode: '',
    });
    expect(provider.completeProvider).toHaveBeenNthCalledWith(2, {
      callId: 'call-2',
      resultJson: '',
      errorCode: 'SYNCTHING_FOLDER_NOT_FOUND',
    });
    expect(provider.unregisterProvider).toHaveBeenCalledWith({ targetRef: 'target-syncthing-1' });
  });
});
