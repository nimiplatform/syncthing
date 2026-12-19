import type {
  NimiLocalAppTextMessage,
  NimiLocalAppTextTurnEvent,
  NimiLocalAppTextTurnInput,
} from '@nimiplatform/sdk/app';
import { countActiveStignoreRules } from '@/core/stignore';
import type {
  FolderType,
  SyncthingClusterState,
  VersioningType,
} from '@/core/types';
import {
  isNimiConnectionRequiredResult,
  registerActiveNimiOperation,
  requireNimiRuntime,
  type NimiRequireRuntimeBlockedResult,
  type RequireRuntimeFn,
} from './runtime';

export const SYNC_ARCHITECT_SLOT_ID = 'sync_architect';
export const ARCHITECT_MAX_TOKENS = 2048;

export const SAMPLE_ARCHITECT_PROMPT =
  'Design a cross-platform "Rust & TypeScript Lab" sync folder shared with ThinkPad X1 and Home NAS Vault: craft a real .stignore skipping target/, node_modules, .vite, and (?d)(?i)thumbs.db while force-allowing !.env.example and !/docs/dist/**, pick optimal versioning, and diagnose conflict risks.';

export interface SyncArchitectDraft {
  readonly folderId: string;
  readonly folderLabel: string;
  readonly folderPath: string;
  readonly folderType: FolderType;
  readonly versioning: VersioningType;
  readonly rescanIntervalS: number;
  readonly stignoreLines: readonly string[];
  readonly sampleTestPaths: readonly string[];
  readonly diagnosticSummary: string;
  readonly recommendations: readonly string[];
  readonly rawText: string;
}

export type SyncArchitectOutcome =
  | { readonly status: 'completed'; readonly draft: SyncArchitectDraft }
  | { readonly status: 'cancelled'; readonly partialText: string }
  | {
      readonly status: 'connection-required';
      readonly blocked: NimiRequireRuntimeBlockedResult;
    }
  | {
      readonly status: 'failed';
      readonly message: string;
      readonly partialText: string;
    };

const ALLOWED_FOLDER_TYPES = new Set<FolderType>([
  'sendreceive',
  'sendonly',
  'receiveonly',
  'receiveencrypted',
]);

const ALLOWED_VERSIONINGS = new Set<VersioningType>([
  'none',
  'simple',
  'staggered',
  'trashcan',
]);

function tryParseJsonObject(candidate: string): Record<string, unknown> | null {
  const attempt = (raw: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return null;
    } catch {
      return null;
    }
  };

  const direct = attempt(candidate);
  if (direct) return direct;

  // Tolerate trailing commas inside objects/arrays from LLM JSON outputs
  const noTrailingComma = candidate.replace(/,\s*([}\]])/g, '$1');
  return attempt(noTrailingComma);
}

/**
 * Extracts a JSON object from raw model output (direct JSON, fenced ```json blocks,
 * or balanced outer braces surrounded by prose). Returns `null` if no valid JSON object exists.
 */
