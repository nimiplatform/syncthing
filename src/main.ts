import './overlay/styles.css';
import { initNimiShellForNativeRenderer } from './nimi/shell-bootstrap.js';
import { attachSyncthingIntegrationProvider } from './nimi/sync-provider.js';
import { mountSyncthingOverlayApp } from './overlay/app.js';

initNimiShellForNativeRenderer();
attachSyncthingIntegrationProvider();

const mountPoint = document.getElementById('app');
if (mountPoint) {
  mountSyncthingOverlayApp(mountPoint);
}
