import { describe, expect, it, vi } from 'vitest';
import type { NimiAppScope, NimiAppSessionSnapshot } from '@nimiplatform/app-shell';
import {
  createSyncthingScopeLifecycleController,
} from '../../src/nimi/shell-lifecycle.js';

class MockNimiShell extends EventTarget {
  snapshot: NimiAppSessionSnapshot;
  scope: NimiAppScope | null = null;

  constructor(initialSnapshot: NimiAppSessionSnapshot) {
    super();
    this.snapshot = initialSnapshot;
    this.scope = initialSnapshot.view?.scope ?? null;
  }

  emitSnapshot(next: NimiAppSessionSnapshot): void {
    this.snapshot = next;
    this.scope = next.view?.scope ?? null;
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
    webView: null,
    pendingRevocation: false,
    identity: { status: 'signed-out' },
    runtime: { status: 'disconnected' },
    busy: 'none',
    issue: null,
    revoked: false,
    view: null,
    ...overrides,
  };
}

function makeDesktopConnectedSnapshot(
  scope: NimiAppScope,
  overrides: Partial<NimiAppSessionSnapshot> = {},
): NimiAppSessionSnapshot {
  const identityAbort = new AbortController();
  return {
    webView: null,
    pendingRevocation: false,
    identity: {
      status: 'signed-in',
      user: { displayName: 'Alice', accountId: 'acct-1' },
      viewKey: 'identity-1',
      signal: identityAbort.signal,
    },
    runtime: { status: 'connected', scope },
    busy: 'none',
    issue: null,
    revoked: false,
    view: { viewKey: scope.viewKey, scope },
    ...overrides,
  };
}

describe('Desktop @nimiplatform/app-shell@0.28.0 lifecycle state machine', () => {
  it('hydrates Desktop access and respects a distinct admitted Web view key', () => {
    const scope = makeScope('connection-7');
    const shell = new MockNimiShell(makeDesktopConnectedSnapshot(scope));
    const onConnected = vi.fn();
    const controller = createSyncthingScopeLifecycleController(shell, { onConnected });
    expect(controller.getState()).toMatchObject({ phase: 'connected', scope, viewKey: 'connection-7' });
    expect(onConnected).not.toHaveBeenCalled();
    const web = { viewKey: 'web-1', scope };
    shell.emitSnapshot(makeDesktopConnectedSnapshot(scope, { view: web, webView: web }));
    expect(controller.getState().viewKey).toBe('web-1');
    expect(onConnected).toHaveBeenCalledTimes(1);
    controller.destroy();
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

    // Tick 2: Desktop manual disconnect (view === null, identity stays signed-in).
    const disconnectedSnap: NimiAppSessionSnapshot = {
      ...connectedSnap,
      runtime: { status: 'disconnected', reason: 'manual-disconnect' },
      view: null,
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

  it('stops the provider once for revocation, even when the original issue has cleared', () => {
    const shell = new MockNimiShell(makeDesktopConnectedSnapshot(makeScope('connection-1')));
    const onAccountRevoked = vi.fn();
    const onSignedOut = vi.fn();
    const controller = createSyncthingScopeLifecycleController(shell, { onAccountRevoked, onSignedOut });
    const revoked = makeSignedOutSnapshot({ revoked: true, issue: null });
    shell.snapshot = revoked;
    shell.emitRevoked();
    shell.emitScopeChange({ scope: null, viewKey: null, retained: false, reason: 'revoked' });
    shell.emitSnapshot(revoked);
    shell.emitSnapshot({ ...revoked, runtime: { status: 'disconnected', reason: 'signed-out' }, pendingRevocation: true });
    expect(controller.getState()).toEqual({ phase: 'revoked', scope: null, viewKey: null, revocationLatched: true });
    expect(onAccountRevoked).toHaveBeenCalledTimes(1);
    expect(onSignedOut).not.toHaveBeenCalled();
    shell.emitSnapshot(makeSignedOutSnapshot({ runtime: { status: 'disconnected', reason: 'signed-out' } }));
    expect(onSignedOut).toHaveBeenCalledTimes(1);
    expect(controller.getState().revocationLatched).toBe(false);
    controller.destroy();
  });

  it('blocks revoked startup and never infers revocation from an empty view', () => {
    const shell = new MockNimiShell(makeSignedOutSnapshot({ revoked: true }));
    const controller = createSyncthingScopeLifecycleController(shell);
    expect(controller.getState().phase).toBe('revoked');
    shell.emitSnapshot(makeSignedOutSnapshot());
    expect(controller.getState().phase).toBe('signed-out');
    expect(controller.getState().revocationLatched).toBe(false);
    controller.destroy();
  });
});
