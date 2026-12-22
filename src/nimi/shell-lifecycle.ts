import type {
  NimiAppScope,
  NimiAppSessionSnapshot,
  NimiScopeChangeReason,
} from '@nimiplatform/app-shell';

export interface NimiScopeChangeDetail {
  readonly scope: NimiAppScope | null;
  readonly viewKey?: string | null;
  readonly retained?: boolean;
  readonly reason?: NimiScopeChangeReason | string;
  readonly reasonCode?: string;
}

export interface NimiRevokedDetail {
  readonly reasonCode?: string;
}

export type SyncthingScopeLifecyclePhase =
  | 'idle'
  | 'connected'
  | 'disconnected'
  | 'signed-out'
  | 'revoked';

export interface SyncthingScopeLifecycleState {
  readonly phase: SyncthingScopeLifecyclePhase;
  readonly scope: NimiAppScope | null;
  readonly viewKey: string | null;
  readonly revocationLatched: boolean;
}

export interface SyncthingScopeLifecycleHandlers {
  readonly onConnected?: (detail: NimiScopeChangeDetail) => void;
  readonly onTransientDisconnect?: (detail: NimiScopeChangeDetail) => void;
  readonly onSignedOut?: (detail: NimiScopeChangeDetail) => void;
  readonly onAccountRevoked?: (detail: NimiScopeChangeDetail) => void;
}

export interface SyncthingScopeLifecycleController {
  readonly getState: () => SyncthingScopeLifecycleState;
  readonly destroy: () => void;
}

/** Read the initial authorization without replaying any work. */
export function createSyncthingScopeLifecycleController(
  shellElement: EventTarget | null,
  handlers: SyncthingScopeLifecycleHandlers = {},
): SyncthingScopeLifecycleController {
  let state: SyncthingScopeLifecycleState = {
    phase: 'idle', scope: null, viewKey: null, revocationLatched: false,
  };
  const getState = () => state;
  if (!shellElement) return { getState, destroy: () => undefined };
  const shell = shellElement as EventTarget & { readonly snapshot?: NimiAppSessionSnapshot };

  const revoke = (notify: boolean, reasonCode?: string) => {
    if (state.phase === 'revoked') return;
    state = { phase: 'revoked', scope: null, viewKey: null, revocationLatched: true };
    if (notify) handlers.onAccountRevoked?.({
      scope: null, viewKey: null, retained: false, reason: 'revoked',
      ...(reasonCode ? { reasonCode } : {}),
    });
  };

  const sync = (notify: boolean) => {
    const snapshot = shell.snapshot;
    if (!snapshot) return;
    if (snapshot.revoked) {
      revoke(notify, snapshot.issue?.reasonCode);
      return;
    }
    const { view, identity, runtime } = snapshot;
    const prior = state;
    const scope = view?.scope ?? null;
    const viewKey = view?.viewKey ?? null;
    const phase = scope ? 'connected' : identity.status === 'signed-out' ? 'signed-out' : 'disconnected';
    if (prior.phase === phase && prior.scope === scope && prior.viewKey === viewKey) return;
    state = { phase, scope, viewKey, revocationLatched: false };
    if (!notify) return;

    if (scope) {
      handlers.onConnected?.({ scope, viewKey, retained: viewKey === prior.viewKey, reason: 'connected' });
    } else if (phase === 'signed-out') {
      handlers.onSignedOut?.({ scope, viewKey, retained: false, reason: 'signed-out' });
    } else if (prior.phase === 'connected') {
      const retained = viewKey !== null && prior.viewKey === viewKey;
      const reason = retained ? 'transient-disconnect'
        : runtime.status === 'disconnected' && runtime.reason ? runtime.reason : 'session-changed';
      handlers.onTransientDisconnect?.({ scope, viewKey, retained, reason });
    }
  };

  const onChange = () => sync(true);
  const onRevoked = (event: Event) => revoke(true, (event as CustomEvent<NimiRevokedDetail>).detail?.reasonCode);
  shell.addEventListener('nimi:ready', onChange);
  shell.addEventListener('nimi:state-change', onChange);
  shell.addEventListener('nimi:scope-change', onChange);
  shell.addEventListener('nimi:revoked', onRevoked);
  sync(false);
  return {
    getState,
    destroy() {
      shell.removeEventListener('nimi:ready', onChange);
      shell.removeEventListener('nimi:state-change', onChange);
      shell.removeEventListener('nimi:scope-change', onChange);
      shell.removeEventListener('nimi:revoked', onRevoked);
    },
  };
}

/** Disconnecting a PC does not retire local ignore drafts. */
export function attachSyncthingScopeLifecycle(
  shellElement: EventTarget | null,
  handlers: SyncthingScopeLifecycleHandlers,
): () => void {
  return createSyncthingScopeLifecycleController(shellElement, handlers).destroy;
}
