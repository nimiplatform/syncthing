import { describe, expect, it, vi } from 'vitest';
import {
  buildDiagnosticsMessages,
  buildStignoreMessages,
  extractStignoreFromAiOutput,
  formatLiveSnapshotDigest,
  parseStignoreLines,
  runSyncthingAiStream,
  SYNC_ARCHITECT_SLOT_ID,
} from '../../src/nimi/sync-assistant.js';
import type { SyncthingDiagnosticsSnapshot } from '../../src/nimi/syncthing-api.js';

const LIVE_SNAPSHOT_FIXTURE: SyncthingDiagnosticsSnapshot = {
  capturedAt: '2026-12-19T12:00:00.000Z',
  deviceId: 'MFZWI3D-BONSGYC-YLTMRWG-C43ENR5-QXGZDAM-ZTGM2DK-MRSWMYL-TGNQWMZ',
  shortDeviceId: 'MFZWI3D',
  version: 'v2.2.0',
  longVersion: 'syncthing v2.2.0 "Hafnium Hornet" [modernc-sqlite, noupgrade]',
  uptimeSeconds: 420,
  homeDir: 'C:\\Users\\demo\\syncthing-home',
  guiPort: 51234,
  connectedPeerCount: 1,
  configuredPeerCount: 2,
  peers: [
    {
      deviceId: 'KZXW6YT-BOI4234-567ABCD-EFGHJKL-MNOPQRS-TUVWXYZ-234567A-BCDEFGH',
      name: 'Home NAS',
      connected: true,
      paused: false,
      address: '192.168.1.20:22000',
      type: 'quic-client',
    },
    {
      deviceId: 'NBSWY3D-PEB3W64-TMMQQCA-53SM45C-45TMMQQ-CA53SM4-5C45TMM-QQCA53S',
      name: 'Travel Laptop',
      connected: false,
      paused: false,
      address: '',
      type: '',
    },
  ],
  folders: [
    {
      id: 'work-notes',
      label: 'Work Notes',
      path: 'D:\\Sync\\WorkNotes',
      type: 'sendreceive',
      paused: false,
      fsWatcherEnabled: true,
      rescanIntervalS: 3600,
      versioningType: 'staggered',
      sharedDeviceCount: 1,
      state: 'idle',
      error: '',
      globalFiles: 128,
      globalBytes: 5_242_880,
      localFiles: 128,
      localBytes: 5_242_880,
      inSyncFiles: 128,
      inSyncBytes: 5_242_880,
      needFiles: 0,
      needBytes: 0,
      errors: 0,
      pullErrors: 0,
      ignoreLines: ['(?d).DS_Store', '(?d).obsidian/workspace.json'],
    },
  ],
  systemErrors: [
    { when: '2026-12-19T11:58:00Z', message: 'Failed to scan temporary lock file' },
  ],
};

describe('Syncthing AI Sync Assistant', () => {
  it('grounds diagnostics and .stignore prompts strictly in live Syncthing telemetry', () => {
    const digest = formatLiveSnapshotDigest(LIVE_SNAPSHOT_FIXTURE);
    expect(digest).toContain('MFZWI3D-BONSGYC');
    expect(digest).toContain('Work Notes');
    expect(digest).toContain('Home NAS');
    expect(digest).toContain('Failed to scan temporary lock file');

    const diagMessages = buildDiagnosticsMessages(LIVE_SNAPSHOT_FIXTURE, 'Check my folder health');
    expect(diagMessages).toHaveLength(2);
    expect(diagMessages[0]?.text).toContain('Live Syncthing Telemetry Snapshot');
    expect(diagMessages[0]?.text).toContain('Work Notes');
    expect(diagMessages[1]?.text).toBe('Check my folder health');

    const ignoreMessages = buildStignoreMessages(
      LIVE_SNAPSHOT_FIXTURE,
      'Ignore build artifacts and editor caches',
      'work-notes',
    );
    expect(ignoreMessages[0]?.text).toContain('Target Folder: [work-notes] "Work Notes"');
    expect(ignoreMessages[0]?.text).toContain('(?d).obsidian/workspace.json');
  });

  it('extracts and normalizes fenced .stignore blocks cleanly', () => {
    const aiText = [
      'Here is a clean ruleset for your folder:',
      '```stignore',
      '// Keep README',
      '!README.md',
      '(?d)node_modules/',
      '(?d).DS_Store',
      '```',
    ].join('\n');

    const extracted = extractStignoreFromAiOutput(aiText);
    expect(extracted).toBe('// Keep README\n!README.md\n(?d)node_modules/\n(?d).DS_Store');
    expect(parseStignoreLines(extracted ?? '')).toEqual([
      '// Keep README',
      '!README.md',
      '(?d)node_modules/',
      '(?d).DS_Store',
    ]);
  });

  it('returns connection-required without invoking AI when Nimi Runtime is disconnected', async () => {
    const requireRuntime = vi.fn().mockResolvedValue({
      ok: false,
      reason: 'not-connected',
      reasonCode: 'NIMI_CONNECTION_REQUIRED',
      prompted: true,
      slotId: SYNC_ARCHITECT_SLOT_ID,
    });

    const result = await runSyncthingAiStream({
      mode: 'diagnose',
      promptText: '',
      snapshot: LIVE_SNAPSHOT_FIXTURE,
      requireRuntime: requireRuntime as never,
    });

    expect(requireRuntime).toHaveBeenCalledWith({
      feature: 'Sync Diagnostics',
      action: 'ai',
      slotId: SYNC_ARCHITECT_SLOT_ID,
    });
    expect(result.status).toBe('connection-required');
  });

  it('streams deltas and extracts .stignore rules when runtime is connected', async () => {
    const chunks = [
      { type: 'delta', text: 'Use these ignore patterns:\n```stignore\n' },
      { type: 'delta', text: '// Disposable caches\n(?d)dist/\n(?d)node_modules/\n```' },
      { type: 'completed' },
    ];
    const stream = {
      cancel: vi.fn(),
      async *[Symbol.asyncIterator]() {
        for (const chunk of chunks) {
          yield chunk;
        }
      },
    };
    const streamTurn = vi.fn().mockResolvedValue(stream);
    const scopeAbort = new AbortController();
    const requireRuntime = vi.fn().mockResolvedValue({
      ok: true,
      scope: {
        signal: scopeAbort.signal,
        client: {
          ai: {
            text: {
              streamTurn,
            },
          },
        },
      },
    });

    const seenDeltas: string[] = [];
    const result = await runSyncthingAiStream({
      mode: 'stignore',
      promptText: 'Ignore dist and node_modules',
      snapshot: LIVE_SNAPSHOT_FIXTURE,
      targetFolderId: 'work-notes',
      onDelta: (text) => seenDeltas.push(text),
      requireRuntime: requireRuntime as never,
    });

    expect(result.status).toBe('completed');
    if (result.status === 'completed') {
      expect(result.extractedStignore).toBe('// Disposable caches\n(?d)dist/\n(?d)node_modules/');
    }
    expect(seenDeltas.length).toBe(2);
    expect(streamTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        selection: { slotId: SYNC_ARCHITECT_SLOT_ID },
      }),
    );
  });
});
