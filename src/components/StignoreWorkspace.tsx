import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  EyeOff,
  FileWarning,
  Info,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  compileStignore,
  evaluateStignorePath,
  STIGNORE_PRESETS,
  type StignoreEvalResult,
} from '@/core/stignore';
import type { SyncFolder } from '@/core/types';

interface StignoreWorkspaceProps {
  readonly folders: readonly SyncFolder[];
  readonly activeFolderId: string;
  readonly onSelectFolder: (folderId: string) => void;
  readonly onUpdateFolderStignore: (folderId: string, nextStignore: string) => void;
  readonly onAddSamplePath: (folderId: string, path: string) => void;
  readonly onRemoveSamplePath: (folderId: string, path: string) => void;
}

function verdictStyle(result: StignoreEvalResult): {
  label: string;
  bg: string;
  fg: string;
} {
  switch (result.verdict) {
    case 'ignored':
      return { label: 'IGNORED', bg: 'var(--sy-danger-soft)', fg: 'var(--sy-danger)' };
    case 'ignored-deletable':
      return { label: 'IGNORED (?d)', bg: 'var(--sy-purple-soft)', fg: 'var(--sy-purple)' };
    case 'allowed-negated':
      return { label: 'ALLOWED (!)', bg: 'var(--sy-success-soft)', fg: 'var(--sy-success)' };
    case 'ignored-internal':
      return {
        label: 'INTERNAL',
        bg: 'var(--sy-surface-elevated)',
        fg: 'var(--sy-text-muted)',
      };
    case 'synced-default':
      return { label: 'SYNCED', bg: 'var(--sy-accent-soft)', fg: 'var(--sy-accent)' };
  }
}

