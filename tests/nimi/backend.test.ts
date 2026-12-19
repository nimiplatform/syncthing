import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildSyncthingArgs,
  buildSyncthingBackendEnv,
  isSandboxProtectedSyncthingPath,
  shouldProxyToSyncthingGui,
  stripSyncthingGuiPrefix,
  SyncthingBackend,
} from '../../src-electron/backend.js';
import {
  dispatchSyncIntegrationOperation,
  SyncthingSyncCompanion,
} from '../../src-electron/sync-companion.js';

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('Syncthing Electron backend & live pure-Go engine', () => {
  it('builds canonical CLI args and single-process env vars for embedded Syncthing', () => {
    const args = buildSyncthingArgs({
      homeDir: 'C:\\Users\\demo\\syncthing-home',
      port: 49210,
      apiKey: 'secret-loopback-key',
    });

    expect(args).toEqual([
      '--home',
      'C:\\Users\\demo\\syncthing-home',
      'serve',
      '--no-browser',
      '--no-restart',
      '--no-upgrade',
      '--gui-address',
      'http://127.0.0.1:49210',
      '--gui-apikey',
      'secret-loopback-key',
      '--log-file',
      '-',
    ]);

    const env = buildSyncthingBackendEnv({});
    expect(env.STMONITORED).toBe('yes');
    expect(env.STNOUPGRADE).toBe('1');
    expect(env.STNOBROWSER).toBe('1');
    expect(env.STNORESTART).toBe('1');
    expect(env.STVERSIONEXTRA).toBe('nimi');
  });

  it('routes /syncthing/* paths to the embedded GUI proxy and sandboxes /rest/* responses', () => {
    expect(shouldProxyToSyncthingGui('/syncthing')).toBe(true);
    expect(shouldProxyToSyncthingGui('/syncthing/')).toBe(true);
    expect(shouldProxyToSyncthingGui('/syncthing/rest/system/status')).toBe(true);
    expect(shouldProxyToSyncthingGui('/syncthing/meta.js')).toBe(true);
    expect(shouldProxyToSyncthingGui('/rest/debug/support')).toBe(true);
    expect(shouldProxyToSyncthingGui('/')).toBe(false);
    expect(shouldProxyToSyncthingGui('/assets/index.js')).toBe(false);

    expect(stripSyncthingGuiPrefix('/syncthing')).toBe('/');
    expect(stripSyncthingGuiPrefix('/syncthing/')).toBe('/');
    expect(stripSyncthingGuiPrefix('/syncthing/rest/system/status')).toBe('/rest/system/status');
    expect(stripSyncthingGuiPrefix('/syncthing/meta.js')).toBe('/meta.js');

    expect(isSandboxProtectedSyncthingPath('/rest/system/status')).toBe(true);
    expect(isSandboxProtectedSyncthingPath('/rest/db/scan')).toBe(true);
    expect(isSandboxProtectedSyncthingPath('/rest/debug/support')).toBe(false);
    expect(isSandboxProtectedSyncthingPath('/')).toBe(false);
    expect(isSandboxProtectedSyncthingPath('/meta.js')).toBe(false);
  });

  it('boots real syncthing.exe, serves embedded Web GUI & REST API, indexes real files, dispatches sync.v1 operations, persists config.xml + SQLite across restart, and exits cleanly', async () => {
    const repoRoot = process.cwd();
    const exeName = process.platform === 'win32' ? 'syncthing.exe' : 'syncthing';
    const binaryPath = path.join(repoRoot, 'dist-electron', 'bin', exeName);
    if (!existsSync(binaryPath)) {
      throw new Error(`Expected compiled Syncthing Go binary at ${binaryPath}`);
    }

    const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'syncthing-nimi-vitest-'));
    const tempHome = path.join(tempRoot, 'syncthing-home');
    const syncFolderPath = path.join(tempRoot, 'workspace-sync');
    mkdirSync(path.join(syncFolderPath, 'cache'), { recursive: true });
    writeFileSync(path.join(syncFolderPath, 'notes.md'), '# Live Syncthing Verification\nHello P2P!\n', 'utf8');
    writeFileSync(path.join(syncFolderPath, 'cache', 'temp.log'), 'disposable cache payload\n', 'utf8');

    const backend1 = new SyncthingBackend(repoRoot, tempRoot, false, {
      homeDir: tempHome,
      preferredPort: 0,
      startupTimeoutMs: 30_000,
    });
    const companion1 = new SyncthingSyncCompanion(backend1);
    let backend2: SyncthingBackend | null = null;
    let firstPid: number | null = null;
    let secondPid: number | null = null;
    let firstDeviceId = '';

    try {
      const info1 = await backend1.waitForReady();
      firstPid = backend1.getPid();
      firstDeviceId = info1.deviceId;
      expect(info1.port).toBeGreaterThan(0);
      expect(firstPid).toBeGreaterThan(0);
      expect(firstDeviceId).toMatch(/^[A-Z2-7]{7}(?:-[A-Z2-7]{7}){7}$/u);

      // 1. Verify /rest/system/status & /rest/system/version over authenticated loopback.
      const sysStatus = await backend1.getSystemStatus();
      expect(sysStatus.myID).toBe(firstDeviceId);

      const sysVersion = await backend1.getSystemVersion();
      expect(sysVersion.version).toContain('2.2.0');
      expect(sysVersion.extra).toBe('nimi');

      // 2. Verify unauthenticated direct /rest/system/status without X-API-Key is rejected.
      const unauthRes = await fetch(`${info1.guiUrl}/rest/system/status`);
      expect(unauthRes.status).toBe(403);

      // 3. Verify embedded upstream Web GUI returns 200 OK with real AngularJS UI & meta.js.
      const guiIndexRes = await backend1.proxyGuiRequest(
        '/syncthing/',
        '',
        new Request('https://syncthing.invalid/syncthing/', { method: 'GET' }),
      );
      expect(guiIndexRes.status).toBe(200);
      const guiHtml = await guiIndexRes.text();
      expect(guiHtml).toContain('ng-app="syncthing"');
      expect(guiHtml).toContain('SyncthingController');

      const metaJsRes = await backend1.proxyGuiRequest(
        '/syncthing/meta.js',
        '',
        new Request('https://syncthing.invalid/syncthing/meta.js', { method: 'GET' }),
      );
      expect(metaJsRes.status).toBe(200);
      const metaJs = await metaJsRes.text();
      expect(metaJs).toContain(firstDeviceId);

      // 4. Add a real local sync folder via /rest/config/folders and scan it via /rest/db/scan.
      await backend1.upsertConfigFolder({
        id: 'nimi-notes',
        label: 'Nimi Notes',
        path: syncFolderPath,
        type: 'sendreceive',
        devices: [{ deviceID: firstDeviceId }],
        fsWatcherEnabled: false,
        rescanIntervalS: 3600,
      });

      const configuredFolders = await backend1.getConfigFolders();
      expect(configuredFolders.some((f) => f.id === 'nimi-notes' && f.label === 'Nimi Notes')).toBe(true);

      await backend1.triggerDbScan('nimi-notes');
      let dbStatus = await backend1.getDbStatus('nimi-notes');
      const scanDeadline = Date.now() + 20_000;
      while ((dbStatus.state !== 'idle' || (dbStatus.localFiles ?? 0) < 2) && Date.now() < scanDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        dbStatus = await backend1.getDbStatus('nimi-notes');
      }
      expect(dbStatus.state).toBe('idle');
      expect(dbStatus.localFiles).toBe(2);
      expect(dbStatus.globalFiles).toBe(2);

      // 5. Apply real .stignore rules via /rest/db/ignores and verify cache/ is ignored on rescan.
      const savedIgnores = await backend1.setDbIgnores('nimi-notes', [
        '// Ignore disposable cache folder',
        '(?d)cache/',
      ]);
      expect(savedIgnores.ignore).toEqual(['// Ignore disposable cache folder', '(?d)cache/']);

      await backend1.triggerDbScan('nimi-notes');
      const ignoreDeadline = Date.now() + 20_000;
      while (((dbStatus.localFiles ?? 0) !== 1 || dbStatus.state !== 'idle') && Date.now() < ignoreDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        dbStatus = await backend1.getDbStatus('nimi-notes');
      }
      expect(dbStatus.state).toBe('idle');
      expect(dbStatus.localFiles).toBe(1);

      // 6. Verify all live integration.provide operations against the real running daemon.
      const listed = (await dispatchSyncIntegrationOperation(
        companion1,
        'sync.list_folders',
        '{}',
      )) as { deviceId: string; version: string; folders: Array<{ id: string; label: string; localFiles: number; state: string }> };
      expect(listed.deviceId).toBe(firstDeviceId);
      expect(listed.folders.length).toBe(1);
      expect(listed.folders[0]?.id).toBe('nimi-notes');
      expect(listed.folders[0]?.localFiles).toBe(1);
      expect(listed.folders[0]?.state).toBe('idle');

      const folderStatusOp = (await dispatchSyncIntegrationOperation(
        companion1,
        'sync.folder_status',
        JSON.stringify({ folderId: 'nimi-notes' }),
      )) as { folderId: string; localFiles: number; ignorePatternCount: number; state: string };
      expect(folderStatusOp.folderId).toBe('nimi-notes');
      expect(folderStatusOp.localFiles).toBe(1);
      expect(folderStatusOp.ignorePatternCount).toBe(1);
      expect(folderStatusOp.state).toBe('idle');

      const rescanOp = (await dispatchSyncIntegrationOperation(
        companion1,
        'sync.trigger_rescan',
        JSON.stringify({ folderId: 'nimi-notes' }),
      )) as { ok: true; scope: string; folderId: string };
      expect(rescanOp).toEqual({ ok: true, scope: 'folder', folderId: 'nimi-notes', sub: null });

      await expect(
        dispatchSyncIntegrationOperation(
          companion1,
          'sync.folder_status',
          JSON.stringify({ folderId: 'non-existent-folder' }),
        ),
      ).rejects.toThrow('SYNCTHING_FOLDER_NOT_FOUND');

      // 7. Verify live diagnostics snapshot aggregates real daemon state.
      const snapshot = await backend1.getDiagnosticsSnapshot();
      expect(snapshot.deviceId).toBe(firstDeviceId);
      expect(snapshot.folders.length).toBe(1);
      expect(snapshot.folders[0]?.ignoreLines).toContain('(?d)cache/');

      // 8. Stop first syncthing.exe cleanly via /rest/system/shutdown and verify exit + disk files.
      await backend1.stopAsync();
      if (firstPid) {
        expect(isPidAlive(firstPid)).toBe(false);
      }

      const configXmlPath = path.join(tempHome, 'config.xml');
      const indexDbDir = path.join(tempHome, 'index-v2');
      expect(existsSync(configXmlPath)).toBe(true);
      expect(existsSync(path.join(tempHome, 'cert.pem'))).toBe(true);
      expect(existsSync(path.join(tempHome, 'key.pem'))).toBe(true);
      expect(existsSync(indexDbDir)).toBe(true);
      expect(readdirSync(indexDbDir).some((name) => name.endsWith('.db'))).toBe(true);
      expect(readFileSync(configXmlPath, 'utf8')).toContain('id="nimi-notes"');

      // 9. Restart syncthing.exe on the SAME --home dir and prove persistence across restart!
      backend2 = new SyncthingBackend(repoRoot, tempRoot, false, {
        homeDir: tempHome,
        preferredPort: 0,
        startupTimeoutMs: 30_000,
      });
      const info2 = await backend2.waitForReady();
      secondPid = backend2.getPid();
      expect(secondPid).toBeGreaterThan(0);
      expect(info2.deviceId).toBe(firstDeviceId);

      const persistedFolders = await backend2.getConfigFolders();
      expect(persistedFolders.some((f) => f.id === 'nimi-notes')).toBe(true);

      const persistedDb = await backend2.getDbStatus('nimi-notes');
      expect(persistedDb.localFiles).toBe(1);

      const persistedIgnores = await backend2.getDbIgnores('nimi-notes');
      expect(persistedIgnores.ignore).toContain('(?d)cache/');

      await backend2.stopAsync();
      if (secondPid) {
        expect(isPidAlive(secondPid)).toBe(false);
      }
      backend2 = null;
    } finally {
      await backend1.stopAsync();
      if (backend2) {
        await backend2.stopAsync();
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
      rmSync(tempRoot, { recursive: true, force: true });
    }
  }, 60_000);

  it('synchronizes a real file peer-to-peer between two live loopback syncthing.exe nodes and terminates both cleanly', async () => {
    const repoRoot = process.cwd();
    const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'syncthing-nimi-p2p-'));
    const homeA = path.join(tempRoot, 'node-a-home');
    const homeB = path.join(tempRoot, 'node-b-home');
    const folderA = path.join(tempRoot, 'node-a-sync');
    const folderB = path.join(tempRoot, 'node-b-sync');
    mkdirSync(folderA, { recursive: true });
    mkdirSync(folderB, { recursive: true });

    const payloadText = 'Verified real pure-Go Syncthing v2.2.0 BEP P2P transfer over loopback!\n';
    writeFileSync(path.join(folderA, 'p2p-verified.txt'), payloadText, 'utf8');

    const nodeA = new SyncthingBackend(repoRoot, tempRoot, false, {
      homeDir: homeA,
      preferredPort: 0,
      startupTimeoutMs: 30_000,
    });
    const nodeB = new SyncthingBackend(repoRoot, tempRoot, false, {
      homeDir: homeB,
      preferredPort: 0,
      startupTimeoutMs: 30_000,
    });

    const extractTcpLoopbackAddr = (status: Awaited<ReturnType<SyncthingBackend['getSystemStatus']>>): string => {
      const services = status.connectionServiceStatus ?? {};
      for (const [key, value] of Object.entries(services)) {
        if (key.startsWith('tcp://') && Array.isArray(value.lanAddresses)) {
          for (const addr of value.lanAddresses) {
            const match = addr.match(/:(\d+)$/u);
            if (match?.[1]) {
              return `tcp://127.0.0.1:${match[1]}`;
            }
          }
        }
      }
      throw new Error(`Unable to determine live TCP listen port from connectionServiceStatus: ${JSON.stringify(services)}`);
    };

    try {
      const [infoA, infoB] = await Promise.all([nodeA.waitForReady(), nodeB.waitForReady()]);
      const pidA = nodeA.getPid();
      const pidB = nodeB.getPid();
      expect(infoA.deviceId).not.toBe(infoB.deviceId);

      // Wait briefly until both nodes expose their bound TCP listener port in /rest/system/status.
      let addrA = '';
      let addrB = '';
      const listenDeadline = Date.now() + 10_000;
      while ((!addrA || !addrB) && Date.now() < listenDeadline) {
        const [stA, stB] = await Promise.all([nodeA.getSystemStatus(), nodeB.getSystemStatus()]);
        try {
          addrA = extractTcpLoopbackAddr(stA);
          addrB = extractTcpLoopbackAddr(stB);
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
      }
      expect(addrA).toMatch(/^tcp:\/\/127\.0\.0\.1:\d+$/u);
      expect(addrB).toMatch(/^tcp:\/\/127\.0\.0\.1:\d+$/u);

      // Pair Node A <-> Node B over direct loopback TCP and share folder "p2p-proof".
      await Promise.all([
        nodeA.requestRestJson('/rest/config/devices', {
          method: 'POST',
          body: { deviceID: infoB.deviceId, name: 'Node B', addresses: [addrB] },
        }),
        nodeB.requestRestJson('/rest/config/devices', {
          method: 'POST',
          body: { deviceID: infoA.deviceId, name: 'Node A', addresses: [addrA] },
        }),
      ]);

      await Promise.all([
        nodeA.upsertConfigFolder({
          id: 'p2p-proof',
          label: 'P2P Proof',
          path: folderA,
          type: 'sendreceive',
          devices: [{ deviceID: infoA.deviceId }, { deviceID: infoB.deviceId }],
          fsWatcherEnabled: false,
          rescanIntervalS: 3600,
        }),
        nodeB.upsertConfigFolder({
          id: 'p2p-proof',
          label: 'P2P Proof',
          path: folderB,
          type: 'sendreceive',
          devices: [{ deviceID: infoA.deviceId }, { deviceID: infoB.deviceId }],
          fsWatcherEnabled: false,
          rescanIntervalS: 3600,
        }),
      ]);

      await nodeA.triggerDbScan('p2p-proof');

      const syncedFilePath = path.join(folderB, 'p2p-verified.txt');
      const syncDeadline = Date.now() + 30_000;
      while (!existsSync(syncedFilePath) && Date.now() < syncDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }

      expect(existsSync(syncedFilePath)).toBe(true);
      expect(readFileSync(syncedFilePath, 'utf8')).toBe(payloadText);

      // Verify clean shutdown of both real syncthing.exe daemons with zero orphans.
      await Promise.all([nodeA.stopAsync(), nodeB.stopAsync()]);
      if (pidA) expect(isPidAlive(pidA)).toBe(false);
      if (pidB) expect(isPidAlive(pidB)).toBe(false);
    } finally {
      await Promise.all([nodeA.stopAsync(), nodeB.stopAsync()]);
      await new Promise((resolve) => setTimeout(resolve, 400));
      rmSync(tempRoot, { recursive: true, force: true });
    }
  }, 60_000);
});
