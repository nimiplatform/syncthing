import { describe, expect, it, vi } from 'vitest';
import type { NimiAppScope, NimiAppSessionSnapshot } from '@nimiplatform/app-shell';
import {
  createSyncthingScopeLifecycleController,
  NIMI_REVOCATION_REASON_CODES,
  resolveUnifiedNimiViewKey,
} from '../../src/nimi/shell-lifecycle.js';

class MockNimiShell extends EventTarget {
  snapshot: NimiAppSessionSnapshot;
  scope: NimiAppScope | null = null;

  constructor(initialSnapshot: NimiAppSessionSnapshot) {
    super();
    this.snapshot = initialSnapshot;
    this.scope = initialSnapshot.runtime.status === 'connected'
      ? initialSnapshot.runtime.scope
      : (initialSnapshot.webView?.scope ?? null);
  }

  emitSnapshot(next: NimiAppSessionSnapshot): void {
    this.snapshot = next;
    this.scope = next.runtime.status === 'connected'
      ? next.runtime.scope
      : (next.webView?.scope ?? null);
    this.dispatchEvent(new CustomEvent('nimi:state-change', { detail: { snapshot: next } }));
  }

  emitScopeChange(detail: {
    scope: NimiAppScope | null;
    viewKey: string | null;
    retained: boolean;
    reason: string;
  }): void {
    this.dispatchEvent(new CustomEvent('nimi:scope-change', { detail }));
  }

  emitRevoked(reasonCode?: string): void {
    this.dispatchEvent(new CustomEvent('nimi:revoked', { detail: { reasonCode } }));
  }
}

function makeScope(viewKey: string): NimiAppScope {
  const controller = new AbortController();
  return {
    client: {} as NimiAppScope['client'],
    features: { modelSettings: true } as NimiAppScope['features'],
    signal: controller.signal,
    viewKey,
  };
}

function makeSignedOutSnapshot(
  overrides: Partial<NimiAppSessionSnapshot> = {},
): NimiAppSessionSnapshot {
  return {
    identity: { status: 'signed-out' },
    runtime: { status: 'disconnected' },
    busy: 'none',
    issue: null,
    pendingRevocation: false,
    webView: null,
    ...overrides,
  };
}

function makeDesktopConnectedSnapshot(
  scope: NimiAppScope,
  overrides: Partial<NimiAppSessionSnapshot> = {},
): NimiAppSessionSnapshot {
  const identityAbort = new AbortController();
  return {
    identity: {
      status: 'signed-in',
      user: { displayName: 'Alice', accountId: 'acct-1' },
      viewKey: 'identity-1',
      signal: identityAbort.signal,
    },
    runtime: { status: 'connected', scope },
    busy: 'none',
    issue: null,
    pendingRevocation: false,
    webView: null,
    ...overrides,
  };
}

