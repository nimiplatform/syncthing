import {
  getNimiShell,
  waitForNimiShell,
  type NimiAppScope,
  type NimiShellElement,
} from '@nimiplatform/app-shell';
import {
  getLocalIntegrationProvider,
  type NimiAppIntegrationProvider,
  type NimiIntegrationProviderOperation,
} from '@nimiplatform/sdk/app';
import {
  createSyncthingScopeLifecycleController,
  type SyncthingScopeLifecycleController,
} from './shell-lifecycle.js';
import { getSyncthingHostBridge } from './syncthing-api.js';

export const SYNCTHING_SYNC_INTEGRATION_ID = 'io.github.nimiplatform.syncthing.sync.v1';
export const SYNCTHING_SYNC_DISPLAY_NAME = 'Syncthing · Folder Sync';

const LIST_FOLDERS_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {},
});

const LIST_FOLDERS_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    deviceId: { type: 'string' },
    version: { type: 'string' },
    folders: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          label: { type: 'string' },
          path: { type: 'string' },
          type: { type: 'string' },
          paused: { type: 'boolean' },
          state: { type: 'string' },
          error: { type: 'string' },
          globalFiles: { type: 'number' },
          globalBytes: { type: 'number' },
          localFiles: { type: 'number' },
          localBytes: { type: 'number' },
          inSyncFiles: { type: 'number' },
          inSyncBytes: { type: 'number' },
          needFiles: { type: 'number' },
          needBytes: { type: 'number' },
          errors: { type: 'number' },
          pullErrors: { type: 'number' },
          sharedDeviceCount: { type: 'number' },
        },
        required: ['id', 'label', 'path', 'type', 'paused', 'state'],
      },
    },
  },
  required: ['deviceId', 'version', 'folders'],
});

const FOLDER_STATUS_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    folderId: { type: 'string', minLength: 1, maxLength: 256 },
  },
  required: ['folderId'],
});

const FOLDER_STATUS_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    deviceId: { type: 'string' },
    folderId: { type: 'string' },
    label: { type: 'string' },
    path: { type: 'string' },
    type: { type: 'string' },
    paused: { type: 'boolean' },
    state: { type: 'string' },
    stateChanged: { type: 'string' },
    error: { type: 'string' },
    globalFiles: { type: 'number' },
    globalBytes: { type: 'number' },
    localFiles: { type: 'number' },
    localBytes: { type: 'number' },
    inSyncFiles: { type: 'number' },
    inSyncBytes: { type: 'number' },
    needFiles: { type: 'number' },
    needBytes: { type: 'number' },
    errors: { type: 'number' },
    pullErrors: { type: 'number' },
    sequence: { type: 'number' },
    ignorePatternCount: { type: 'number' },
  },
  required: ['deviceId', 'folderId', 'label', 'path', 'type', 'paused', 'state'],
});

const TRIGGER_RESCAN_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    folderId: { type: 'string', minLength: 1, maxLength: 256 },
    sub: { type: 'string', minLength: 1, maxLength: 512 },
  },
});

const TRIGGER_RESCAN_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean' },
    scope: { type: 'string', enum: ['folder', 'all'] },
    folderId: { type: ['string', 'null'] },
    sub: { type: ['string', 'null'] },
  },
  required: ['ok', 'scope', 'folderId', 'sub'],
});

export const SYNCTHING_SYNC_OPERATIONS: readonly NimiIntegrationProviderOperation[] = Object.freeze([
  {
    name: 'sync.list_folders',
    displayName: 'List configured Syncthing folders',
    description: 'Return the local Syncthing device identity, daemon version, and live sync status for all configured folders.',
    inputSchemaJson: LIST_FOLDERS_INPUT_SCHEMA,
    outputSchemaJson: LIST_FOLDERS_OUTPUT_SCHEMA,
    effect: 'read',
    supportsCancel: false,
    retryPolicy: 'none',
  },
  {
    name: 'sync.folder_status',
    displayName: 'Inspect Syncthing folder sync status',
    description: 'Query live /rest/db/status and active .stignore pattern count for a single configured Syncthing folder.',
    inputSchemaJson: FOLDER_STATUS_INPUT_SCHEMA,
    outputSchemaJson: FOLDER_STATUS_OUTPUT_SCHEMA,
    effect: 'read',
    supportsCancel: false,
    retryPolicy: 'none',
  },
  {
    name: 'sync.trigger_rescan',
    displayName: 'Trigger Syncthing folder rescan',
    description: 'Trigger a live /rest/db/scan rescan on all folders or a specific configured folder and optional subpath.',
    inputSchemaJson: TRIGGER_RESCAN_INPUT_SCHEMA,
    outputSchemaJson: TRIGGER_RESCAN_OUTPUT_SCHEMA,
    effect: 'write',
    supportsCancel: false,
    retryPolicy: 'none',
  },
]);

