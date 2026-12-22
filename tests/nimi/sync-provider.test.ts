import { describe, expect, it, vi } from 'vitest';
import type { NimiAppScope, NimiAppSessionSnapshot, NimiShellElement } from '@nimiplatform/app-shell';
import {
  attachSyncthingIntegrationProvider,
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

  it('stops integration provider on revocation snapshot and keeps it latched across non-explicit signed-out', async () => {
    const unregisterProvider = vi.fn().mockResolvedValue(undefined);
    const registerProvider = vi.fn().mockResolvedValue({ targetRef: 'target-rev-1' });
    let resolvePoll!: (value: { calls: [] }) => void;
    const pollProvider = vi.fn().mockImplementation(
      () => new Promise<{ calls: [] }>((resolve) => { resolvePoll = resolve; }),
    );

    const providerClient = {
      auth: {},
      integration: {
        registerProvider,
        pollProvider,
        completeProvider: vi.fn().mockResolvedValue(undefined),
        unregisterProvider,
      },
    };
    const scopeAbort = new AbortController();
    const scope1: NimiAppScope = {
      client: providerClient as unknown as NimiAppScope['client'],
      features: { modelSettings: true } as NimiAppScope['features'],
      signal: scopeAbort.signal,
      viewKey: 'connection-1',
    };

    const identityAbort = new AbortController();
    const initialSnap: NimiAppSessionSnapshot = {
      webView: null,
      pendingRevocation: false,
      identity: {
        status: 'signed-in',
        user: { displayName: 'Alice' },
        viewKey: 'identity-1',
        signal: identityAbort.signal,
      },
      runtime: { status: 'connected', scope: scope1 },
      busy: 'none',
      issue: null,
      revoked: false,
      view: { viewKey: scope1.viewKey, scope: scope1 },
    };

    const shellTarget = Object.assign(new EventTarget(), {
      snapshot: initialSnap,
      scope: scope1 as NimiAppScope | null,
    });

    const detach = attachSyncthingIntegrationProvider({
      shell: shellTarget as unknown as NimiShellElement,
      executor: vi.fn().mockResolvedValue({}),
    });

    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(registerProvider).toHaveBeenCalledTimes(1);

    // A state-change alone must close the private provider.
    const revokedSnap: NimiAppSessionSnapshot = {
      ...initialSnap,
      revoked: true,
      view: null,
      runtime: { status: 'unavailable' },
    };
    shellTarget.snapshot = revokedSnap;
    shellTarget.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: revokedSnap } }));
    resolvePoll({ calls: [] });
    await new Promise((resolve) => setTimeout(resolve, 15));

    expect(unregisterProvider).toHaveBeenCalledWith({ targetRef: 'target-rev-1' });

    // Non-explicit signed-out MUST preserve revocation latch and never re-register.
    const unexpectedSignedOut: NimiAppSessionSnapshot = {
      webView: null,
      pendingRevocation: false,
      identity: { status: 'signed-out' },
      runtime: { status: 'disconnected' },
      busy: 'none',
      issue: null,
      revoked: true,
      view: null,
    };
    shellTarget.snapshot = unexpectedSignedOut;
    shellTarget.scope = null;
    shellTarget.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: unexpectedSignedOut } }));
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(registerProvider).toHaveBeenCalledTimes(1);
    detach();
  });
});