describe('Desktop @nimiplatform/app-shell@0.27.0 lifecycle state machine', () => {
  it('applies exact unified viewKey precedence (detail.viewKey ?? snapshot.webView.viewKey ?? scope.viewKey ?? null)', () => {
    const scope = makeScope('connection-7');
    const webSnapshot = makeDesktopConnectedSnapshot(scope, {
      webView: { viewKey: 'webview-9', scope },
    });
    const desktopSnapshot = makeDesktopConnectedSnapshot(scope, {
      webView: null,
    });

    expect(
      resolveUnifiedNimiViewKey({ detailViewKey: 'detail-1', snapshot: webSnapshot, scope }),
    ).toBe('detail-1');
    expect(
      resolveUnifiedNimiViewKey({ detailViewKey: null, snapshot: webSnapshot, scope }),
    ).toBe('webview-9');
    expect(
      resolveUnifiedNimiViewKey({ detailViewKey: null, snapshot: desktopSnapshot, scope }),
    ).toBe('connection-7');
    expect(
      resolveUnifiedNimiViewKey({ detailViewKey: null, snapshot: desktopSnapshot, scope: null }),
    ).toBeNull();
  });

  it('keeps Desktop webView === null consistent across nimi:scope-change and same-tick nimi:state-change without spurious callbacks', () => {
    const shell = new MockNimiShell(makeSignedOutSnapshot());
    const onConnected = vi.fn();
    const onTransientDisconnect = vi.fn();
    const onSignedOut = vi.fn();
    const onAccountRevoked = vi.fn();

    const controller = createSyncthingScopeLifecycleController(shell, {
      onConnected,
      onTransientDisconnect,
      onSignedOut,
      onAccountRevoked,
    });

    // Tick 1: Desktop connect (webView === null, scope.viewKey === 'connection-1', identity.viewKey === 'identity-1').
    const scope1 = makeScope('connection-1');
    const connectedSnap = makeDesktopConnectedSnapshot(scope1);
    shell.snapshot = connectedSnap;
    shell.scope = scope1;
    shell.emitScopeChange({
      scope: scope1,
      viewKey: 'connection-1',
      retained: false,
      reason: 'connected',
    });
    shell.emitSnapshot(connectedSnap);

    expect(controller.getState()).toEqual({
      phase: 'connected',
      scope: scope1,
      viewKey: 'connection-1',
      revocationLatched: false,
    });
    expect(onConnected).toHaveBeenCalledTimes(1);
    expect(onAccountRevoked).not.toHaveBeenCalled();

    // Tick 2: Desktop transient / manual disconnect (webView === null, identity stays signed-in).
    const disconnectedSnap: NimiAppSessionSnapshot = {
      ...connectedSnap,
      runtime: { status: 'disconnected', reason: 'manual-disconnect' },
      webView: null,
    };
    shell.snapshot = disconnectedSnap;
    shell.scope = null;
    shell.emitScopeChange({
      scope: null,
      viewKey: null,
      retained: false,
      reason: 'manual-disconnect',
    });
    shell.emitSnapshot(disconnectedSnap);

    expect(controller.getState()).toEqual({
      phase: 'disconnected',
      scope: null,
      viewKey: null,
      revocationLatched: false,
    });
    expect(onTransientDisconnect).toHaveBeenCalledTimes(1);
    expect(onAccountRevoked).not.toHaveBeenCalled();
    expect(onSignedOut).not.toHaveBeenCalled();

    // Tick 3: Desktop reconnect with new connection-2 scope.
    const scope2 = makeScope('connection-2');
    const reconnectedSnap = makeDesktopConnectedSnapshot(scope2);
    shell.snapshot = reconnectedSnap;
    shell.scope = scope2;
    shell.emitScopeChange({
      scope: scope2,
      viewKey: 'connection-2',
      retained: false,
      reason: 'connected',
    });
    shell.emitSnapshot(reconnectedSnap);

    expect(controller.getState()).toEqual({
      phase: 'connected',
      scope: scope2,
      viewKey: 'connection-2',
      revocationLatched: false,
    });
    expect(onConnected).toHaveBeenCalledTimes(2);

    controller.destroy();
  });

  it('preserves active revocationLatched on same-tick non-explicit identity: signed-out and ONLY clears on explicit runtime.reason === signed-out', () => {
    const scope1 = makeScope('connection-1');
    const shell = new MockNimiShell(makeDesktopConnectedSnapshot(scope1));
    const onAccountRevoked = vi.fn();
    const onSignedOut = vi.fn();

    const controller = createSyncthingScopeLifecycleController(shell, {
      onAccountRevoked,
      onSignedOut,
    });
    expect(controller.getState().phase).toBe('connected');

    // Same-tick unexpected sign-out sequence emitted by nimi-shell@0.27.0:
    // 1) nimi:revoked -> 2) nimi:scope-change (revoked) -> 3) nimi:state-change (identity: signed-out, runtime.reason !== 'signed-out')
    const unexpectedSignOutSnap = makeSignedOutSnapshot({
      runtime: { status: 'disconnected' }, // runtime.reason is NOT 'signed-out'!
      pendingRevocation: false,
      issue: null,
    });
    shell.snapshot = unexpectedSignOutSnap;
    shell.scope = null;
    shell.emitRevoked(undefined);
    shell.emitScopeChange({
      scope: null,
      viewKey: null,
      retained: false,
      reason: 'revoked',
    });
    shell.emitSnapshot(unexpectedSignOutSnap);

    expect(controller.getState()).toEqual({
      phase: 'revoked',
      scope: null,
      viewKey: null,
      revocationLatched: true,
    });
    expect(onAccountRevoked).toHaveBeenCalledTimes(1);
    expect(onSignedOut).not.toHaveBeenCalled();

    // Another non-explicit signed-out snapshot MUST STILL preserve revocationLatched === true!
    shell.emitSnapshot(makeSignedOutSnapshot({ runtime: { status: 'disconnected' } }));
    expect(controller.getState().revocationLatched).toBe(true);
    expect(controller.getState().phase).toBe('revoked');

    // Explicit runtime.reason === 'signed-out' WITH pendingRevocation: true MUST NOT clear latch!
    shell.emitSnapshot(
      makeSignedOutSnapshot({
        runtime: { status: 'disconnected', reason: 'signed-out' },
        pendingRevocation: true,
      }),
    );
    expect(controller.getState().revocationLatched).toBe(true);

    // Explicit runtime.reason === 'signed-out' WITH a revocation issue.reasonCode MUST NOT clear latch!
    shell.emitSnapshot(
      makeSignedOutSnapshot({
        runtime: { status: 'disconnected', reason: 'signed-out' },
        pendingRevocation: false,
        issue: {
          area: 'runtime',
          message: 'Paused',
          reasonCode: 'RUNTIME_CLIENT_SOURCE_PAUSED',
        },
      }),
    );
    expect(controller.getState().revocationLatched).toBe(true);

    // ONLY explicit runtime.reason === 'signed-out' with pendingRevocation === false and no revocation issue clears latch!
    shell.emitSnapshot(
      makeSignedOutSnapshot({
        runtime: { status: 'disconnected', reason: 'signed-out' },
        pendingRevocation: false,
        issue: null,
      }),
    );
    expect(controller.getState()).toEqual({
      phase: 'signed-out',
      scope: null,
      viewKey: null,
      revocationLatched: false,
    });
    expect(onSignedOut).toHaveBeenCalledTimes(1);

    controller.destroy();
  });

  it('enforces revocation-first on pendingRevocation and all 6 canonical @nimiplatform/app-shell@0.27.0 REVOCATION_REASON_CODES', () => {
    const expectedCodes = [
      'RUNTIME_CLIENT_SOURCE_PAUSED',
      'RUNTIME_CLIENT_NOT_ADMITTED',
      'SOURCE_NOT_ALLOWED',
      'RUNTIME_CLIENT_CONTEXT_INVALID',
      'PRIMARY_RUNTIME_BINDING_CHANGED',
      'RUNTIME_CLIENT_SOURCE_CHANGED',
    ];
    expect([...NIMI_REVOCATION_REASON_CODES].sort()).toEqual([...expectedCodes].sort());

    for (const reasonCode of expectedCodes) {
      const scope = makeScope(`connection-${reasonCode}`);
      const shell = new MockNimiShell(makeDesktopConnectedSnapshot(scope));
      const onAccountRevoked = vi.fn();
      const controller = createSyncthingScopeLifecycleController(shell, { onAccountRevoked });

      shell.emitSnapshot(
        makeDesktopConnectedSnapshot(scope, {
          issue: {
            area: 'runtime',
            message: `Revoked: ${reasonCode}`,
            reasonCode,
          },
        }),
      );

      expect(controller.getState().revocationLatched).toBe(true);
      expect(controller.getState().phase).toBe('revoked');
      expect(controller.getState().scope).toBeNull();
      expect(onAccountRevoked).toHaveBeenCalledTimes(1);
      controller.destroy();
    }

    // pendingRevocation === true also wins revocation-first even if runtime reports connected.
    const scope = makeScope('connection-pending');
    const shell = new MockNimiShell(makeDesktopConnectedSnapshot(scope));
    const onAccountRevoked = vi.fn();
    const controller = createSyncthingScopeLifecycleController(shell, { onAccountRevoked });

    shell.emitSnapshot(
      makeDesktopConnectedSnapshot(scope, {
        pendingRevocation: true,
      }),
    );

    expect(controller.getState().revocationLatched).toBe(true);
    expect(controller.getState().phase).toBe('revoked');
    expect(controller.getState().scope).toBeNull();
    expect(onAccountRevoked).toHaveBeenCalledTimes(1);
    controller.destroy();
  });
});
