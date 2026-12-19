import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FolderPlus,
  Loader2,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { compileStignore } from '@/core/stignore';
import type { SyncthingClusterState } from '@/core/types';
import {
  runSyncArchitect,
  SAMPLE_ARCHITECT_PROMPT,
  SYNC_ARCHITECT_SLOT_ID,
  type SyncArchitectDraft,
} from '@/nimi/architect';
import type { RequireRuntimeFn } from '@/nimi/runtime';

interface AiArchitectDrawerProps {
  readonly open: boolean;
  readonly cluster: SyncthingClusterState;
  readonly onClose: () => void;
  readonly onApplyDraft: (draft: SyncArchitectDraft) => void;
  readonly requireRuntimeFn?: RequireRuntimeFn;
}

export const AiArchitectDrawer: React.FC<AiArchitectDrawerProps> = ({
  open,
  cluster,
  onClose,
  onApplyDraft,
  requireRuntimeFn,
}) => {
  const [prompt, setPrompt] = React.useState('');
  const [running, setRunning] = React.useState(false);
  const [streamPreview, setStreamPreview] = React.useState('');
  const [draft, setDraft] = React.useState<SyncArchitectDraft | null>(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [savedNotice, setSavedNotice] = React.useState<string | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);

  React.useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  if (!open) return null;

  const compiledDraftIgnore = draft
    ? compileStignore(draft.stignoreLines.join('\n'))
    : null;

  const handleGenerate = async () => {
    const clean = prompt.trim();
    if (!clean) {
      setErrorMessage('Enter a sync diagnostic or .stignore prompt, or click the sample chip.');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setRunning(true);
    setErrorMessage(null);
    setSavedNotice(null);
    setDraft(null);
    setStreamPreview('');

    const outcome = await runSyncArchitect({
      cluster,
      prompt: clean,
      signal: controller.signal,
      requireRuntimeFn,
      onDelta: (_delta, accumulated) => {
        setStreamPreview(accumulated);
      },
    });

    if (abortRef.current === controller) {
      abortRef.current = null;
    }
    setRunning(false);

    if (outcome.status === 'completed') {
      setDraft(outcome.draft);
      setStreamPreview('');
    } else if (outcome.status === 'failed') {
      setErrorMessage(outcome.message);
    } else if (outcome.status === 'connection-required') {
      // <nimi-shell> opens Nimi Center with contextual guidance; show concise inline info if silent
      if (!outcome.blocked.prompted) {
        setErrorMessage(
          'Connect a Nimi Runtime model in Nimi Center to run AI Sync Diagnostics & .stignore Architect.',
        );
      }
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setRunning(false);
  };

  const handleApply = () => {
    if (!draft) return;
    onApplyDraft(draft);
    setSavedNotice(`Applied "${draft.folderLabel}" to cluster workspace.`);
  };

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-slate-950/40 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="AI Sync Diagnostics and .stignore Architect"
    >
      <div
        data-testid="sy-ai-drawer"
        className="flex h-full w-full max-w-xl flex-col border-l shadow-2xl"
        style={{
          backgroundColor: 'var(--sy-surface)',
          borderColor: 'var(--sy-border-strong)',
        }}
      >
        {/* Header with Model Pill */}
        <div
          className="flex items-start justify-between gap-3 border-b px-5 py-4"
          style={{ borderColor: 'var(--sy-border)' }}
        >
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4" style={{ color: 'var(--sy-accent)' }} />
              <h2 className="text-sm font-bold">
                AI Sync Diagnostics &amp; `.stignore` Architect
              </h2>
            </div>
            <div className="flex items-center gap-2">
              <nimi-model-pill slot-id={SYNC_ARCHITECT_SLOT_ID}></nimi-model-pill>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 hover:opacity-80"
            style={{ color: 'var(--sy-text-muted)' }}
            aria-label="Close AI Sync Architect drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="sy-ai-prompt-input"
                className="text-xs font-semibold"
                style={{ color: 'var(--sy-text-secondary)' }}
              >
                Describe a folder topology, `.stignore` goal, or conflict scenario
              </label>
              <button
                type="button"
                data-testid="sy-ai-sample-btn"
                onClick={() => {
                  setPrompt(SAMPLE_ARCHITECT_PROMPT);
                  setErrorMessage(null);
                  setSavedNotice(null);
                }}
                className="rounded-full border px-2.5 py-1 text-[11px] font-semibold transition hover:opacity-85"
                style={{
                  backgroundColor: 'var(--sy-accent-soft)',
                  borderColor: 'var(--sy-accent-border)',
                  color: 'var(--sy-accent)',
                }}
              >
                Use Sample Prompt
              </button>
            </div>

            <textarea
              id="sy-ai-prompt-input"
              data-testid="sy-ai-input"
              rows={4}
              value={prompt}
              onChange={(e) => {
                setPrompt(e.target.value);
                if (errorMessage) setErrorMessage(null);
              }}
              placeholder="e.g. Design a shared Rust & Web dev folder with optimal .stignore rules, versioning, and conflict-prevention advice..."
              className="w-full rounded-xl border p-3 text-xs leading-relaxed outline-none focus:ring-2 focus:ring-sky-500/40"
              style={{
                backgroundColor: 'var(--sy-surface-alt)',
                borderColor: 'var(--sy-border-strong)',
              }}
            />

            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="sy-ai-generate-btn"
                disabled={running}
                onClick={() => void handleGenerate()}
                className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-55"
                style={{ backgroundColor: '#0882C8' }}
              >
                {running ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Designing Profile…
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" /> Generate Diagnostics &amp; `.stignore`
                  </>
                )}
              </button>

              {running && (
                <button
                  type="button"
                  onClick={handleCancel}
                  className="inline-flex items-center gap-1 rounded-xl border px-3 py-2 text-xs font-semibold"
                  style={{
                    borderColor: 'var(--sy-border-strong)',
                    color: 'var(--sy-text-secondary)',
                  }}
                >
                  <Square className="h-3 w-3" /> Stop
                </button>
              )}
            </div>
          </div>

          {/* Error Banner */}
          {errorMessage && (
            <div
              data-testid="sy-ai-error"
              role="alert"
              className="flex items-start gap-2 rounded-xl border px-3.5 py-3 text-xs font-medium"
              style={{
                backgroundColor: 'var(--sy-danger-soft)',
                borderColor: 'var(--sy-danger)',
                color: 'var(--sy-danger)',
              }}
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Streaming Preview */}
          {running && streamPreview && (
            <div
              className="rounded-xl border p-3"
              style={{
                backgroundColor: 'var(--sy-code-bg)',
                borderColor: 'var(--sy-border)',
              }}
            >
              <div className="mb-1 text-[11px] font-semibold" style={{ color: 'var(--sy-accent)' }}>
                Streaming Structured Architecture…
              </div>
              <pre
                className="font-mono-tech max-h-52 overflow-auto whitespace-pre-wrap text-[11px]"
                style={{ color: 'var(--sy-text-secondary)' }}
              >
                {streamPreview}
              </pre>
            </div>
          )}

          {/* Structured Draft Result */}
          {draft && (
            <div
              className="space-y-3 rounded-2xl border p-4"
              style={{
                backgroundColor: 'var(--sy-surface-alt)',
                borderColor: 'var(--sy-accent-border)',
              }}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold">{draft.folderLabel}</h3>
                  <p className="font-mono-tech text-[11px]" style={{ color: 'var(--sy-text-muted)' }}>
                    id: {draft.folderId} · {draft.folderPath}
                  </p>
                </div>
                <div className="flex gap-1.5 text-[10px] font-semibold uppercase">
                  <span
                    className="rounded px-2 py-0.5"
                    style={{
                      backgroundColor: 'var(--sy-accent-soft)',
                      color: 'var(--sy-accent)',
                    }}
                  >
                    {draft.folderType}
                  </span>
                  <span
                    className="rounded px-2 py-0.5"
                    style={{
                      backgroundColor: 'var(--sy-surface-elevated)',
                      color: 'var(--sy-text-secondary)',
                    }}
                  >
                    {draft.versioning}
                  </span>
                </div>
              </div>

              <p className="text-xs leading-relaxed" style={{ color: 'var(--sy-text-secondary)' }}>
                {draft.diagnosticSummary}
              </p>

              {draft.recommendations.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[11px] font-semibold uppercase" style={{ color: 'var(--sy-text-muted)' }}>
                    Diagnostic Recommendations
                  </div>
                  <ul className="list-disc space-y-1 pl-4 text-xs" style={{ color: 'var(--sy-text-secondary)' }}>
                    {draft.recommendations.map((rec, idx) => (
                      <li key={idx}>{rec}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-semibold">
                  <span style={{ color: 'var(--sy-text-muted)' }}>Generated `.stignore` Profile</span>
                  <span className="font-mono-tech" style={{ color: 'var(--sy-success)' }}>
                    {compiledDraftIgnore?.rules.length ?? 0} compiled rules
                  </span>
                </div>
                <pre
                  className="font-mono-tech max-h-48 overflow-auto rounded-xl border p-3 text-[11px] leading-relaxed"
                  style={{
                    backgroundColor: 'var(--sy-code-bg)',
                    borderColor: 'var(--sy-border)',
                    color: 'var(--sy-text)',
                  }}
                >
                  {draft.stignoreLines.join('\n')}
                </pre>
              </div>

              {savedNotice && (
                <div
                  className="flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--sy-success-soft)',
                    borderColor: 'var(--sy-success)',
                    color: 'var(--sy-success)',
                  }}
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{savedNotice}</span>
                </div>
              )}

              <button
                type="button"
                data-testid="sy-ai-save-btn"
                onClick={handleApply}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold text-white transition hover:brightness-110"
                style={{ backgroundColor: '#0f9d68' }}
              >
                <FolderPlus className="h-4 w-4" />
                Apply Sync Folder / `.stignore` Profile
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