export type SyncOperationExecutor = (
  operation: string,
  inputJson: string,
) => Promise<unknown>;

async function defaultExecutor(operation: string, inputJson: string): Promise<unknown> {
  const host = getSyncthingHostBridge();
  if (!host) {
    throw new Error('SYNCTHING_HOST_UNAVAILABLE');
  }
  return host.invokeSyncOperation(operation, inputJson);
}

export async function serveSyncthingIntegrationScope(
  provider: NimiAppIntegrationProvider,
  executor: SyncOperationExecutor,
  signal: AbortSignal,
): Promise<void> {
  const target = await provider.registerProvider({
    integrationId: SYNCTHING_SYNC_INTEGRATION_ID,
    displayName: SYNCTHING_SYNC_DISPLAY_NAME,
    skill: 'Inspect live Syncthing folder sync state, query individual folder database metrics via /rest/db/status, and trigger safe folder rescans via /rest/db/scan.',
    operations: [...SYNCTHING_SYNC_OPERATIONS],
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
          const payload = await executor(call.operation, call.inputJson);
          resultJson = JSON.stringify(payload);
        } catch (cause) {
          resultJson = '';
          const message = cause instanceof Error ? cause.message : '';
          const codeMatch = message.match(/SYNCTHING_[A-Z_]+/u);
          errorCode = codeMatch ? codeMatch[0] : 'SYNCTHING_OPERATION_FAILED';
        }
        if (!signal.aborted) {
          await provider.completeProvider({
            callId: call.callId,
            resultJson,
            errorCode,
          }).catch(() => undefined);
        }
      }
    }
  } finally {
    await provider.unregisterProvider({ targetRef: target.targetRef }).catch(() => undefined);
  }
}

/**
 * Passively attaches to `<nimi-shell>` and registers Syncthing as a local
 * `integration.provide` provider whenever the Runtime scope is connected.
 * Never opens Nimi Center or interrupts local Syncthing operations.
 */
export function attachSyncthingIntegrationProvider(
  options: {
    readonly shell?: NimiShellElement | null;
    readonly executor?: SyncOperationExecutor;
  } = {},
): () => void {
  const executor = options.executor ?? defaultExecutor;

  let disposed = false;
  let activeController: AbortController | null = null;
  let activeScopeRef: NimiAppScope | null = null;
  let boundShell: NimiShellElement | null = null;
  let lifecycle: SyncthingScopeLifecycleController | null = null;

  const stopCurrent = (): void => {
    activeController?.abort();
    activeController = null;
    activeScopeRef = null;
  };

  const startForScope = (scope: NimiAppScope | null | undefined): void => {
    if (disposed) return;
    if (lifecycle?.getState().revocationLatched) {
      stopCurrent();
      return;
    }
    if (!scope || scope.signal.aborted) {
      stopCurrent();
      return;
    }
    if (activeScopeRef === scope) return;
    stopCurrent();

    const provider = getLocalIntegrationProvider(scope.client);
    if (!provider) return;

    const controller = new AbortController();
    activeController = controller;
    activeScopeRef = scope;

    const onScopeAbort = () => controller.abort();
    scope.signal.addEventListener('abort', onScopeAbort, { once: true });

    void serveSyncthingIntegrationScope(provider, executor, controller.signal)
      .catch(() => {
        // Provider unavailable or integration.provide not active on this session.
      })
      .finally(() => {
        scope.signal.removeEventListener('abort', onScopeAbort);
        if (activeController === controller) {
          activeController = null;
          activeScopeRef = null;
        }
      });
  };

  const bind = (shell: NimiShellElement): void => {
    if (disposed || boundShell === shell) return;
    boundShell = shell;
    lifecycle = createSyncthingScopeLifecycleController(shell, {
      onConnected: (detail) => {
        startForScope(detail.scope);
      },
      onTransientDisconnect: () => {
        stopCurrent();
      },
      onSignedOut: () => {
        stopCurrent();
      },
      onAccountRevoked: () => {
        stopCurrent();
      },
    });
    const initial = lifecycle.getState();
    startForScope(initial.phase === 'connected' && !initial.revocationLatched ? initial.scope : null);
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
    lifecycle?.destroy();
    lifecycle = null;
    boundShell = null;
  };
}