export const StignoreWorkspace: React.FC<StignoreWorkspaceProps> = ({
  folders,
  activeFolderId,
  onSelectFolder,
  onUpdateFolderStignore,
  onAddSamplePath,
  onRemoveSamplePath,
}) => {
  const activeFolder =
    folders.find((f) => f.id === activeFolderId) ?? folders[0];
  const [customPathInput, setCustomPathInput] = React.useState('');
  const [expandedPath, setExpandedPath] = React.useState<string | null>(null);

  const compiled = React.useMemo(
    () => compileStignore(activeFolder?.stignore ?? ''),
    [activeFolder?.stignore],
  );

  const liveInputResult = React.useMemo(() => {
    const trimmed = customPathInput.trim();
    if (!trimmed) return null;
    return evaluateStignorePath(compiled, trimmed);
  }, [compiled, customPathInput]);

  const evaluatedSamplePaths = React.useMemo(
    () =>
      (activeFolder?.samplePaths ?? []).map((p) => ({
        rawPath: p,
        result: evaluateStignorePath(compiled, p),
      })),
    [activeFolder?.samplePaths, compiled],
  );

  if (!activeFolder) return null;

  const lineCount = activeFolder.stignore.split(/\r?\n/).length;
  const errorIssues = compiled.issues.filter((i) => i.severity === 'error');
  const infoIssues = compiled.issues.filter((i) => i.severity === 'info');

  const handleAddCustomPath = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = customPathInput.trim();
    if (!trimmed) return;
    onAddSamplePath(activeFolder.id, trimmed);
    setExpandedPath(trimmed);
    setCustomPathInput('');
  };

  const handleApplyPreset = (presetContent: string) => {
    const current = activeFolder.stignore.trim();
    const merged = current ? `${current}\n\n${presetContent}` : presetContent;
    onUpdateFolderStignore(activeFolder.id, merged);
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 p-4 lg:p-5">
      {/* Folder Selector Bar */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3"
        style={{
          backgroundColor: 'var(--sy-surface)',
          borderColor: 'var(--sy-border)',
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--sy-text-muted)' }}>
            Folder `.stignore`:
          </span>
          {folders.map((folder) => {
            const active = folder.id === activeFolder.id;
            const ruleCount = compileStignore(folder.stignore).rules.length;
            return (
              <button
                key={folder.id}
                type="button"
                onClick={() => {
                  onSelectFolder(folder.id);
                  setExpandedPath(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition"
                style={{
                  backgroundColor: active ? '#0882C8' : 'var(--sy-surface-alt)',
                  borderColor: active ? '#0882C8' : 'var(--sy-border)',
                  color: active ? '#ffffff' : 'var(--sy-text-secondary)',
                }}
              >
                {folder.label}
                <span
                  className="font-mono-tech rounded px-1.5 py-0.5 text-[10px]"
                  style={{
                    backgroundColor: active
                      ? 'rgba(255,255,255,0.22)'
                      : 'var(--sy-surface-elevated)',
                    color: active ? '#ffffff' : 'var(--sy-text-muted)',
                  }}
                >
                  {ruleCount}
                </span>
              </button>
            );
          })}
        </div>

        <div className="font-mono-tech text-xs" style={{ color: 'var(--sy-text-muted)' }}>
          {activeFolder.path}/.stignore
        </div>
      </div>

      {/* Main Split Editor + Path Evaluator */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left 6 cols: Live .stignore Rule Editor */}
        <section
          className="flex flex-col rounded-2xl border p-4 lg:col-span-6"
          style={{
            backgroundColor: 'var(--sy-surface)',
            borderColor: 'var(--sy-border)',
          }}
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">Live `.stignore` Pattern Rules</h2>
              <p className="text-xs" style={{ color: 'var(--sy-text-muted)' }}>
                First-match-wins evaluation · {compiled.rules.length} active rules compiled
                {compiled.escapeChar !== '\\' ? ` · #escape=${compiled.escapeChar}` : ''}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {STIGNORE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleApplyPreset(preset.content)}
                  title={preset.description}
                  className="rounded-md border px-2 py-1 text-[11px] font-medium transition hover:opacity-85"
                  style={{
                    borderColor: 'var(--sy-border-strong)',
                    backgroundColor: 'var(--sy-surface-alt)',
                    color: 'var(--sy-accent)',
                  }}
                >
                  + {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Numbered Editor */}
          <div
            className="flex overflow-hidden rounded-xl border"
            style={{
              backgroundColor: 'var(--sy-code-bg)',
              borderColor: 'var(--sy-border-strong)',
            }}
          >
            <div
              aria-hidden="true"
              className="font-mono-tech select-none border-r px-2.5 py-3 text-right text-xs leading-6"
              style={{
                borderColor: 'var(--sy-border)',
                color: 'var(--sy-text-muted)',
                minWidth: '2.5rem',
              }}
            >
              {Array.from({ length: Math.max(lineCount, 12) }, (_, idx) => (
                <div key={idx + 1}>{idx + 1}</div>
              ))}
            </div>
            <textarea
              aria-label=".stignore pattern editor"
              rows={Math.max(lineCount, 12)}
              value={activeFolder.stignore}
              onChange={(e) => onUpdateFolderStignore(activeFolder.id, e.target.value)}
              spellCheck={false}
              className="font-mono-tech w-full resize-y bg-transparent px-3 py-3 text-xs leading-6 outline-none"
              style={{ color: 'var(--sy-text)' }}
            />
          </div>

          {/* Parse Issues */}
          {errorIssues.length > 0 && (
            <div
              className="mt-3 space-y-1 rounded-xl border p-3 text-xs"
              style={{
                backgroundColor: 'var(--sy-danger-soft)',
                borderColor: 'var(--sy-danger)',
                color: 'var(--sy-danger)',
              }}
            >
              {errorIssues.map((issue) => (
                <div key={`${issue.lineNumber}-${issue.message}`} className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    <strong>Line {issue.lineNumber}:</strong> {issue.message}{' '}
                    <code className="font-mono-tech opacity-85">({issue.rawLine})</code>
                  </span>
                </div>
              ))}
            </div>
          )}

          {infoIssues.length > 0 && (
            <div
              className="mt-2 space-y-1 rounded-xl border p-2.5 text-xs"
              style={{
                backgroundColor: 'var(--sy-accent-soft)',
                borderColor: 'var(--sy-accent-border)',
                color: 'var(--sy-accent)',
              }}
            >
              {infoIssues.map((issue) => (
                <div key={`${issue.lineNumber}-${issue.message}`} className="flex items-start gap-2">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    <strong>Line {issue.lineNumber}:</strong> {issue.message}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Syncthing Syntax Cheat Sheet */}
          <div
            className="mt-3 grid grid-cols-2 gap-2 rounded-xl border p-3 text-[11px] sm:grid-cols-3"
            style={{
              backgroundColor: 'var(--sy-surface-alt)',
              borderColor: 'var(--sy-border)',
              color: 'var(--sy-text-secondary)',
            }}
          >
            <div>
              <code className="font-mono-tech font-bold" style={{ color: 'var(--sy-success)' }}>
                !pattern
              </code>{' '}
              Negate (force sync)
            </div>
            <div>
              <code className="font-mono-tech font-bold" style={{ color: 'var(--sy-purple)' }}>
                (?d)
              </code>{' '}
              Deletable junk
            </div>
            <div>
              <code className="font-mono-tech font-bold" style={{ color: 'var(--sy-accent)' }}>
                (?i)
              </code>{' '}
              Case-insensitive
            </div>
            <div>
              <code className="font-mono-tech font-bold">/root</code> Root-anchored only
            </div>
            <div>
              <code className="font-mono-tech font-bold">**</code> Multi-level glob
            </div>
            <div>
              <code className="font-mono-tech font-bold">//</code> Comment line
            </div>
          </div>
        </section>

        {/* Right 6 cols: Live File Path Tester & Trace */}
        <section
          className="flex flex-col rounded-2xl border p-4 lg:col-span-6"
          style={{
            backgroundColor: 'var(--sy-surface)',
            borderColor: 'var(--sy-border)',
          }}
        >
          <div className="mb-3">
            <h2 className="text-sm font-semibold">Interactive Path Evaluator &amp; Rule Trace</h2>
            <p className="text-xs" style={{ color: 'var(--sy-text-muted)' }}>
              Type any relative file path to test instantly, or click a saved path to inspect the step-by-step trace.
            </p>
          </div>

          <form onSubmit={handleAddCustomPath} className="flex gap-2">
            <input
              type="text"
              value={customPathInput}
              onChange={(e) => setCustomPathInput(e.target.value)}
              placeholder="Test a path, e.g. docs/dist/app.js or Subdir/THUMBS.DB"
              aria-label="Test file path against .stignore"
              className="font-mono-tech flex-1 rounded-xl border px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-sky-500/40"
              style={{
                backgroundColor: 'var(--sy-surface-alt)',
                borderColor: 'var(--sy-border-strong)',
              }}
            />
            <button
              type="submit"
              disabled={!customPathInput.trim()}
              className="inline-flex items-center gap-1 rounded-xl px-3.5 py-2 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
              style={{ backgroundColor: '#0882C8' }}
            >
              <Plus className="h-3.5 w-3.5" /> Pin Path
            </button>
          </form>

          {/* Instant Live Preview for Typed Path */}
          {liveInputResult && (
            <div
              className="mt-3 rounded-xl border p-3"
              style={{
                backgroundColor: 'var(--sy-surface-alt)',
                borderColor: 'var(--sy-accent)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-semibold uppercase" style={{ color: 'var(--sy-text-muted)' }}>
                    Live Match:
                  </span>
                  <code className="font-mono-tech text-xs font-semibold">
                    {liveInputResult.path}
                  </code>
                </div>
                <span
                  className="rounded-full px-2.5 py-0.5 text-[11px] font-bold"
                  style={{
                    backgroundColor: verdictStyle(liveInputResult).bg,
                    color: verdictStyle(liveInputResult).fg,
                  }}
                >
                  {verdictStyle(liveInputResult).label}
                </span>
              </div>
              <p className="mt-1.5 text-xs" style={{ color: 'var(--sy-text-secondary)' }}>
                {liveInputResult.builtInReason ? (
                  <>Built-in rule: {liveInputResult.builtInReason}</>
                ) : liveInputResult.matchedRule ? (
                  <>
                    Matched <strong>Line {liveInputResult.matchedRule.lineNumber}</strong>:{' '}
                    <code className="font-mono-tech rounded px-1.5 py-0.5" style={{ backgroundColor: 'var(--sy-code-bg)' }}>
                      {liveInputResult.matchedRule.rawLine}
                    </code>
                  </>
                ) : (
                  <>No ignore rule matched — file will be synchronized across peers.</>
                )}
              </p>
            </div>
          )}

          {/* Evaluated Paths Table */}
          <div className="mt-4 space-y-2">
            {evaluatedSamplePaths.map(({ rawPath, result }) => {
              const badge = verdictStyle(result);
              const isExpanded = expandedPath === rawPath;
              return (
                <div
                  key={rawPath}
                  className="overflow-hidden rounded-xl border"
                  style={{
                    borderColor: isExpanded ? 'var(--sy-accent)' : 'var(--sy-border)',
                    backgroundColor: 'var(--sy-surface-alt)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => setExpandedPath(isExpanded ? null : rawPath)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      {isExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--sy-text-muted)' }} />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--sy-text-muted)' }} />
                      )}
                      {result.ignored ? (
                        result.deletable ? (
                          <FileWarning className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--sy-purple)' }} />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--sy-danger)' }} />
                        )
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--sy-success)' }} />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="font-mono-tech truncate text-xs font-semibold">
                          {result.path}
                        </div>
                        <div className="truncate text-[11px]" style={{ color: 'var(--sy-text-muted)' }}>
                          {result.builtInReason
                            ? `Built-in: ${result.builtInReason}`
                            : result.matchedRule
                              ? `Line ${result.matchedRule.lineNumber}: ${result.matchedRule.rawLine}`
                              : 'No rule matched · default sync'}
                        </div>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-2">
                      <span
                        className="rounded-full px-2 py-0.5 text-[10px] font-bold"
                        style={{ backgroundColor: badge.bg, color: badge.fg }}
                      >
                        {badge.label}
                      </span>
                      <button
                        type="button"
                        onClick={() => onRemoveSamplePath(activeFolder.id, rawPath)}
                        className="rounded p-1 hover:opacity-75"
                        style={{ color: 'var(--sy-text-muted)' }}
                        aria-label={`Remove test path ${rawPath}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div
                      className="border-t px-3.5 py-2.5 text-[11px]"
                      style={{
                        borderColor: 'var(--sy-border)',
                        backgroundColor: 'var(--sy-code-bg)',
                      }}
                    >
                      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 font-semibold">
                        <span>Rule Evaluation Trace (First-Match-Wins)</span>
                        <span className="font-mono-tech text-[10px]" style={{ color: 'var(--sy-text-muted)' }}>
                          canSkipDir={String(result.canSkipDir)} · deletable={String(result.deletable)}
                        </span>
                      </div>
                      {result.builtInReason ? (
                        <p style={{ color: 'var(--sy-text-secondary)' }}>
                          Short-circuited before user `.stignore` rules: {result.builtInReason}.
                        </p>
                      ) : result.trace.length === 0 ? (
                        <p style={{ color: 'var(--sy-text-muted)' }}>No active rules in `.stignore`.</p>
                      ) : (
                        <ol className="space-y-1">
                          {result.trace.map((step) => (
                            <li
                              key={`${step.lineNumber}-${step.rawLine}`}
                              className="font-mono-tech flex items-center justify-between rounded px-2 py-0.5"
                              style={{
                                backgroundColor: step.matched
                                  ? step.effect === 'allow'
                                    ? 'var(--sy-success-soft)'
                                    : 'var(--sy-danger-soft)'
                                  : 'transparent',
                                color: step.matched
                                  ? step.effect === 'allow'
                                    ? 'var(--sy-success)'
                                    : 'var(--sy-danger)'
                                  : 'var(--sy-text-muted)',
                              }}
                            >
                              <span>
                                L{step.lineNumber}: {step.rawLine}
                              </span>
                              <span className="font-semibold uppercase">
                                {step.matched ? `MATCH -> ${step.effect}` : 'skip'}
                              </span>
                            </li>
                          ))}
                        </ol>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