export function extractStructuredJsonObject(
  rawText: string,
): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // Prefer fenced ```json blocks first
  const fenceMatches: Array<{ lang: string; body: string }> = [];
  const fenceRe = /```([a-zA-Z0-9_-]*)\s*([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = fenceRe.exec(trimmed)) !== null) {
    fenceMatches.push({
      lang: (match[1] ?? '').toLowerCase(),
      body: (match[2] ?? '').trim(),
    });
  }
  fenceMatches.sort((a, b) => (b.lang === 'json' ? 1 : 0) - (a.lang === 'json' ? 1 : 0));

  for (const fence of fenceMatches) {
    const parsed = tryParseJsonObject(fence.body);
    if (parsed) return parsed;
  }

  const direct = tryParseJsonObject(trimmed);
  if (direct) return direct;

  // Scan for the first balanced {...} JSON object
  const start = trimmed.indexOf('{');
  if (start !== -1) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < trimmed.length; i += 1) {
      const ch = trimmed[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          const parsed = tryParseJsonObject(trimmed.slice(start, i + 1));
          if (parsed) return parsed;
          break;
        }
      }
    }

    const lastBrace = trimmed.lastIndexOf('}');
    if (lastBrace > start) {
      const parsed = tryParseJsonObject(trimmed.slice(start, lastBrace + 1));
      if (parsed) return parsed;
    }
  }

  return null;
}

function slugifyFolderId(raw: string): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return slug || 'sync-profile';
}

function normalizeStringArray(value: unknown, maxItems: number): string[] {
  if (typeof value === 'string') {
    return value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, maxItems);
  }
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim())
    .slice(0, maxItems);
}

/**
 * Strictly parses a structured JSON response from the `sync_architect` slot.
 * Never fabricates a fake profile from empty or non-JSON prose.
 */
export function parseSyncArchitectResponse(rawText: string): SyncArchitectDraft | null {
  const obj = extractStructuredJsonObject(rawText);
  if (!obj) return null;

  const folderLabel =
    typeof obj.folderLabel === 'string' && obj.folderLabel.trim()
      ? obj.folderLabel.trim().slice(0, 64)
      : typeof obj.label === 'string' && obj.label.trim()
        ? obj.label.trim().slice(0, 64)
        : '';

  const stignoreLines = normalizeStringArray(
    obj.stignoreLines ?? obj.stignore ?? obj.ignorePatterns ?? obj.rules,
    40,
  );

  if (!folderLabel || stignoreLines.length === 0) {
    return null;
  }

  const rawFolderId =
    typeof obj.folderId === 'string' && obj.folderId.trim()
      ? obj.folderId.trim()
      : folderLabel;
  const folderId = slugifyFolderId(rawFolderId);

  const folderPath =
    typeof obj.folderPath === 'string' && obj.folderPath.trim()
      ? obj.folderPath.trim().slice(0, 120)
      : typeof obj.path === 'string' && obj.path.trim()
        ? obj.path.trim().slice(0, 120)
        : `~/Sync/${folderLabel.replace(/\s+/g, '')}`;

  const rawType =
    typeof obj.folderType === 'string'
      ? (obj.folderType.trim().toLowerCase() as FolderType)
      : typeof obj.type === 'string'
        ? (obj.type.trim().toLowerCase() as FolderType)
        : 'sendreceive';
  const folderType: FolderType = ALLOWED_FOLDER_TYPES.has(rawType)
    ? rawType
    : 'sendreceive';

  const rawVersioning =
    typeof obj.versioning === 'string'
      ? (obj.versioning.trim().toLowerCase() as VersioningType)
      : 'staggered';
  const versioning: VersioningType = ALLOWED_VERSIONINGS.has(rawVersioning)
    ? rawVersioning
    : 'staggered';

  const rescanIntervalS =
    typeof obj.rescanIntervalS === 'number' &&
    Number.isFinite(obj.rescanIntervalS) &&
    obj.rescanIntervalS >= 60 &&
    obj.rescanIntervalS <= 86_400
      ? Math.round(obj.rescanIntervalS)
      : 3600;

  const diagnosticSummary =
    typeof obj.diagnosticSummary === 'string' && obj.diagnosticSummary.trim()
      ? obj.diagnosticSummary.trim().slice(0, 400)
      : typeof obj.summary === 'string' && obj.summary.trim()
        ? obj.summary.trim().slice(0, 400)
        : `Generated Syncthing folder profile "${folderLabel}" with ${stignoreLines.length} .stignore lines.`;

  const recommendations = normalizeStringArray(
    obj.recommendations ?? obj.diagnostics ?? obj.tips,
    6,
  );

  const sampleTestPaths = normalizeStringArray(
    obj.sampleTestPaths ?? obj.testPaths,
    10,
  );

  return {
    folderId,
    folderLabel,
    folderPath,
    folderType,
    versioning,
    rescanIntervalS,
    stignoreLines,
    sampleTestPaths:
      sampleTestPaths.length > 0
        ? sampleTestPaths
        : ['README.md', '.env.example', 'node_modules/pkg/index.js', 'Thumbs.db'],
    diagnosticSummary,
    recommendations:
      recommendations.length > 0
        ? recommendations
        : ['Verify first-match-wins negation lines remain above broad ignore rules.'],
    rawText: rawText.trim(),
  };
}

export function buildSyncArchitectMessages(input: {
  readonly cluster: SyncthingClusterState;
  readonly prompt: string;
}): readonly NimiLocalAppTextMessage[] {
  const { cluster, prompt } = input;
  const remotePeers = cluster.devices.filter((d) => d.role === 'remote');
  const unresolvedConflicts = cluster.conflicts.filter((c) => !c.resolved);

  const systemPrompt = [
    'You are the Syncthing AI Sync Diagnostics & .stignore Architect.',
    'Analyze the user prompt and existing Syncthing mesh topology to design a practical sync folder profile and authentic Syncthing .stignore ruleset.',
    'Remember Syncthing .stignore semantics: first-match-wins, ! negation goes ABOVE broader ignores, (?i) is case-insensitive, (?d) marks OS junk deletable, / anchors to folder root, ** matches recursively, and // starts comments.',
    'Respond ONLY with a single valid JSON object matching this exact schema (no markdown explanation outside JSON):',
    '{"folderId":"kebab-id","folderLabel":"Human Folder Name","folderPath":"~/Sync/Path","folderType":"sendreceive|sendonly|receiveonly|receiveencrypted","versioning":"staggered|simple|trashcan|none","rescanIntervalS":3600,"diagnosticSummary":"2-sentence diagnostic assessment","recommendations":["Actionable tip 1","Actionable tip 2"],"stignoreLines":["// Comment","!negated-rule","(?d)(?i)thumbs.db","pattern/"],"sampleTestPaths":["path/that/syncs.md","path/that/ignores.tmp"]}',
  ].join('\n');

  const peerSummary = remotePeers
    .map(
      (p) =>
        `- ${p.name} (${p.shortId}): ${p.transport.toUpperCase()} ${p.tlsVersion}, status=${p.paused ? 'paused' : p.status}, latency=${p.latencyMs}ms`,
    )
    .join('\n');

  const folderSummary = cluster.folders
    .map(
      (f) =>
        `- ${f.label} (${f.id}, ${f.type}, versioning=${f.versioning}, rules=${countActiveStignoreRules(f.stignore)}, paused=${f.paused})`,
    )
    .join('\n');

  const userPrompt = [
    `Local Cluster Devices (${remotePeers.length} remote peers):`,
    peerSummary || '- None configured',
    '',
    `Existing Folders (${cluster.folders.length}):`,
    folderSummary || '- None configured',
    '',
    `Unresolved Conflicts: ${unresolvedConflicts.length}`,
    '',
    `Architect Request: ${prompt.trim() || SAMPLE_ARCHITECT_PROMPT}`,
  ].join('\n');

  return [
    { role: 'system', text: systemPrompt },
    { role: 'user', text: userPrompt },
  ];
}

/**
 * Invokes the on-demand `sync_architect` (`text.generate`) slot via Nimi Runtime.
 * Gates cleanly with `requireNimiRuntime` (omitting `action`) and never fakes success.
 */
export async function runSyncArchitect(options: {
  readonly cluster: SyncthingClusterState;
  readonly prompt: string;
  readonly signal?: AbortSignal;
  readonly onDelta?: (delta: string, accumulated: string) => void;
  readonly requireRuntimeFn?: RequireRuntimeFn;
}): Promise<SyncArchitectOutcome> {
  const cleanPrompt = options.prompt.trim();
  if (!cleanPrompt) {
    return {
      status: 'failed',
      message: 'Enter a sync topology or .stignore request before generating.',
      partialText: '',
    };
  }

  const requireFn = options.requireRuntimeFn ?? requireNimiRuntime;
  const runtime = await requireFn({
    feature: 'AI Sync Diagnostics & .stignore Architect',
    slotId: SYNC_ARCHITECT_SLOT_ID,
    ...(options.signal ? { signal: options.signal } : {}),
  });

  if (isNimiConnectionRequiredResult(runtime) || !runtime.ok) {
    return { status: 'connection-required', blocked: runtime };
  }

  const { scope } = runtime;
  if (scope.signal.aborted || options.signal?.aborted) {
    return { status: 'cancelled', partialText: '' };
  }

  let cancelled = false;
  let cancelStreamFn: (() => Promise<void>) | null = null;
  const triggerCancel = () => {
    if (cancelled) return;
    cancelled = true;
    void cancelStreamFn?.().catch(() => undefined);
  };

  const unregister = registerActiveNimiOperation(triggerCancel);
  options.signal?.addEventListener('abort', triggerCancel, { once: true });
  scope.signal.addEventListener('abort', triggerCancel, { once: true });

  let accumulated = '';
  try {
    const turnInput: NimiLocalAppTextTurnInput = {
      selection: { slotId: SYNC_ARCHITECT_SLOT_ID },
      messages: [
        ...buildSyncArchitectMessages({
          cluster: options.cluster,
          prompt: cleanPrompt,
        }),
      ],
      maxTokens: ARCHITECT_MAX_TOKENS,
      temperature: 0.3,
    };

    const stream = await scope.client.ai.text.streamTurn(turnInput);
    cancelStreamFn = () => stream.cancel();

    if (cancelled || scope.signal.aborted || options.signal?.aborted) {
      await stream.cancel().catch(() => undefined);
      return { status: 'cancelled', partialText: accumulated };
    }

    for await (const event of stream as AsyncIterable<NimiLocalAppTextTurnEvent>) {
      if (cancelled || scope.signal.aborted || options.signal?.aborted) {
        await stream.cancel().catch(() => undefined);
        return { status: 'cancelled', partialText: accumulated };
      }

      if (event.type === 'delta' && event.text) {
        accumulated += event.text;
        options.onDelta?.(event.text, accumulated);
      } else if (event.type === 'failed') {
        const hint = event.actionHint ? ` (${event.actionHint})` : '';
        return {
          status: 'failed',
          message: `${event.reasonCode || 'AI Sync Architect failed'}${hint}`,
          partialText: accumulated,
        };
      } else if (event.type === 'completed') {
        break;
      }
    }

    if (cancelled) {
      return { status: 'cancelled', partialText: accumulated };
    }

    const draft = parseSyncArchitectResponse(accumulated);
    if (!draft) {
      return {
        status: 'failed',
        message:
          'Model response did not contain a valid Syncthing folder & .stignore JSON profile. Please refine your prompt and retry.',
        partialText: accumulated,
      };
    }

    return { status: 'completed', draft };
  } catch (error) {
    if (cancelled || scope.signal.aborted || options.signal?.aborted) {
      return { status: 'cancelled', partialText: accumulated };
    }
    if (isNimiConnectionRequiredResult(error)) {
      return { status: 'connection-required', blocked: error };
    }
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error),
      partialText: accumulated,
    };
  } finally {
    unregister();
    options.signal?.removeEventListener('abort', triggerCancel);
    scope.signal.removeEventListener('abort', triggerCancel);
  }
}
