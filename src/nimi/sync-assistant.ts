import {
  isNimiConnectionRequiredResult,
  requireNimiRuntime,
  type NimiRequireRuntimeBlockedResult,
} from '@nimiplatform/app-shell';
import type { NimiLocalAppTextMessage } from '@nimiplatform/sdk';
import type { SyncthingDiagnosticsSnapshot } from './syncthing-api.js';

export const SYNC_ARCHITECT_SLOT_ID = 'sync_architect';

export type SyncthingAiMode = 'diagnose' | 'stignore';

export type SyncthingAiRunResult =
  | {
      readonly status: 'completed';
      readonly text: string;
      readonly extractedStignore: string | null;
    }
  | {
      readonly status: 'canceled';
      readonly text: string;
    }
  | {
      readonly status: 'connection-required';
      readonly blocked: NimiRequireRuntimeBlockedResult;
    }
  | {
      readonly status: 'failed';
      readonly message: string;
      readonly text: string;
    };

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export function formatLiveSnapshotDigest(snapshot: SyncthingDiagnosticsSnapshot): string {
  const lines: string[] = [
    `Local Device: ${snapshot.deviceId} (short: ${snapshot.shortDeviceId})`,
    `Syncthing Version: ${snapshot.longVersion}`,
    `Uptime: ${snapshot.uptimeSeconds}s`,
    `Peers: ${snapshot.connectedPeerCount} connected / ${snapshot.configuredPeerCount} configured`,
  ];

  if (snapshot.peers.length > 0) {
    lines.push('Configured Peers:');
    for (const peer of snapshot.peers) {
      lines.push(
        `- ${peer.name} (${peer.deviceId.slice(0, 7)}): ${peer.connected ? `connected (${peer.type || 'unknown'} ${peer.address})` : peer.paused ? 'paused' : 'disconnected'}`,
      );
    }
  } else {
    lines.push('Configured Peers: none');
  }

  lines.push(`Configured Folders (${snapshot.folders.length}):`);
  if (snapshot.folders.length === 0) {
    lines.push('- none configured yet');
  } else {
    for (const folder of snapshot.folders) {
      const ignoreCount = folder.ignoreLines.filter((l) => l.trim() && !l.trim().startsWith('//')).length;
      lines.push(
        `- [${folder.id}] "${folder.label}" | path=${folder.path} | type=${folder.type} | state=${folder.state}${folder.paused ? ' (paused)' : ''} | sharedPeers=${folder.sharedDeviceCount} | local=${folder.localFiles} files (${formatBytes(folder.localBytes)}) | global=${folder.globalFiles} files (${formatBytes(folder.globalBytes)}) | need=${folder.needFiles} files (${formatBytes(folder.needBytes)}) | errors=${folder.errors} | pullErrors=${folder.pullErrors} | versioning=${folder.versioningType} | fsWatcher=${folder.fsWatcherEnabled ? 'on' : 'off'} | ignoreRules=${ignoreCount}${folder.error ? ` | folderError="${folder.error}"` : ''}`,
      );
    }
  }

  if (snapshot.systemErrors.length > 0) {
    lines.push(`System Errors (${snapshot.systemErrors.length}):`);
    for (const err of snapshot.systemErrors.slice(-15)) {
      lines.push(`- [${err.when}] ${err.message}`);
    }
  } else {
    lines.push('System Errors: none');
  }

  return lines.join('\n');
}

export function buildDiagnosticsMessages(
  snapshot: SyncthingDiagnosticsSnapshot,
  userQuestion = '',
): NimiLocalAppTextMessage[] {
  const digest = formatLiveSnapshotDigest(snapshot);
  const systemText = [
    'You are the Nimi Sync Diagnostics Assistant embedded alongside a live local Syncthing daemon.',
    'Analyze strictly the live Syncthing REST snapshot provided below.',
    'Rules:',
    '- Ground every observation in the actual Device ID, folders, file counts, states, peer connections, and system errors in the snapshot.',
    '- Never invent folders, peers, errors, or transfer rates that do not exist in the snapshot.',
    '- Highlight concrete sync risks (out-of-sync items, pull errors, system errors, paused folders, missing versioning, disconnected peers, or unconfigured folders) and give actionable next steps in the Syncthing UI.',
    '- Keep your response concise using clear markdown headings and short bullet points (~150-300 words).',
    '',
    'Live Syncthing Telemetry Snapshot:',
    digest,
  ].join('\n');

  const userText = userQuestion.trim()
    || 'Diagnose my live Syncthing folders, peer connectivity, and system errors, and recommend the top concrete actions to keep sync healthy.';

  return [
    { role: 'system', text: systemText },
    { role: 'user', text: userText },
  ];
}

