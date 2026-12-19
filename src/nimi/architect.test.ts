import { describe, expect, it, vi } from 'vitest';
import { createSeedClusterState } from '@/core/seed';
import {
  ARCHITECT_MAX_TOKENS,
  parseSyncArchitectResponse,
  runSyncArchitect,
  SYNC_ARCHITECT_SLOT_ID,
} from './architect';
import { NIMI_CONNECTION_REQUIRED_REASON_CODE, type RequireRuntimeFn } from './runtime';

describe('AI Sync Diagnostics & .stignore Architect parser', () => {
  it('parses direct JSON and fenced ```json profiles cleanly', () => {
    const fenced = [
      'Here is your Syncthing folder configuration:',
      '```json',
      JSON.stringify({
        folderId: 'rust-web-lab',
        folderLabel: 'Rust & Web Lab',
        folderPath: '~/Code/RustWebLab',
        folderType: 'sendreceive',
        versioning: 'staggered',
        rescanIntervalS: 1800,
        diagnosticSummary: 'Excludes target/ and node_modules while preserving env templates.',
        recommendations: ['Enable fsWatcher on Linux & Windows', 'Keep staggered versioning on NAS'],
        stignoreLines: ['!.env.example', '!/docs/dist/**', 'target/', 'node_modules', '(?d)(?i)thumbs.db'],
        sampleTestPaths: ['.env.example', 'target/debug/app', 'docs/dist/index.html'],
      }),
      '```',
    ].join('\n');

    const draft = parseSyncArchitectResponse(fenced);
    expect(draft).not.toBeNull();
    expect(draft?.folderId).toBe('rust-web-lab');
    expect(draft?.folderLabel).toBe('Rust & Web Lab');
    expect(draft?.versioning).toBe('staggered');
    expect(draft?.stignoreLines).toContain('!.env.example');
    expect(draft?.stignoreLines).toContain('(?d)(?i)thumbs.db');
  });

  it('never fakes success on empty or non-JSON prose output', () => {
    expect(parseSyncArchitectResponse('')).toBeNull();
    expect(parseSyncArchitectResponse('Just ignore node_modules and target/.')).toBeNull();
    expect(parseSyncArchitectResponse('{"folderLabel":"Missing Rules"}')).toBeNull();
  });
});

describe('runSyncArchitect runtime gating and streaming', () => {
  it('gates via requireNimiRuntime without action and returns connection-required when blocked', async () => {
    const cluster = createSeedClusterState();
    const requireRuntimeFn = vi.fn<RequireRuntimeFn>(async () => ({
      ok: false,
      reason: 'disconnected',
      reasonCode: NIMI_CONNECTION_REQUIRED_REASON_CODE,
      prompted: true,
    }));

    const outcome = await runSyncArchitect({
      cluster,
      prompt: 'Design a Rust monorepo sync folder',
      requireRuntimeFn,
    });

    expect(requireRuntimeFn).toHaveBeenCalledTimes(1);
    const callArg = requireRuntimeFn.mock.calls[0]?.[0];
    expect(callArg?.feature).toBe('AI Sync Diagnostics & .stignore Architect');
    expect(callArg?.slotId).toBe(SYNC_ARCHITECT_SLOT_ID);
    expect(callArg && 'action' in callArg).toBe(false);
    expect(outcome.status).toBe('connection-required');
  });

  it('calls text.streamTurn with maxTokens=2048 and parses valid JSON stream', async () => {
    const cluster = createSeedClusterState();
    const payload = JSON.stringify({
      folderId: 'media-pipeline',
      folderLabel: 'Media Pipeline',
      folderPath: '~/Sync/MediaPipeline',
      folderType: 'sendreceive',
      versioning: 'trashcan',
      rescanIntervalS: 3600,
      diagnosticSummary: 'Cleanly isolates proxy caches from project files.',
      recommendations: ['Use receiveonly on archive nodes'],
      stignoreLines: ['!/exports/**', '(?d).DS_Store', 'cache/'],
      sampleTestPaths: ['exports/final.mp4', 'cache/proxy.tmp'],
    });

    const streamTurn = vi.fn(async () => ({
      cancel: vi.fn(async () => undefined),
      async *[Symbol.asyncIterator]() {
        yield { type: 'delta', text: payload.slice(0, 40) };
        yield { type: 'delta', text: payload.slice(40) };
        yield { type: 'completed', finishReason: 'stop' };
      },
    }));

    const controller = new AbortController();
    const requireRuntimeFn = vi.fn<RequireRuntimeFn>(async () => ({
      ok: true,
      scope: {
        signal: controller.signal,
        client: {
          ai: { text: { streamTurn } },
        },
      } as never,
    }));

    const deltas: string[] = [];
    const outcome = await runSyncArchitect({
      cluster,
      prompt: 'Create a media sync profile',
      requireRuntimeFn,
      onDelta: (delta) => deltas.push(delta),
    });

    expect(streamTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        selection: { slotId: SYNC_ARCHITECT_SLOT_ID },
        maxTokens: ARCHITECT_MAX_TOKENS,
      }),
    );
    expect(deltas.length).toBe(2);
    expect(outcome.status).toBe('completed');
    if (outcome.status === 'completed') {
      expect(outcome.draft.folderLabel).toBe('Media Pipeline');
      expect(outcome.draft.stignoreLines).toEqual(['!/exports/**', '(?d).DS_Store', 'cache/']);
    }
  });

  it('returns failed (never fake success) when the model emits a failed event or invalid text', async () => {
    const cluster = createSeedClusterState();
    const controller = new AbortController();

    const failStream = vi.fn(async () => ({
      cancel: vi.fn(async () => undefined),
      async *[Symbol.asyncIterator]() {
        yield {
          type: 'failed',
          reasonCode: 'SLOT_UNAVAILABLE',
          actionHint: 'Configure sync_architect in Nimi Center',
        };
      },
    }));

    const outcomeFailed = await runSyncArchitect({
      cluster,
      prompt: 'Diagnose sync conflicts',
      requireRuntimeFn: async () => ({
        ok: true,
        scope: {
          signal: controller.signal,
          client: { ai: { text: { streamTurn: failStream } } },
        } as never,
      }),
    });

    expect(outcomeFailed.status).toBe('failed');
    if (outcomeFailed.status === 'failed') {
      expect(outcomeFailed.message).toContain('SLOT_UNAVAILABLE');
    }

    const proseStream = vi.fn(async () => ({
      cancel: vi.fn(async () => undefined),
      async *[Symbol.asyncIterator]() {
        yield { type: 'delta', text: 'Not JSON at all' };
        yield { type: 'completed', finishReason: 'stop' };
      },
    }));

    const outcomeUnparseable = await runSyncArchitect({
      cluster,
      prompt: 'Diagnose sync conflicts',
      requireRuntimeFn: async () => ({
        ok: true,
        scope: {
          signal: controller.signal,
          client: { ai: { text: { streamTurn: proseStream } } },
        } as never,
      }),
    });

    expect(outcomeUnparseable.status).toBe('failed');
  });
});
