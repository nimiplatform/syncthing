// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountSyncthingOverlayApp } from '../../src/overlay/app.js';
import type { SyncthingDiagnosticsSnapshot } from '../../src/nimi/syncthing-api.js';

const MOCK_SNAPSHOT: SyncthingDiagnosticsSnapshot = {
  capturedAt: '2026-12-19T12:00:00.000Z',
  deviceId: 'MFZWI3D-BONSGYC-YLTMRWG-C43ENR5-QXGZDAM-ZTGM2DK-MRSWMYL-TGNQWMZ',
  shortDeviceId: 'MFZWI3D',
  version: 'v2.2.0',
  longVersion: 'syncthing v2.2.0 [modernc-sqlite, noupgrade]',
  uptimeSeconds: 95,
  homeDir: 'C:\\Users\\demo\\syncthing-home',
  guiPort: 54321,
  connectedPeerCount: 0,
  configuredPeerCount: 0,
  peers: [],
  folders: [
    {
      id: 'docs',
      label: 'Documents',
      path: 'D:\\Sync\\Documents',
      type: 'sendreceive',
      paused: false,
      fsWatcherEnabled: true,
      rescanIntervalS: 3600,
      versioningType: 'none',
      sharedDeviceCount: 0,
      state: 'idle',
      error: '',
      globalFiles: 12,
      globalBytes: 4096,
      localFiles: 12,
      localBytes: 4096,
      inSyncFiles: 12,
      inSyncBytes: 4096,
      needFiles: 0,
      needBytes: 0,
      errors: 0,
      pullErrors: 0,
      ignoreLines: ['(?d).DS_Store'],
    },
  ],
  systemErrors: [],
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('Syncthing overlay shell & on-demand Sync Assistant drawer', () => {
  it('mounts the real Syncthing viewport iframe alongside an empty sibling <nimi-shell> with zero permanent model pills outside the drawer', async () => {
    document.body.innerHTML = '<div id="app"></div><nimi-shell app-id="io.github.nimiplatform.syncthing"></nimi-shell>';
    const appMount = document.getElementById('app')!;
    const shell = document.querySelector('nimi-shell')!;
    expect(shell.children.length).toBe(0);

    const fetchDiagnostics = vi.fn().mockResolvedValue(MOCK_SNAPSHOT);
    const applyIgnores = vi.fn().mockResolvedValue({ ok: true as const, folderId: 'docs', ignore: ['(?d)tmp/'] });

    const controller = mountSyncthingOverlayApp(appMount, {
      skipIframeBoot: true,
      fetchDiagnostics,
      applyIgnores,
    });

    const iframe = document.querySelector('[data-testid="syncthing-viewport"]');
    const drawer = document.querySelector('[data-testid="nimi-syncthing-ai-drawer"]')!;
    const pills = document.querySelectorAll('nimi-model-pill');

    expect(iframe?.tagName).toBe('IFRAME');
    expect(drawer.getAttribute('aria-hidden')).toBe('true');
    // Model pill exists ONLY inside the on-demand drawer, never permanently in chrome.
    expect(pills.length).toBe(1);
    expect(drawer.contains(pills[0]!)).toBe(true);

    controller.openDrawer('stignore');
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(drawer.getAttribute('aria-hidden')).toBe('false');
    expect(controller.getMode()).toBe('stignore');
    expect(fetchDiagnostics).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="nimi-live-summary"]')?.textContent).toContain('MFZWI3D');
    expect(document.querySelector('[data-testid="nimi-live-summary"]')?.textContent).toContain('1 folders');

    controller.destroy();
  });
});
