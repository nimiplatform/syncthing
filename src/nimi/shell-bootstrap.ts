import { registerNimiShellElements } from '@nimiplatform/app-shell/runtime';

export const SYNCTHING_APP_ID = 'io.github.nimiplatform.syncthing';

export {
  attachSyncthingScopeLifecycle,
  createSyncthingScopeLifecycleController,
  isNimiRevocationReasonCode,
  NIMI_REVOCATION_REASON_CODES,
  resolveUnifiedNimiViewKey,
  type NimiRevokedDetail,
  type NimiScopeChangeDetail,
  type NimiStateChangeDetail,
  type SyncthingScopeLifecycleController,
  type SyncthingScopeLifecycleHandlers,
  type SyncthingScopeLifecyclePhase,
  type SyncthingScopeLifecycleState,
} from './shell-lifecycle.js';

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
