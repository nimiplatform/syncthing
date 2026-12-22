import type {
  NimiAppScope,
  NimiAppSessionSnapshot,
  NimiScopeChangeReason,
} from '@nimiplatform/app-shell';

/**
 * All 6 canonical revocation / pause reason codes defined by `@nimiplatform/app-shell@0.27.0`.
 */
export const NIMI_REVOCATION_REASON_CODES: ReadonlySet<string> = new Set([
  'RUNTIME_CLIENT_SOURCE_PAUSED',
  'RUNTIME_CLIENT_NOT_ADMITTED',
  'SOURCE_NOT_ALLOWED',
  'RUNTIME_CLIENT_CONTEXT_INVALID',
  'PRIMARY_RUNTIME_BINDING_CHANGED',
  'RUNTIME_CLIENT_SOURCE_CHANGED',
]);

export function isNimiRevocationReasonCode(reasonCode: string | null | undefined): boolean {
  return typeof reasonCode === 'string' && NIMI_REVOCATION_REASON_CODES.has(reasonCode);
}

export interface NimiScopeChangeDetail {
  readonly scope: NimiAppScope | null;
  readonly viewKey?: string | null;
  readonly retained?: boolean;
  readonly reason?: NimiScopeChangeReason | string;
  readonly reasonCode?: string;
}

