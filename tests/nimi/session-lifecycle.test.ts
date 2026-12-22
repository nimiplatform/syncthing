import { describe, expect, it, vi } from 'vitest';
import {
  SyncthingSessionController,
  type SyncthingSessionBackendLike,
  type SyncthingSessionWindowLike,
} from '../../src-electron/session-lifecycle.js';

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('Desktop Electron onSessionInvalidated & SyncthingSessionController', () => {
  it('unconditionally stops Syncthing backend and destroys/recreates windows even when cause.retryable is true', async () => {
    const stopGate = createDeferred<void>();
    const stopAsync = vi.fn().mockImplementation(() => stopGate.promise);
    const createdBackends: Array<SyncthingSessionBackendLike & { readonly id: number }> = [];
    let backendCounter = 0;

    const destroyedWindowIds: number[] = [];
    let liveWindows: Array<SyncthingSessionWindowLike & { readonly id: number }> = [
      { id: 1, destroy: () => { destroyedWindowIds.push(1); liveWindows = []; } },
    ];
    let createdWindowCount = 0;

    const controller = new SyncthingSessionController({
      createBackend: () => {
        backendCounter += 1;
        const b = { id: backendCounter, stopAsync };
        createdBackends.push(b);
        return b;
      },
      createCompanion: (b) => ({ backendId: b.id }),
      getAllWindows: () => [...liveWindows],
      createMainWindow: async () => {
        createdWindowCount += 1;
        liveWindows = [{ id: createdWindowCount + 1, destroy: () => { destroyedWindowIds.push(createdWindowCount + 1); liveWindows = []; } }];
      },
    });

    const initial = await controller.ensureBackend();
    expect(initial.id).toBe(1);
    expect(controller.getBackend()).toBe(initial);
    expect(controller.getSyncCompanion()).toEqual({ backendId: 1 });

    // Fire onSessionInvalidated with retryable: true — ZERO cause.retryable retention allowed!
    controller.handleSessionInvalidated({ reasonCode: 'runtime-restarted', retryable: true });

    // Synchronously detached & window destroyed; backend stop initiated; no premature window recreation before stop completes.
    expect(controller.getBackend()).toBeUndefined();
    expect(controller.getSyncCompanion()).toBeUndefined();
    expect(destroyedWindowIds).toEqual([1]);
    expect(stopAsync).toHaveBeenCalledTimes(1);
    expect(controller.isResettingRenderer()).toBe(true);
    expect(createdWindowCount).toBe(0);

    // Resolve graceful daemon stop -> clean window recreated and resettingRenderer cleared.
    stopGate.resolve();
    await controller.waitForIdle();

    expect(createdWindowCount).toBe(1);
    expect(controller.isResettingRenderer()).toBe(false);

    // Fresh window can now cleanly start a brand-new backend AFTER old stopAsync resolved.
    const nextBackend = await controller.ensureBackend();
    expect(nextBackend.id).toBe(2);
    expect(controller.getSyncCompanion()).toEqual({ backendId: 2 });
  });

  it('unconditionally stops Syncthing backend on invalidation even when zero windows are open', async () => {
    const stopAsync = vi.fn().mockResolvedValue(undefined);
    const createMainWindow = vi.fn().mockResolvedValue(undefined);

    const controller = new SyncthingSessionController({
      createBackend: () => ({ stopAsync }),
      createCompanion: () => ({ ok: true }),
      getAllWindows: () => [],
      createMainWindow,
    });

    await controller.ensureBackend();
    expect(controller.getBackend()).toBeDefined();

    controller.handleSessionInvalidated({ reasonCode: 'session-invalid', retryable: false });
    await controller.waitForIdle();

    expect(stopAsync).toHaveBeenCalledTimes(1);
    expect(controller.getBackend()).toBeUndefined();
    expect(controller.getSyncCompanion()).toBeUndefined();
    expect(createMainWindow).not.toHaveBeenCalled();
  });

  it('serializes ensureBackend behind pendingStop and cancels stale startups on overlapping invalidation', async () => {
    const stopGate = createDeferred<void>();
    const stopAsync1 = vi.fn().mockImplementation(() => stopGate.promise);
    const stopAsync2 = vi.fn().mockResolvedValue(undefined);
    let created = 0;

    const controller = new SyncthingSessionController({
      createBackend: () => {
        created += 1;
        return { stopAsync: created === 1 ? stopAsync1 : stopAsync2 };
      },
      createCompanion: () => ({}),
      getAllWindows: () => [],
      createMainWindow: async () => undefined,
    });

    await controller.ensureBackend();
    controller.handleSessionInvalidated({ reasonCode: 'runtime-unauthenticated', retryable: true });

    // Request a new backend while stopAsync1 is still flushing SQLite.
    const staleStart = controller.ensureBackend();
    expect(created).toBe(1); // Must NOT construct backend #2 while backend #1 is still stopping!

    // Another invalidation fires before stopGate finishes -> cancels staleStart!
    controller.handleSessionInvalidated({ reasonCode: 'session-invalid', retryable: false });
    stopGate.resolve();

    await expect(staleStart).rejects.toThrow('canceled by session invalidation');
    expect(created).toBe(1);

    // After idle, a fresh ensureBackend succeeds cleanly.
    await controller.waitForIdle();
    const fresh = await controller.ensureBackend();
    expect(fresh).toBeDefined();
    expect(created).toBe(2);
  });

  it('holds before-quit until in-flight invalidation stopAsync finishes and suppresses window recreation', async () => {
    const stopGate = createDeferred<void>();
    const stopAsync = vi.fn().mockImplementation(() => stopGate.promise);
    const createMainWindow = vi.fn().mockResolvedValue(undefined);
    let windows: SyncthingSessionWindowLike[] = [{ destroy: vi.fn() }];

    const controller = new SyncthingSessionController({
      createBackend: () => ({ stopAsync }),
      createCompanion: () => ({}),
      getAllWindows: () => windows,
      createMainWindow,
    });

    await controller.ensureBackend();
    controller.handleSessionInvalidated({ reasonCode: 'runtime-restarted', retryable: true });
    windows = [];

    // Quit arrives while stopAsync from invalidation is STILL running!
    const quitPromise = controller.beginQuit();
    expect(quitPromise).not.toBeNull();
    expect(controller.isQuitting()).toBe(true);

    let quitResolved = false;
    void quitPromise!.then(() => { quitResolved = true; });
    await Promise.resolve();
    expect(quitResolved).toBe(false);

    stopGate.resolve();
    await quitPromise;
    await controller.waitForIdle();

    expect(quitResolved).toBe(true);
    expect(createMainWindow).not.toHaveBeenCalled();
    // Second before-quit re-entry returns null so Electron exits immediately.
    expect(controller.beginQuit()).toBeNull();
  });
});
