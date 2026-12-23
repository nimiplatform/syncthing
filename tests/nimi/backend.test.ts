import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import appPackage from '../../package.json' with { type: 'json' };
import {
  buildSyncthingArgs,
  buildSyncthingBackendEnv,
  isSandboxProtectedSyncthingPath,
  selectAvailablePort,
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

function sha256Hex(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

function buildDeterministicSyntheticBinary(byteLength: number, seed: number): Buffer {
  const buf = Buffer.allocUnsafe(byteLength);
  let state = (seed >>> 0) || 1;
  for (let i = 0; i < byteLength; i += 1) {
    // Include an explicit 0x00..0xFF ramp at the start so every raw byte value is exercised.
    if (i < 256) {
      buf[i] = (i + seed) & 0xff;
      continue;
    }
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    buf[i] = (state >>> 24) & 0xff;
  }
  return buf;
}

/**
 * Generates an isolated Syncthing home strictly inside `os.tmpdir()` and rewrites
 * `<options>` BEFORE `syncthing serve` ever launches so tests bind strictly to
 * `tcp://127.0.0.1:<syncPort>` with global discovery, local discovery, relays,
 * NAT traversal, STUN, crash reporting, and usage reporting completely disabled.
 */
async function prepareIsolatedLoopbackHome(
  binaryPath: string,
  tempRoot: string,
  homeDir: string,
): Promise<{ readonly listenAddr: string; readonly syncPort: number }> {
  mkdirSync(homeDir, { recursive: true });
  const syncPort = await selectAvailablePort(0);
  const listenAddr = `tcp://127.0.0.1:${syncPort}`;

  const gen = spawnSync(
    binaryPath,
    ['--home', homeDir, 'generate', '--no-port-probing'],
    {
      cwd: homeDir,
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...buildSyncthingBackendEnv(),
        HOME: tempRoot,
        USERPROFILE: tempRoot,
      },
    },
  );
  if (gen.status !== 0) {
    throw gen.error || new Error(`syncthing generate failed (${String(gen.status)}): ${gen.stderr}`);
  }

  const configXmlPath = path.join(homeDir, 'config.xml');
  const originalXml = readFileSync(configXmlPath, 'utf8');
  const isolatedOptionsXml = [
    '<options>',
    `        <listenAddress>${listenAddr}</listenAddress>`,
    '        <globalAnnounceEnabled>false</globalAnnounceEnabled>',
    '        <localAnnounceEnabled>false</localAnnounceEnabled>',
    '        <reconnectionIntervalS>1</reconnectionIntervalS>',
    '        <relaysEnabled>false</relaysEnabled>',
    '        <startBrowser>false</startBrowser>',
    '        <natEnabled>false</natEnabled>',
    '        <urAccepted>-1</urAccepted>',
    '        <autoUpgradeIntervalH>0</autoUpgradeIntervalH>',
    '        <crashReportingEnabled>false</crashReportingEnabled>',
    '        <stunKeepaliveStartS>0</stunKeepaliveStartS>',
    '        <stunKeepaliveMinS>0</stunKeepaliveMinS>',
    '        <announceLANAddresses>false</announceLANAddresses>',
    '    </options>',
  ].join('\n');

  const withoutDefaultFolders = originalXml.replace(/<folder\b[\s\S]*?<\/folder>/gu, '');
  if (!/<options>[\s\S]*?<\/options>/u.test(withoutDefaultFolders)) {
    throw new Error('Generated Syncthing config.xml is missing <options> block.');
  }
  const isolatedXml = withoutDefaultFolders.replace(/<options>[\s\S]*?<\/options>/u, isolatedOptionsXml);
  writeFileSync(configXmlPath, isolatedXml, 'utf8');

  return { listenAddr, syncPort };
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

  it('boots real syncthing.exe in isolated loopback mode, serves embedded Web GUI & REST API, indexes real files, dispatches sync.v1 operations, persists config.xml + SQLite across restart, and exits cleanly', async () => {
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

    const { listenAddr } = await prepareIsolatedLoopbackHome(binaryPath, tempRoot, tempHome);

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

      // Verify strict loopback-only test isolation (no global discovery, relays, NAT, or LAN broadcasts).
      const opts1 = await backend1.getConfigOptions();
      expect(opts1.globalAnnounceEnabled).toBe(false);
      expect(opts1.localAnnounceEnabled).toBe(false);
      expect(opts1.relaysEnabled).toBe(false);
      expect(opts1.natEnabled).toBe(false);
      expect(opts1.listenAddresses).toEqual([listenAddr]);

      // 1. Verify /rest/system/status & /rest/system/version over authenticated loopback.
      const sysStatus = await backend1.getSystemStatus();
      expect(sysStatus.myID).toBe(firstDeviceId);

      const sysVersion = await backend1.getSystemVersion();
      expect(sysVersion.version).toBe(`v${appPackage.version}`);
      expect(info1.version).toBe(sysVersion.version);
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
      expect(listed.version).toBe(sysVersion.version);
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

  it('synchronizes synthetic files between two controlled loopback-only nodes with byte-for-byte equality and verifies folder pause & resume', async () => {
    const repoRoot = process.cwd();
    const exeName = process.platform === 'win32' ? 'syncthing.exe' : 'syncthing';
    const binaryPath = path.join(repoRoot, 'dist-electron', 'bin', exeName);
    if (!existsSync(binaryPath)) {
      throw new Error(`Expected compiled Syncthing Go binary at ${binaryPath}`);
    }

    const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'syncthing-nimi-p2p-'));
    const homeA = path.join(tempRoot, 'node-a-home');
    const homeB = path.join(tempRoot, 'node-b-home');
    const folderA = path.join(tempRoot, 'node-a-sync');
    const folderB = path.join(tempRoot, 'node-b-sync');
    mkdirSync(path.join(folderA, 'nested'), { recursive: true });
    mkdirSync(folderB, { recursive: true });

    // Synthetic test files strictly inside os.tmpdir(): UTF-8 text + 300 KiB multi-block binary (all byte values 0x00..0xFF).
    const initialTextBytes = Buffer.from(
      `Verified controlled loopback Syncthing v${appPackage.version} BEP sync (UTF-8 + 中文 + emoji ✓)\nLine 2\n`,
      'utf8',
    );
    const binaryPayloadBytes = buildDeterministicSyntheticBinary(300 * 1024, 0x5a17c3);
    writeFileSync(path.join(folderA, 'p2p-verified.txt'), initialTextBytes);
    writeFileSync(path.join(folderA, 'nested', 'binary-blocks.bin'), binaryPayloadBytes);

    const [isoA, isoB] = await Promise.all([
      prepareIsolatedLoopbackHome(binaryPath, tempRoot, homeA),
      prepareIsolatedLoopbackHome(binaryPath, tempRoot, homeB),
    ]);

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
    const companionA = new SyncthingSyncCompanion(nodeA);
    const companionB = new SyncthingSyncCompanion(nodeB);

    const assertByteEqual = (sourcePath: string, targetPath: string): void => {
      expect(existsSync(sourcePath)).toBe(true);
      expect(existsSync(targetPath)).toBe(true);
      const srcBytes = readFileSync(sourcePath);
      const dstBytes = readFileSync(targetPath);
      expect(dstBytes.length).toBe(srcBytes.length);
      expect(Buffer.compare(srcBytes, dstBytes)).toBe(0);
      expect(sha256Hex(dstBytes)).toBe(sha256Hex(srcBytes));
    };

    try {
      const [infoA, infoB] = await Promise.all([nodeA.waitForReady(), nodeB.waitForReady()]);
      const pidA = nodeA.getPid();
      const pidB = nodeB.getPid();
      expect(infoA.deviceId).not.toBe(infoB.deviceId);

      // Verify BOTH controlled nodes have global discovery, local discovery, relays, and NAT disabled,
      // and listen strictly on loopback 127.0.0.1.
      const [optsA, optsB] = await Promise.all([nodeA.getConfigOptions(), nodeB.getConfigOptions()]);
      for (const [opts, expectedAddr] of [
        [optsA, isoA.listenAddr],
        [optsB, isoB.listenAddr],
      ] as const) {
        expect(opts.globalAnnounceEnabled).toBe(false);
        expect(opts.localAnnounceEnabled).toBe(false);
        expect(opts.relaysEnabled).toBe(false);
        expect(opts.natEnabled).toBe(false);
        expect(opts.listenAddresses).toEqual([expectedAddr]);
      }

      // Pair Node A <-> Node B strictly over explicit loopback TCP addresses and share folder "p2p-proof".
      await Promise.all([
        nodeA.requestRestJson('/rest/config/devices', {
          method: 'POST',
          body: { deviceID: infoB.deviceId, name: 'Node B', addresses: [isoB.listenAddr] },
        }),
        nodeB.requestRestJson('/rest/config/devices', {
          method: 'POST',
          body: { deviceID: infoA.deviceId, name: 'Node A', addresses: [isoA.listenAddr] },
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

      // Trigger scan via Nimi sync.v1 companion on Node A.
      await companionA.triggerRescan('p2p-proof');

      const syncedTextPath = path.join(folderB, 'p2p-verified.txt');
      const syncedBinaryPath = path.join(folderB, 'nested', 'binary-blocks.bin');
      const syncDeadline = Date.now() + 30_000;
      let statusB = await nodeB.getDbStatus('p2p-proof');
      while (
        (
          !existsSync(syncedTextPath)
          || !existsSync(syncedBinaryPath)
          || statusB.state !== 'idle'
          || (statusB.needFiles ?? 1) !== 0
          || (statusB.inSyncFiles ?? 0) < 2
        )
        && Date.now() < syncDeadline
      ) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        statusB = await nodeB.getDbStatus('p2p-proof');
      }

      expect(statusB.state).toBe('idle');
      expect(statusB.needFiles).toBe(0);
      expect(statusB.inSyncFiles).toBe(2);
      assertByteEqual(path.join(folderA, 'p2p-verified.txt'), syncedTextPath);
      assertByteEqual(path.join(folderA, 'nested', 'binary-blocks.bin'), syncedBinaryPath);

      // --- PAUSE VERIFICATION ---
      // Pause folder "p2p-proof" on Node B while peers remain connected over loopback.
      await nodeB.setFolderPaused('p2p-proof', true);
      const pausedStatusB = await companionB.getFolderStatus('p2p-proof');
      expect(pausedStatusB.paused).toBe(true);
      expect(pausedStatusB.state).toBe('paused');

      // Mutate an existing file and add a new synthetic binary file on Node A while Node B's folder is paused.
      const updatedTextBytes = Buffer.from(
        'Updated payload created while Node B folder was PAUSED — must arrive ONLY after resume!\n',
        'utf8',
      );
      const pausedHoldBytes = buildDeterministicSyntheticBinary(64 * 1024, 0x99f00d);
      writeFileSync(path.join(folderA, 'p2p-verified.txt'), updatedTextBytes);
      writeFileSync(path.join(folderA, 'paused-hold.bin'), pausedHoldBytes);

      await nodeA.triggerDbScan('p2p-proof');
      const scanADeadline = Date.now() + 15_000;
      let statusA = await nodeA.getDbStatus('p2p-proof');
      while ((statusA.state !== 'idle' || (statusA.localFiles ?? 0) < 3) && Date.now() < scanADeadline) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        statusA = await nodeA.getDbStatus('p2p-proof');
      }
      expect(statusA.state).toBe('idle');
      expect(statusA.localFiles).toBe(3);

      // Allow a dwell window while paused and confirm Node B does NOT pull changes while paused.
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      const pausedHoldTarget = path.join(folderB, 'paused-hold.bin');
      expect(existsSync(pausedHoldTarget)).toBe(false);
      expect(Buffer.compare(readFileSync(syncedTextPath), initialTextBytes)).toBe(0);

      // --- RESUME VERIFICATION ---
      await nodeB.setFolderPaused('p2p-proof', false);
      const resumedConfigB = await nodeB.getConfigFolders();
      expect(resumedConfigB.find((f) => f.id === 'p2p-proof')?.paused).toBe(false);

      const resumeDeadline = Date.now() + 30_000;
      statusB = await nodeB.getDbStatus('p2p-proof');
      while (
        (
          !existsSync(pausedHoldTarget)
          || Buffer.compare(readFileSync(syncedTextPath), updatedTextBytes) !== 0
          || statusB.state !== 'idle'
          || (statusB.needFiles ?? 1) !== 0
          || (statusB.inSyncFiles ?? 0) < 3
        )
        && Date.now() < resumeDeadline
      ) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        statusB = await nodeB.getDbStatus('p2p-proof');
      }

      expect(statusB.state).toBe('idle');
      expect(statusB.needFiles).toBe(0);
      expect(statusB.inSyncFiles).toBe(3);

      // Verify exact byte-for-byte equality + SHA-256 across all 3 synthetic files after resume!
      assertByteEqual(path.join(folderA, 'p2p-verified.txt'), syncedTextPath);
      assertByteEqual(path.join(folderA, 'nested', 'binary-blocks.bin'), syncedBinaryPath);
      assertByteEqual(path.join(folderA, 'paused-hold.bin'), pausedHoldTarget);

      // Verify clean shutdown of both real syncthing.exe daemons with zero orphans.
      await Promise.all([nodeA.stopAsync(), nodeB.stopAsync()]);
      if (pidA) expect(isPidAlive(pidA)).toBe(false);
      if (pidB) expect(isPidAlive(pidB)).toBe(false);
    } finally {
      await Promise.all([nodeA.stopAsync(), nodeB.stopAsync()]);
      await new Promise((resolve) => setTimeout(resolve, 400));
      rmSync(tempRoot, { recursive: true, force: true });
    }
  }, 90_000);
});
