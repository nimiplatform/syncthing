export interface SyncthingSessionBackendLike {
  stopAsync(): Promise<void>;
}

export interface SyncthingSessionWindowLike {
  destroy(): void;
}

export interface SyncthingSessionInvalidationCause {
  readonly reasonCode?: string;
  readonly retryable?: boolean;
}

export interface SyncthingSessionControllerDeps<
  TBackend extends SyncthingSessionBackendLike,
  TCompanion,
> {
  readonly createBackend: () => TBackend;
  readonly createCompanion: (backend: TBackend) => TCompanion;
  readonly getAllWindows: () => readonly SyncthingSessionWindowLike[];
  readonly createMainWindow: () => Promise<void>;
  readonly logError?: (message: string) => void;
}

/**
 * Coordinates Electron main-process session invalidation, window recreation, and
 * embedded Syncthing daemon lifecycle.
 *
 * Contract:
 * - `handleSessionInvalidated` performs UNCONDITIONAL reset/teardown with ZERO
 *   `cause.retryable` retention and cleanly stops the embedded Syncthing backend.
 * - Backend restarts serialize strictly behind the previous daemon's `stopAsync()`
 *   so SQLite WAL and `config.xml` flush with zero lock collisions.
 */
export class SyncthingSessionController<
  TBackend extends SyncthingSessionBackendLike,
  TCompanion,
> {
  private backend: TBackend | undefined;
  private syncCompanion: TCompanion | undefined;
  private startingBackend: Promise<TBackend> | undefined;
  private pendingStop: Promise<void> = Promise.resolve();
  private pendingReset: Promise<void> = Promise.resolve();
  private activeStopCount = 0;
  private generation = 0;
  private quitting = false;
  private resettingRenderer = false;
  private pendingWindowRecreate = false;

  constructor(private readonly deps: SyncthingSessionControllerDeps<TBackend, TCompanion>) {}

  getBackend(): TBackend | undefined {
    return this.backend;
  }

  getSyncCompanion(): TCompanion | undefined {
    return this.syncCompanion;
  }

  isQuitting(): boolean {
    return this.quitting;
  }

  isResettingRenderer(): boolean {
    return this.resettingRenderer;
  }

  getGeneration(): number {
    return this.generation;
  }

  private enqueueStop(target: TBackend): Promise<void> {
    const hasPending = this.activeStopCount > 0;
    this.activeStopCount += 1;
    const runStop = (): Promise<void> => {
      try {
        return Promise.resolve(target.stopAsync());
      } catch (error: unknown) {
        return Promise.reject(error);
      }
    };
    const stopTask = (hasPending ? this.pendingStop.catch(() => undefined).then(runStop) : runStop())
      .catch((error: unknown) => {
        this.deps.logError?.(
          `[syncthing-backend-stop] ${error instanceof Error ? error.message : String(error)}`,
        );
      })
      .finally(() => {
        this.activeStopCount = Math.max(0, this.activeStopCount - 1);
      });
    this.pendingStop = stopTask;
    return stopTask;
  }

  private detachAndStopActiveBackend(): Promise<void> | null {
    const activeBackend = this.backend;
    this.backend = undefined;
    this.syncCompanion = undefined;
    if (!activeBackend) {
      return null;
    }
    return this.enqueueStop(activeBackend);
  }

  async ensureBackend(): Promise<TBackend> {
    if (this.quitting) {
      throw new Error('Syncthing application is shutting down.');
    }
    if (this.backend) {
      return this.backend;
    }
    if (this.startingBackend) {
      return this.startingBackend;
    }

    const expectedGen = this.generation;
    const startPromise = (async () => {
      await this.pendingStop;
      if (this.quitting || this.generation !== expectedGen) {
        throw new Error('Syncthing daemon startup was canceled by session invalidation.');
      }

      const created = this.deps.createBackend();
      if (this.quitting || this.generation !== expectedGen) {
        await this.enqueueStop(created);
        throw new Error('Syncthing daemon startup was canceled by session invalidation.');
      }

      this.backend = created;
      this.syncCompanion = this.deps.createCompanion(created);
      return created;
    })().finally(() => {
      if (this.startingBackend === startPromise) {
        this.startingBackend = undefined;
      }
    });

    this.startingBackend = startPromise;
    return startPromise;
  }

  /**
   * Unconditional session invalidation handler wired to `registerNimiElectronAppBridge`.
   * Ignores `cause.retryable` completely: always stops the embedded Syncthing backend
   * cleanly and destroys all account-scoped renderer windows.
   */
  handleSessionInvalidated(_cause?: SyncthingSessionInvalidationCause): void {
    const resetGen = ++this.generation;
    const stopTask = this.detachAndStopActiveBackend();

    const windows = this.deps.getAllWindows();
    const shouldRecreateWindow = !this.quitting && (windows.length > 0 || this.pendingWindowRecreate);
    if (shouldRecreateWindow) {
      this.pendingWindowRecreate = true;
      this.resettingRenderer = true;
    }

    if (windows.length > 0) {
      const previousResetting = this.resettingRenderer;
      this.resettingRenderer = true;
      try {
        for (const win of windows) {
          win.destroy();
        }
      } finally {
        if (!shouldRecreateWindow) {
          this.resettingRenderer = previousResetting;
        }
      }
    }

    const resetTask = (async () => {
      await (stopTask ?? this.pendingStop);
      if (!shouldRecreateWindow || this.quitting || this.generation !== resetGen) {
        return;
      }
      this.pendingWindowRecreate = false;
      try {
        await this.deps.createMainWindow();
      } catch (error: unknown) {
        this.deps.logError?.(
          `[nimi-app-session-reset] ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        if (this.generation === resetGen) {
          this.resettingRenderer = false;
        }
      }
    })();

    this.pendingReset = resetTask;
  }

  /**
   * Initiates application quit. Returns a Promise when active or in-flight daemon
   * shutdown must finish before Electron exits, or null when already idle.
   */
  beginQuit(): Promise<void> | null {
    if (this.quitting) {
      return this.activeStopCount > 0 ? this.pendingStop : null;
    }
    this.quitting = true;
    this.pendingWindowRecreate = false;
    this.resettingRenderer = false;
    this.generation += 1;

    const stopTask = this.detachAndStopActiveBackend();
    if (stopTask || this.activeStopCount > 0) {
      return this.pendingStop;
    }
    return null;
  }

  async waitForIdle(): Promise<void> {
    await this.pendingStop;
    await this.pendingReset;
  }
}