export interface NimiStateChangeDetail {
  readonly snapshot?: NimiAppSessionSnapshot | null;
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

type ShellEventSource = EventTarget & {
  readonly snapshot?: NimiAppSessionSnapshot | null;
  readonly scope?: NimiAppScope | null;
};

/**
 * Unified `viewKey` precedence for `@nimiplatform/app-shell@0.27.0`:
 * `ev.detail.viewKey ?? snapshot?.webView?.viewKey ?? scope?.viewKey ?? null`.
 * Never compares `scope.viewKey` (`connection-*`) against `webView.viewKey` or `identity.viewKey`.
 */
export function resolveUnifiedNimiViewKey(input: {
  readonly detailViewKey?: string | null;
  readonly snapshot?: NimiAppSessionSnapshot | null;
  readonly scope?: { readonly viewKey?: string | null } | null;
}): string | null {
  return input.detailViewKey
    ?? input.snapshot?.webView?.viewKey
    ?? input.scope?.viewKey
    ?? null;
}

function readSnapshotScope(snapshot: NimiAppSessionSnapshot | null | undefined): NimiAppScope | null {
  if (!snapshot) {
    return null;
  }
  return snapshot.runtime.status === 'connected'
    ? snapshot.runtime.scope
    : (snapshot.webView?.scope ?? null);
}

function hasSnapshotRevocation(snapshot: NimiAppSessionSnapshot | null | undefined): boolean {
  if (!snapshot) {
    return false;
  }
  return snapshot.pendingRevocation === true
    || isNimiRevocationReasonCode(snapshot.issue?.reasonCode);
}

function isExplicitSignOutSnapshot(snapshot: NimiAppSessionSnapshot | null | undefined): boolean {
  if (!snapshot) {
    return false;
  }
  return snapshot.identity.status === 'signed-out'
    && snapshot.runtime.status === 'disconnected'
    && snapshot.runtime.reason === 'signed-out'
    && !snapshot.pendingRevocation
    && !isNimiRevocationReasonCode(snapshot.issue?.reasonCode);
}

function isHealthyConnectedSnapshot(snapshot: NimiAppSessionSnapshot | null | undefined): boolean {
  if (!snapshot || hasSnapshotRevocation(snapshot)) {
    return false;
  }
  return snapshot.identity.status === 'signed-in'
    && snapshot.runtime.status === 'connected'
    && !snapshot.runtime.scope.signal.aborted;
}

/**
 * Creates a `@nimiplatform/app-shell@0.27.0` lifecycle controller for Desktop native
 * renderers (`webView === null`) and standard shells:
 * - Unified `viewKey` precedence (`ev.detail.viewKey ?? snapshot?.webView?.viewKey ?? scope?.viewKey ?? null`).
 * - Revocation-first (`snapshot.pendingRevocation` + all 6 canonical `REVOCATION_REASON_CODES`).
 * - Preserves active `revocationLatched` across non-explicit `identity: signed-out`
 *   (same-tick unexpected sign-out where `runtime.reason !== 'signed-out'`).
 * - Clears `revocationLatched` ONLY on explicit `runtime.reason === 'signed-out'`
 *   (with `pendingRevocation === false` and no revocation `issue.reasonCode`) or on a
 *   newly established healthy connected scope.
 * - Keeps Desktop `webView === null` transitions consistent across `nimi:scope-change`
 *   and same-tick `nimi:state-change`.
 */
export function createSyncthingScopeLifecycleController(
  shellElement: EventTarget | null,
  handlers: SyncthingScopeLifecycleHandlers = {},
): SyncthingScopeLifecycleController {
  let phase: SyncthingScopeLifecyclePhase = 'idle';
  let activeScope: NimiAppScope | null = null;
  let activeViewKey: string | null = null;
  let revocationLatched = false;
  let hadSignedInSession = false;

  const getState = (): SyncthingScopeLifecycleState => ({
    phase,
    scope: activeScope,
    viewKey: activeViewKey,
    revocationLatched,
  });

  if (!shellElement) {
    return {
      getState,
      destroy: () => undefined,
    };
  }

  const shell = shellElement as ShellEventSource;

  const latchRevocation = (reasonCode?: string, notify = true): void => {
    const wasRevoked = phase === 'revoked';
    revocationLatched = true;
    hadSignedInSession = false;
    activeScope = null;
    activeViewKey = null;
    phase = 'revoked';
    if (notify && !wasRevoked) {
      handlers.onAccountRevoked?.({
        scope: null,
        viewKey: null,
        retained: false,
        reason: 'revoked',
        ...(reasonCode ? { reasonCode } : {}),
      });
    }
  };

  const applyExplicitSignOut = (notify = true): void => {
    const wasSignedOut = phase === 'signed-out';
    revocationLatched = false;
    hadSignedInSession = false;
    activeScope = null;
    activeViewKey = null;
    phase = 'signed-out';
    if (notify && !wasSignedOut) {
      handlers.onSignedOut?.({
        scope: null,
        viewKey: null,
        retained: false,
        reason: 'signed-out',
      });
    }
  };

  const applyConnected = (
    scope: NimiAppScope,
    viewKey: string | null,
    retained: boolean,
    notify = true,
  ): void => {
    const changed = phase !== 'connected' || activeScope !== scope || activeViewKey !== viewKey;
    revocationLatched = false;
    hadSignedInSession = true;
    activeScope = scope;
    activeViewKey = viewKey;
    phase = 'connected';
    if (notify && changed) {
      handlers.onConnected?.({
        scope,
        viewKey,
        retained,
        reason: 'connected',
      });
    }
  };

  const applyDisconnected = (
    viewKey: string | null,
    retained: boolean,
    reason: NimiScopeChangeReason | string,
    notify = true,
  ): void => {
    const shouldNotify = notify && (phase === 'connected' || (phase !== 'disconnected' && phase !== 'idle'));
    activeScope = null;
    activeViewKey = viewKey;
    phase = 'disconnected';
    if (shouldNotify) {
      handlers.onTransientDisconnect?.({
        scope: null,
        viewKey,
        retained,
        reason,
      });
    }
  };

  const reconcileSnapshot = (snapshot: NimiAppSessionSnapshot, notify: boolean): void => {
    const reasonCode = snapshot.issue?.reasonCode;

    // 1. Explicit sign-out (runtime.reason === 'signed-out', pendingRevocation === false, no revocation issue)
    // is the ONLY signed-out path allowed to clear an active revocation latch.
    if (isExplicitSignOutSnapshot(snapshot)) {
      applyExplicitSignOut(notify);
      return;
    }

    // 2. Revocation-first: pendingRevocation, any of the 6 canonical REVOCATION_REASON_CODES,
    // or unexpected non-explicit sign-out (runtime.reason !== 'signed-out').
    const unexpectedSignOut = snapshot.identity.status === 'signed-out'
      && (hadSignedInSession || revocationLatched);
    if (hasSnapshotRevocation(snapshot) || unexpectedSignOut) {
      latchRevocation(reasonCode, notify);
      return;
    }

    // 3. Preserve active revocationLatched unless a brand-new healthy connected scope is established.
    if (revocationLatched) {
      if (isHealthyConnectedSnapshot(snapshot)) {
        const nextScope = readSnapshotScope(snapshot);
        if (nextScope) {
          const nextViewKey = resolveUnifiedNimiViewKey({ snapshot, scope: nextScope });
          applyConnected(nextScope, nextViewKey, Boolean(snapshot.webView), notify);
          return;
        }
      }
      activeScope = null;
      activeViewKey = null;
      phase = 'revoked';
      return;
    }

    // 4. Normal non-revoked reconciliation (Desktop webView === null consistent).
    if (snapshot.identity.status === 'signed-in') {
      hadSignedInSession = true;
    }

    const nextScope = readSnapshotScope(snapshot);
    const nextViewKey = resolveUnifiedNimiViewKey({ snapshot, scope: nextScope });

    if (nextScope && !nextScope.signal.aborted) {
      applyConnected(nextScope, nextViewKey, Boolean(snapshot.webView), notify);
      return;
    }

    if (snapshot.identity.status === 'signed-out') {
      activeScope = null;
      activeViewKey = null;
      phase = 'signed-out';
      return;
    }

    const disconnectReason: NimiScopeChangeReason =
      snapshot.runtime.status === 'disconnected' && snapshot.runtime.reason === 'manual-disconnect'
        ? 'manual-disconnect'
        : snapshot.webView
          ? 'transient-disconnect'
          : 'session-changed';

    if (phase === 'connected') {
      applyDisconnected(nextViewKey, Boolean(snapshot.webView), disconnectReason, notify);
    } else if (phase === 'idle') {
      activeScope = null;
      activeViewKey = nextViewKey;
      phase = 'disconnected';
    } else {
      // Same-tick consistency when nimi:scope-change already transitioned to disconnected on Desktop (webView === null).
      activeScope = null;
      activeViewKey = nextViewKey;
    }
  };

  // Hydrate initial passive state from shell.snapshot (or shell.scope) without firing spurious transition callbacks.
  if (shell.snapshot) {
    reconcileSnapshot(shell.snapshot, false);
  } else if (shell.scope && !shell.scope.signal.aborted) {
    const initialViewKey = resolveUnifiedNimiViewKey({ scope: shell.scope });
    applyConnected(shell.scope, initialViewKey, false, false);
  }

  const handleRevoked = (event: Event): void => {
    const detail = (event as CustomEvent<NimiRevokedDetail>).detail;
    latchRevocation(detail?.reasonCode, true);
  };

  const handleScopeChange = (event: Event): void => {
    const detail = (event as CustomEvent<NimiScopeChangeDetail>).detail;
    if (!detail) return;

    const snapshot = shell.snapshot ?? null;

    // Revocation-first checks on both detail and current snapshot.
    if (detail.reason === 'revoked' || hasSnapshotRevocation(snapshot)) {
      latchRevocation(detail.reasonCode ?? snapshot?.issue?.reasonCode, true);
      return;
    }

    // Check explicit sign-out clearing condition.
    if (isExplicitSignOutSnapshot(snapshot)) {
      applyExplicitSignOut(true);
      return;
    }

    // Preserve active revocationLatched on non-explicit signed-out or disconnected scope changes.
    if (revocationLatched) {
      const canRecover = Boolean(detail.scope && !detail.scope.signal.aborted)
        && (!snapshot || isHealthyConnectedSnapshot(snapshot));
      if (!canRecover) {
        activeScope = null;
        activeViewKey = null;
        phase = 'revoked';
        return;
      }
    }

    if (detail.scope && !detail.scope.signal.aborted) {
      const nextViewKey = resolveUnifiedNimiViewKey({
        detailViewKey: detail.viewKey,
        snapshot,
        scope: detail.scope,
      });
      applyConnected(detail.scope, nextViewKey, Boolean(detail.retained), true);
      return;
    }

    if (detail.reason === 'signed-out' && detail.retained === false) {
      // If snapshot proves non-explicit signed-out after a signed-in session, treat as unexpected revocation.
      if (snapshot && snapshot.identity.status === 'signed-out' && hadSignedInSession) {
        latchRevocation(snapshot.issue?.reasonCode, true);
        return;
      }
      applyExplicitSignOut(true);
      return;
    }

    const nextViewKey = resolveUnifiedNimiViewKey({
      detailViewKey: detail.viewKey,
      snapshot,
      scope: null,
    });
    const wasConnectedOrIdle = phase === 'connected' || phase === 'idle';
    activeScope = null;
    activeViewKey = nextViewKey;
    phase = 'disconnected';
    if (wasConnectedOrIdle) {
      handlers.onTransientDisconnect?.({
        scope: null,
        viewKey: nextViewKey,
        retained: Boolean(detail.retained),
        reason: detail.reason ?? (snapshot?.webView ? 'transient-disconnect' : 'session-changed'),
      });
    }
  };

  const handleStateChange = (event: Event): void => {
    const detail = (event as CustomEvent<NimiStateChangeDetail>).detail;
    if (!detail?.snapshot) return;
    reconcileSnapshot(detail.snapshot, true);
  };

  shell.addEventListener('nimi:revoked', handleRevoked);
  shell.addEventListener('nimi:scope-change', handleScopeChange);
  shell.addEventListener('nimi:state-change', handleStateChange);

  return {
    getState,
    destroy: () => {
      shell.removeEventListener('nimi:revoked', handleRevoked);
      shell.removeEventListener('nimi:scope-change', handleScopeChange);
      shell.removeEventListener('nimi:state-change', handleStateChange);
    },
  };
}

/**
 * Attaches passive lifecycle handling to `<nimi-shell>`.
 * Transient disconnects preserve local `.stignore` drafts and diagnostics output;
 * revocation latches fail-closed and only explicit sign-out (`runtime.reason === 'signed-out'`)
 * or clean re-authentication clears the latch.
 */
export function attachSyncthingScopeLifecycle(
  shellElement: EventTarget | null,
  handlers: SyncthingScopeLifecycleHandlers,
): () => void {
  const controller = createSyncthingScopeLifecycleController(shellElement, handlers);
  return () => controller.destroy();
}
