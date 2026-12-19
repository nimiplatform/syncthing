import { registerNimiShellElements } from '@nimiplatform/app-shell/runtime';

export const SYNCTHING_APP_ID = 'io.github.nimiplatform.syncthing';

export interface NimiScopeChangeDetail {
  readonly scope: { readonly signal?: AbortSignal } | null;
  readonly viewKey?: string | null;
  readonly retained?: boolean;
  readonly reason?: string;
}

export interface SyncthingScopeLifecycleHandlers {
  readonly onConnected?: (detail: NimiScopeChangeDetail) => void;
  readonly onTransientDisconnect?: (detail: NimiScopeChangeDetail) => void;
  readonly onAccountRevoked?: (detail: NimiScopeChangeDetail) => void;
}

let initialized = false;

/**
 * Registers `<nimi-shell>` and `<nimi-model-pill>` once for the native Electron
 * renderer and ensures `#nimi-shell-bootstrap` is present. Passive startup only —
 * never opens Nimi Center or interrupts the local Syncthing daemon or Web GUI.
 */
export function initNimiShellForNativeRenderer(): void {
  if (initialized || typeof document === 'undefined') {
    return;
  }
  initialized = true;

  if (
    !document.getElementById('nimi-shell-bootstrap')
    && typeof __NIMI_APP_SHELL_BOOTSTRAP__ !== 'undefined'
  ) {
    const script = document.createElement('script');
    script.type = 'application/json';
    script.id = 'nimi-shell-bootstrap';
    script.textContent = JSON.stringify(__NIMI_APP_SHELL_BOOTSTRAP__);
    document.head.appendChild(script);
  }

  registerNimiShellElements();
}

/**
 * Attaches passive lifecycle handling to `<nimi-shell>`.
 * Transient disconnects preserve local `.stignore` drafts and diagnostics output;
 * only genuine sign-out or revocation invokes `onAccountRevoked`.
 */
export function attachSyncthingScopeLifecycle(
  shellElement: EventTarget | null,
  handlers: SyncthingScopeLifecycleHandlers,
): () => void {
  if (!shellElement) {
    return () => undefined;
  }

  const handleScopeChange = (event: Event): void => {
    const detail = (event as CustomEvent<NimiScopeChangeDetail>).detail;
    if (!detail) return;

    if (detail.scope) {
      handlers.onConnected?.(detail);
      return;
    }

    const isGenuineRevocation = detail.retained === false
      && (detail.reason === 'signed-out' || detail.reason === 'revoked');

    if (isGenuineRevocation) {
      handlers.onAccountRevoked?.(detail);
      return;
    }

    handlers.onTransientDisconnect?.(detail);
  };

  const handleRevoked = (): void => {
    handlers.onAccountRevoked?.({
      scope: null,
      retained: false,
      reason: 'revoked',
    });
  };

  shellElement.addEventListener('nimi:scope-change', handleScopeChange);
  shellElement.addEventListener('nimi:revoked', handleRevoked);

  return () => {
    shellElement.removeEventListener('nimi:scope-change', handleScopeChange);
    shellElement.removeEventListener('nimi:revoked', handleRevoked);
  };
}