export function buildStignoreMessages(
  snapshot: SyncthingDiagnosticsSnapshot,
  userRequest: string,
  targetFolderId?: string,
): NimiLocalAppTextMessage[] {
  const targetFolder = targetFolderId
    ? snapshot.folders.find((f) => f.id === targetFolderId)
    : undefined;

  const folderContext = targetFolder
    ? [
        `Target Folder: [${targetFolder.id}] "${targetFolder.label}"`,
        `Path: ${targetFolder.path}`,
        `Type: ${targetFolder.type}, Versioning: ${targetFolder.versioningType}`,
        `Current .stignore lines (${targetFolder.ignoreLines.length}):`,
        targetFolder.ignoreLines.length > 0 ? targetFolder.ignoreLines.join('\n') : '(empty)',
      ].join('\n')
    : 'Target Folder: standalone .stignore ruleset (not yet bound to a specific folder).';

  const systemText = [
    'You are the Syncthing .stignore Specialist embedded in Syncthing Desktop.',
    'Generate authentic, ready-to-apply Syncthing .stignore rules following official Syncthing ignore syntax.',
    'Strict Syntax Rules:',
    '- Output a brief 1-2 sentence explanation followed by a SINGLE fenced ```stignore code block containing ONLY valid Syncthing .stignore lines.',
    '- Use `//` for comments inside .stignore (NEVER `#`, which is reserved for directives like `#include` and `#escape=`).',
    '- Remember Syncthing evaluates patterns top-to-bottom (first match wins), so `!` negation exceptions MUST appear BEFORE broader ignore patterns.',
    '- Use `(?d)` prefix for disposable caches/build directories/OS junk (like `(?d).DS_Store`, `(?d)Thumbs.db`, `(?d)node_modules`) so Syncthing can remove parent directories cleanly.',
    '- Use `(?i)` for case-insensitive matching where helpful, `/` for folder-root anchored paths, and `**` for recursive globs.',
    '- Do NOT invent `#include` files that do not exist.',
    '',
    folderContext,
  ].join('\n');

  return [
    { role: 'system', text: systemText },
    { role: 'user', text: userRequest.trim() },
  ];
}

export function extractStignoreFromAiOutput(text: string): string | null {
  const fencedMatches = [...text.matchAll(/```(?:stignore|gitignore|text|txt)?\s*\r?\n([\s\S]*?)```/giu)];
  if (fencedMatches.length > 0) {
    const candidate = fencedMatches[fencedMatches.length - 1]?.[1]?.trim() ?? '';
    return candidate ? normalizeStignoreText(candidate) : null;
  }
  return null;
}

export function normalizeStignoreText(raw: string): string {
  return raw
    .replace(/\r\n/gu, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();
}

export function parseStignoreLines(raw: string): string[] {
  const normalized = normalizeStignoreText(raw);
  if (!normalized) {
    return [];
  }
  return normalized.split('\n');
}

export interface RunSyncthingAiStreamOptions {
  readonly mode: SyncthingAiMode;
  readonly promptText: string;
  readonly snapshot: SyncthingDiagnosticsSnapshot;
  readonly targetFolderId?: string;
  readonly signal?: AbortSignal;
  readonly onDelta?: (accumulatedText: string) => void;
  readonly requireRuntime?: typeof requireNimiRuntime;
}

export async function runSyncthingAiStream(
  options: RunSyncthingAiStreamOptions,
): Promise<SyncthingAiRunResult> {
  const requireRuntime = options.requireRuntime ?? requireNimiRuntime;
  const featureName = options.mode === 'diagnose'
    ? 'Sync Diagnostics'
    : '.stignore Generator';

  const runtimeResult = await requireRuntime({
    feature: featureName,
    action: 'ai',
    slotId: SYNC_ARCHITECT_SLOT_ID,
  });

  if (isNimiConnectionRequiredResult(runtimeResult)) {
    return {
      status: 'connection-required',
      blocked: runtimeResult,
    };
  }

  if (!runtimeResult.ok) {
    return {
      status: 'failed',
      message: 'Nimi Runtime is unavailable.',
      text: '',
    };
  }

  const { scope } = runtimeResult;
  if (options.signal?.aborted || scope.signal.aborted) {
    return { status: 'canceled', text: '' };
  }

  const messages = options.mode === 'diagnose'
    ? buildDiagnosticsMessages(options.snapshot, options.promptText)
    : buildStignoreMessages(options.snapshot, options.promptText, options.targetFolderId);

  const stream = await scope.client.ai.text.streamTurn({
    selection: { slotId: SYNC_ARCHITECT_SLOT_ID },
    messages,
    temperature: options.mode === 'stignore' ? 0.15 : 0.3,
    maxTokens: options.mode === 'stignore' ? 1600 : 1400,
  });

  let accumulated = '';
  let canceled = false;

  const cancelStream = (): void => {
    if (canceled) return;
    canceled = true;
    void Promise.resolve(stream.cancel()).catch(() => undefined);
  };

  options.signal?.addEventListener('abort', cancelStream, { once: true });
  scope.signal.addEventListener('abort', cancelStream, { once: true });

  try {
    for await (const event of stream) {
      if (canceled || options.signal?.aborted || scope.signal.aborted) {
        cancelStream();
        return { status: 'canceled', text: accumulated };
      }

      if (event.type === 'delta') {
        accumulated += event.text;
        options.onDelta?.(accumulated);
      } else if (event.type === 'failed') {
        return {
          status: 'failed',
          message: event.actionHint || event.reasonCode || 'AI generation failed.',
          text: accumulated,
        };
      } else if (event.type === 'completed') {
        break;
      }
    }

    if (canceled || options.signal?.aborted || scope.signal.aborted) {
      return { status: 'canceled', text: accumulated };
    }

    const extractedStignore = options.mode === 'stignore'
      ? extractStignoreFromAiOutput(accumulated)
      : null;

    return {
      status: 'completed',
      text: accumulated,
      extractedStignore,
    };
  } catch (error) {
    if (canceled || options.signal?.aborted || scope.signal.aborted) {
      return { status: 'canceled', text: accumulated };
    }
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : 'AI request failed.',
      text: accumulated,
    };
  } finally {
    options.signal?.removeEventListener('abort', cancelStream);
    scope.signal.removeEventListener('abort', cancelStream);
  }
}
