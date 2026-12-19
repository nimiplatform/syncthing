import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  GitMerge,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { buildSmartMergedContent, computeSideBySideDiff } from '@/core/diff';
import type { ConflictResolution, SyncConflict } from '@/core/types';

interface ConflictsWorkspaceProps {
  readonly conflicts: readonly SyncConflict[];
  readonly onResolveConflict: (
    conflictId: string,
    resolution: ConflictResolution,
    resolvedContent: string,
  ) => void;
  readonly onReopenConflict: (conflictId: string) => void;
}

export const ConflictsWorkspace: React.FC<ConflictsWorkspaceProps> = ({
  conflicts,
  onResolveConflict,
  onReopenConflict,
}) => {
  const [selectedId, setSelectedId] = React.useState<string>(
    () => conflicts.find((c) => !c.resolved)?.id ?? conflicts[0]?.id ?? '',
  );
  const [editingMerge, setEditingMerge] = React.useState(false);
  const [mergeDraft, setMergeDraft] = React.useState('');

  const selected =
    conflicts.find((c) => c.id === selectedId) ?? conflicts[0] ?? null;

  React.useEffect(() => {
    setEditingMerge(false);
    if (selected) {
      setMergeDraft(
        buildSmartMergedContent(
          selected.localContent,
          selected.remoteContent,
          selected.sourceDeviceName,
        ),
      );
    }
  }, [selected?.id]);

  const diff = React.useMemo(
    () =>
      selected
        ? computeSideBySideDiff(selected.localContent, selected.remoteContent)
        : null,
    [selected],
  );

  const unresolvedCount = conflicts.filter((c) => !c.resolved).length;

  const handleResolve = (resolution: ConflictResolution) => {
    if (!selected) return;
    const content =
      resolution === 'local'
        ? selected.localContent
        : resolution === 'remote'
          ? selected.remoteContent
          : editingMerge
            ? mergeDraft
            : buildSmartMergedContent(
                selected.localContent,
                selected.remoteContent,
                selected.sourceDeviceName,
              );
    onResolveConflict(selected.id, resolution, content);
    setEditingMerge(false);
  };

  return (
    <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-5 p-4 lg:grid-cols-12 lg:p-5">
      {/* Left 4 cols: .sync-conflict Queue */}
      <aside
        className="space-y-3 rounded-2xl border p-4 lg:col-span-4"
        style={{
          backgroundColor: 'var(--sy-surface)',
          borderColor: 'var(--sy-border)',
        }}
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold">Sync Conflict Queue</h2>
            <p className="text-xs" style={{ color: 'var(--sy-text-muted)' }}>
              {unresolvedCount === 0
                ? 'All conflicts resolved cleanly.'
                : `${unresolvedCount} unresolved .sync-conflict file${unresolvedCount > 1 ? 's' : ''}`}
            </p>
          </div>
          <span
            className="rounded-full px-2.5 py-0.5 text-xs font-bold"
            style={{
              backgroundColor:
                unresolvedCount > 0 ? 'var(--sy-warn-soft)' : 'var(--sy-success-soft)',
              color: unresolvedCount > 0 ? 'var(--sy-warn)' : 'var(--sy-success)',
            }}
          >
            {unresolvedCount} open
          </span>
        </div>

        <div className="space-y-2">
          {conflicts.map((item) => {
            const active = selected?.id === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSelectedId(item.id)}
                className="w-full rounded-xl border p-3 text-left transition"
                style={{
                  backgroundColor: active
                    ? 'var(--sy-accent-soft)'
                    : 'var(--sy-surface-alt)',
                  borderColor: active ? 'var(--sy-accent)' : 'var(--sy-border)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-bold">{item.originalPath}</span>
                  {item.resolved ? (
                    <span
                      className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase"
                      style={{
                        backgroundColor: 'var(--sy-success-soft)',
                        color: 'var(--sy-success)',
                      }}
                    >
                      <CheckCircle2 className="h-3 w-3" /> {item.resolution}
                    </span>
                  ) : (
                    <span
                      className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold"
                      style={{
                        backgroundColor: 'var(--sy-warn-soft)',
                        color: 'var(--sy-warn)',
                      }}
                    >
                      <AlertTriangle className="h-3 w-3" /> Conflict
                    </span>
                  )}
                </div>

                <div
                  className="font-mono-tech mt-1 truncate text-[10px]"
                  style={{ color: 'var(--sy-text-muted)' }}
                >
                  {item.conflictFilename}
                </div>

                <div
                  className="mt-2 flex items-center justify-between text-[11px]"
                  style={{ color: 'var(--sy-text-secondary)' }}
                >
                  <span>{item.folderLabel}</span>
                  <span className="font-mono-tech">
                    {item.sourceDeviceName} ({item.sourceShortId})
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Right 8 cols: Side-by-Side Diff & Resolution Actions */}
      <section
        className="flex flex-col rounded-2xl border p-4 lg:col-span-8"
        style={{
          backgroundColor: 'var(--sy-surface)',
          borderColor: 'var(--sy-border)',
        }}
      >
        {!selected || !diff ? (
          <div className="flex flex-1 flex-col items-center justify-center py-16 text-center">
            <ShieldCheck className="h-10 w-10" style={{ color: 'var(--sy-success)' }} />
            <p className="mt-2 text-sm font-semibold">No sync conflicts detected</p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold">{selected.originalPath}</h2>
                  <span
                    className="rounded-md px-2 py-0.5 text-[11px] font-semibold"
                    style={{
                      backgroundColor: 'var(--sy-surface-elevated)',
                      color: 'var(--sy-text-secondary)',
                    }}
                  >
                    {selected.folderLabel}
                  </span>
                </div>
                <p
                  className="font-mono-tech break-all text-[11px]"
                  style={{ color: 'var(--sy-text-muted)' }}
                >
                  Conflict copy: {selected.conflictFilename}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                <span
                  className="rounded-md px-2 py-0.5"
                  style={{
                    backgroundColor: 'var(--sy-warn-soft)',
                    color: 'var(--sy-warn)',
                  }}
                >
                  ~{diff.modifiedLines} changed
                </span>
                <span
                  className="rounded-md px-2 py-0.5"
                  style={{
                    backgroundColor: 'var(--sy-success-soft)',
                    color: 'var(--sy-success)',
                  }}
                >
                  +{diff.addedLines} remote
                </span>
                <span
                  className="rounded-md px-2 py-0.5"
                  style={{
                    backgroundColor: 'var(--sy-danger-soft)',
                    color: 'var(--sy-danger)',
                  }}
                >
                  -{diff.removedLines} local-only
                </span>
              </div>
            </div>

            {/* Action Bar */}
            {selected.resolved ? (
              <div
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3"
                style={{
                  backgroundColor: 'var(--sy-success-soft)',
                  borderColor: 'var(--sy-success)',
                }}
              >
                <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--sy-success)' }}>
                  <CheckCircle2 className="h-4 w-4" />
                  Resolved via <span className="uppercase">{selected.resolution}</span> — duplicate `.sync-conflict-*` copy archived.
                </div>
                <button
                  type="button"
                  onClick={() => onReopenConflict(selected.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--sy-surface)',
                    borderColor: 'var(--sy-border-strong)',
                    color: 'var(--sy-text)',
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Reopen Conflict
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleResolve('local')}
                    className="rounded-lg border px-3.5 py-2 text-xs font-semibold transition hover:opacity-90"
                    style={{
                      backgroundColor: 'var(--sy-surface-alt)',
                      borderColor: 'var(--sy-border-strong)',
                      color: 'var(--sy-text)',
                    }}
                  >
                    Keep Local
                  </button>
                  <button
                    type="button"
                    onClick={() => handleResolve('remote')}
                    className="rounded-lg border px-3.5 py-2 text-xs font-semibold transition hover:opacity-90"
                    style={{
                      backgroundColor: 'var(--sy-accent-soft)',
                      borderColor: 'var(--sy-accent-border)',
                      color: 'var(--sy-accent)',
                    }}
                  >
                    Accept Remote ({selected.sourceDeviceName})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleResolve('merged')}
                    className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-white transition hover:brightness-110"
                    style={{ backgroundColor: '#0882C8' }}
                  >
                    <GitMerge className="h-3.5 w-3.5" /> Merge &amp; Resolve
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setEditingMerge((prev) => !prev)}
                  className="text-xs font-medium underline-offset-2 hover:underline"
                  style={{ color: 'var(--sy-accent)' }}
                >
                  {editingMerge ? 'Hide Merged Draft' : 'Customize Merged Draft'}
                </button>
              </div>
            )}

            {/* Optional Editable Merge Preview */}
            {editingMerge && !selected.resolved && (
              <div className="space-y-1.5">
                <span className="text-xs font-semibold" style={{ color: 'var(--sy-text-secondary)' }}>
                  Merged Output Draft (applied when clicking Merge &amp; Resolve)
                </span>
                <textarea
                  rows={8}
                  value={mergeDraft}
                  onChange={(e) => setMergeDraft(e.target.value)}
                  className="font-mono-tech w-full rounded-xl border p-3 text-xs leading-relaxed outline-none focus:ring-2 focus:ring-sky-500/40"
                  style={{
                    backgroundColor: 'var(--sy-code-bg)',
                    borderColor: 'var(--sy-accent)',
                  }}
                />
              </div>
            )}

            {/* Side-by-Side Line Diff Table */}
            <div
              className="overflow-x-auto rounded-xl border"
              style={{ borderColor: 'var(--sy-border-strong)' }}
            >
              <table className="font-mono-tech w-full border-collapse text-xs">
                <thead>
                  <tr
                    className="border-b text-left text-[11px]"
                    style={{
                      backgroundColor: 'var(--sy-surface-alt)',
                      borderColor: 'var(--sy-border)',
                      color: 'var(--sy-text-secondary)',
                    }}
                  >
                    <th className="w-10 border-r px-2 py-2 text-right" style={{ borderColor: 'var(--sy-border)' }}>
                      #
                    </th>
                    <th className="w-1/2 border-r px-3 py-2" style={{ borderColor: 'var(--sy-border)' }}>
                      Local · Desktop Workstation ({selected.localModifiedAt})
                    </th>
                    <th className="w-10 border-r px-2 py-2 text-right" style={{ borderColor: 'var(--sy-border)' }}>
                      #
                    </th>
                    <th className="w-1/2 px-3 py-2">
                      Remote · {selected.sourceDeviceName} ({selected.remoteModifiedAt})
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {diff.rows.map((row, idx) => {
                    const leftBg =
                      row.kind === 'removed' || row.kind === 'modified'
                        ? 'var(--sy-danger-soft)'
                        : 'transparent';
                    const rightBg =
                      row.kind === 'added' || row.kind === 'modified'
                        ? 'var(--sy-success-soft)'
                        : 'transparent';
                    return (
                      <tr
                        key={idx}
                        className="border-b last:border-b-0"
                        style={{ borderColor: 'var(--sy-border)' }}
                      >
                        <td
                          className="select-none border-r px-2 py-1 text-right text-[10px]"
                          style={{
                            borderColor: 'var(--sy-border)',
                            backgroundColor: leftBg,
                            color: 'var(--sy-text-muted)',
                          }}
                        >
                          {row.leftLineNum ?? ''}
                        </td>
                        <td
                          className="whitespace-pre-wrap break-all border-r px-3 py-1"
                          style={{
                            borderColor: 'var(--sy-border)',
                            backgroundColor: leftBg,
                            color: 'var(--sy-text)',
                          }}
                        >
                          {row.leftText}
                        </td>
                        <td
                          className="select-none border-r px-2 py-1 text-right text-[10px]"
                          style={{
                            borderColor: 'var(--sy-border)',
                            backgroundColor: rightBg,
                            color: 'var(--sy-text-muted)',
                          }}
                        >
                          {row.rightLineNum ?? ''}
                        </td>
                        <td
                          className="whitespace-pre-wrap break-all px-3 py-1"
                          style={{
                            backgroundColor: rightBg,
                            color: 'var(--sy-text)',
                          }}
                        >
                          {row.rightText}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {selected.resolved && selected.resolvedContent && (
              <div className="space-y-1">
                <span className="text-xs font-semibold" style={{ color: 'var(--sy-text-secondary)' }}>
                  Saved Resolved File Content
                </span>
                <pre
                  className="font-mono-tech max-h-48 overflow-auto rounded-xl border p-3 text-xs"
                  style={{
                    backgroundColor: 'var(--sy-code-bg)',
                    borderColor: 'var(--sy-border)',
                    color: 'var(--sy-text-secondary)',
                  }}
                >
                  {selected.resolvedContent}
                </pre>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
