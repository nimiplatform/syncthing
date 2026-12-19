import { contextBridge, ipcRenderer } from 'electron';
import { installNimiElectronRuntimeBridge } from '@nimiplatform/kit/shell/electron/preload-cjs';

installNimiElectronRuntimeBridge({ contextBridge, ipcRenderer });

contextBridge.exposeInMainWorld('syncthingHost', {
  getDaemonInfo: () => ipcRenderer.invoke('syncthing:get-daemon-info'),
  getDiagnostics: () => ipcRenderer.invoke('syncthing:get-diagnostics'),
  applyIgnores: (folderId: string, ignoreLines: readonly string[]) =>
    ipcRenderer.invoke('syncthing:apply-ignores', { folderId, ignoreLines }),
  triggerRescan: (folderId?: string) =>
    ipcRenderer.invoke('syncthing:trigger-rescan', { folderId }),
  openHomeDir: () => ipcRenderer.invoke('syncthing:open-home-dir'),
  invokeSyncOperation: (operation: string, inputJson: string) =>
    ipcRenderer.invoke('syncthing:sync-op', { operation, inputJson }),
});
