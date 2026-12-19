import React from 'react';
import {
  FileCode2,
  GitCompareArrows,
  Network,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { countActiveStignoreRules } from '@/core/stignore';
import { loadClusterState, resetClusterState, saveClusterState } from '@/core/storage';
import type {
  ConflictResolution,
  SyncDevice,
  SyncFolder,
  SyncthingClusterState,
  WorkspaceTab,
} from '@/core/types';
import { AiArchitectDrawer } from '@/components/AiArchitectDrawer';
import {
  AddDeviceModal,
  AddFolderModal,
  ConfigPortabilityModal,
} from '@/components/ClusterModals';
import { ConflictsWorkspace } from '@/components/ConflictsWorkspace';
import { MeshWorkspace } from '@/components/MeshWorkspace';
import { StignoreWorkspace } from '@/components/StignoreWorkspace';
import { SyncthingLogo } from '@/components/SyncthingLogo';
import type { SyncArchitectDraft } from '@/nimi/architect';
import { attachSyncthingMeshIntegrationProvider } from '@/nimi/mesh-provider';
import { attachPassiveNimiLifecycle, type RequireRuntimeFn } from '@/nimi/runtime';

interface AppProps {
  readonly initialCluster?: SyncthingClusterState;
  readonly requireRuntimeFn?: RequireRuntimeFn;
}

export const App: React.FC<AppProps> = ({ initialCluster, requireRuntimeFn }) => {
  const [cluster, setCluster] = React.useState<SyncthingClusterState>(
    () => initialCluster ?? loadClusterState(),
  );
  const [activeTab, setActiveTab] = React.useState<WorkspaceTab>('mesh');
  const [selectedDeviceId, setSelectedDeviceId] = React.useState<string>(
    () => cluster.localDeviceId,
  );
  const [aiDrawerOpen, setAiDrawerOpen] = React.useState(false);
  const [addFolderOpen, setAddFolderOpen] = React.useState(false);
  const [addDeviceOpen, setAddDeviceOpen] = React.useState(false);
  const [configModalOpen, setConfigModalOpen] = React.useState(false);

  const clusterRef = React.useRef(cluster);
  clusterRef.current = cluster;

  // Persist local cluster state across reloads (100% functional offline/guest)
  React.useEffect(() => {
    saveClusterState(cluster);
  }, [cluster]);

  // Passive Nimi v2 lifecycle & read-only mesh integration provider (never calls requireNimiRuntime on boot)
  React.useEffect(() => {
    const detachLifecycle = attachPassiveNimiLifecycle();
    const detachProvider = attachSyncthingMeshIntegrationProvider({
      reader: {
        readClusterState: () => clusterRef.current,
      },
    });
    return () => {
      detachProvider();
      detachLifecycle();
    };
  }, []);

  const localDevice = React.useMemo(
    () =>
      cluster.devices.find((d) => d.id === cluster.localDeviceId) ??
      cluster.devices.find((d) => d.role === 'local') ??
      cluster.devices[0],
    [cluster.devices, cluster.localDeviceId],
  );

  const remoteDevices = React.useMemo(
    () => cluster.devices.filter((d) => d.role === 'remote'),
    [cluster.devices],
  );

  const totalActiveRules = React.useMemo(
    () =>
      cluster.folders.reduce(
        (sum, folder) => sum + countActiveStignoreRules(folder.stignore),
        0,
      ),
    [cluster.folders],
  );

  const unresolvedConflictsCount = React.useMemo(
    () => cluster.conflicts.filter((c) => !c.resolved).length,
    [cluster.conflicts],
  );

  const unresolvedConflictsByFolder = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const conflict of cluster.conflicts) {
      if (!conflict.resolved) {
        map.set(conflict.folderId, (map.get(conflict.folderId) ?? 0) + 1);
      }
    }
    return map;
  }, [cluster.conflicts]);

  const updateCluster = React.useCallback(
    (updater: (prev: SyncthingClusterState) => SyncthingClusterState) => {
      setCluster((prev) => ({
        ...updater(prev),
        updatedAt: new Date().toISOString(),
      }));
    },
    [],
  );

  const handleToggleDevicePause = (deviceId: string) => {
    updateCluster((prev) => ({
      ...prev,
      devices: prev.devices.map((device) => {
        if (device.id !== deviceId || device.role === 'local') return device;
        const nextPaused = !device.paused;
        return {
          ...device,
          paused: nextPaused,
          status: nextPaused ? 'paused' : 'connected',
        };
      }),
    }));
  };

  const handleToggleFolderPause = (folderId: string) => {
    updateCluster((prev) => ({
      ...prev,
      folders: prev.folders.map((folder) => {
        if (folder.id !== folderId) return folder;
        const nextPaused = !folder.paused;
        return {
          ...folder,
          paused: nextPaused,
          state: nextPaused ? 'paused' : 'idle',
        };
      }),
    }));
  };

  const handleRescanFolder = (folderId: string) => {
    updateCluster((prev) => ({
      ...prev,
      folders: prev.folders.map((folder) => {
        if (folder.id !== folderId || folder.paused) return folder;
        return {
          ...folder,
          state: 'idle',
          syncPercent: 100,
          localFiles: folder.globalFiles,
          localBytes: folder.globalBytes,
          lastScan: 'Rescanned just now',
        };
      }),
    }));
  };

  const handleDeleteFolder = (folderId: string) => {
    updateCluster((prev) => {
      const remaining = prev.folders.filter((f) => f.id !== folderId);
      if (remaining.length === 0) return prev;
      return {
        ...prev,
        folders: remaining,
        activeFolderId:
          prev.activeFolderId === folderId ? remaining[0]!.id : prev.activeFolderId,
      };
    });
  };

  const handleInspectFolderIgnore = (folderId: string) => {
    updateCluster((prev) => ({ ...prev, activeFolderId: folderId }));
    setActiveTab('ignore');
  };

  const handleCreateFolder = (folder: SyncFolder) => {
    updateCluster((prev) => ({
      ...prev,
      folders: [folder, ...prev.folders],
      activeFolderId: folder.id,
    }));
  };

  const handleCreateDevice = (device: SyncDevice) => {
    updateCluster((prev) => ({
      ...prev,
      devices: [...prev.devices, device],
    }));
    setSelectedDeviceId(device.id);
  };

  const handleUpdateFolderStignore = (folderId: string, nextStignore: string) => {
    updateCluster((prev) => ({
      ...prev,
      folders: prev.folders.map((f) =>
        f.id === folderId ? { ...f, stignore: nextStignore } : f,
      ),
    }));
  };

  const handleAddSamplePath = (folderId: string, samplePath: string) => {
    updateCluster((prev) => ({
      ...prev,
      folders: prev.folders.map((f) => {
        if (f.id !== folderId) return f;
        if (f.samplePaths.includes(samplePath)) return f;
        return { ...f, samplePaths: [samplePath, ...f.samplePaths] };
      }),
    }));
  };

  const handleRemoveSamplePath = (folderId: string, samplePath: string) => {
    updateCluster((prev) => ({
      ...prev,
      folders: prev.folders.map((f) =>
        f.id === folderId
          ? { ...f, samplePaths: f.samplePaths.filter((p) => p !== samplePath) }
          : f,
      ),
    }));
  };

  const handleResolveConflict = (
    conflictId: string,
    resolution: ConflictResolution,
    resolvedContent: string,
  ) => {
    updateCluster((prev) => {
      const targetConflict = prev.conflicts.find((c) => c.id === conflictId);
      const nextConflicts = prev.conflicts.map((c) =>
        c.id === conflictId
          ? {
              ...c,
              resolved: true,
              resolution,
              resolvedContent,
              resolvedAt: new Date().toISOString(),
            }
          : c,
      );
      const nextFolders = prev.folders.map((folder) => {
        if (!targetConflict || folder.id !== targetConflict.folderId) return folder;
        const stillHasConflict = nextConflicts.some(
          (c) => c.folderId === folder.id && !c.resolved,
        );
        return stillHasConflict
          ? folder
          : {
              ...folder,
              state: folder.paused ? ('paused' as const) : ('idle' as const),
              syncPercent: 100,
            };
      });
      return { ...prev, conflicts: nextConflicts, folders: nextFolders };
    });
  };

  const handleReopenConflict = (conflictId: string) => {
    updateCluster((prev) => ({
      ...prev,
      conflicts: prev.conflicts.map((c) =>
        c.id === conflictId
          ? {
              ...c,
              resolved: false,
              resolution: undefined,
              resolvedContent: undefined,
              resolvedAt: undefined,
            }
          : c,
      ),
    }));
  };

  const handleApplyAiDraft = (draft: SyncArchitectDraft) => {
    updateCluster((prev) => {
      const existingIds = new Set(prev.folders.map((f) => f.id));
      let uniqueId = draft.folderId;
      let suffix = 2;
      while (existingIds.has(uniqueId)) {
        uniqueId = `${draft.folderId}-${suffix}`;
        suffix += 1;
      }

      const defaultPeers = prev.devices
        .filter((d) => d.role === 'remote')
        .slice(0, 2)
        .map((d) => d.id);

      const newFolder: SyncFolder = {
        id: uniqueId,
        label: draft.folderLabel,
        path: draft.folderPath,
        type: draft.folderType,
        state: 'idle',
        paused: false,
        rescanIntervalS: draft.rescanIntervalS,
        fsWatcherEnabled: true,
        versioning: draft.versioning,
        sharedWith: defaultPeers,
        globalFiles: 1,
        localFiles: 1,
        globalBytes: 4096,
        localBytes: 4096,
        syncPercent: 100,
        lastScan: 'Profile applied just now',
        stignore: draft.stignoreLines.join('\n'),
        samplePaths: [...draft.sampleTestPaths],
      };

      return {
        ...prev,
        folders: [newFolder, ...prev.folders],
        activeFolderId: newFolder.id,
      };
    });
  };

  const handleResetCluster = () => {
    const fresh = resetClusterState();
    setCluster(fresh);
    setSelectedDeviceId(fresh.localDeviceId);
  };

  return (
    <div
      className="flex min-h-screen flex-col"
      style={{ backgroundColor: 'var(--sy-bg)', color: 'var(--sy-text)' }}
    >
      {/* Top Syncthing Console Header */}
      <header
        className="sticky top-0 z-30 border-b backdrop-blur-md"
        style={{
          backgroundColor: 'var(--sy-surface)',
          borderColor: 'var(--sy-border)',
        }}
      >
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 lg:px-5">
          {/* Brand + Local Device Short ID */}
          <div className="flex items-center gap-3">
            <SyncthingLogo size={32} />
            <div className="leading-tight">
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight">Syncthing</h1>
                {localDevice && (
                  <span
                    className="font-mono-tech hidden rounded-md px-1.5 py-0.5 text-[10px] font-semibold sm:inline-block"
                    style={{
                      backgroundColor: 'var(--sy-accent-soft)',
                      color: 'var(--sy-accent)',
                    }}
                  >
                    {localDevice.shortId}
                  </span>
                )}
              </div>
              <p className="text-[11px]" style={{ color: 'var(--sy-text-muted)' }}>
                Decentralized P2P Sync &amp; `.stignore` Console
              </p>
            </div>
          </div>

          {/* Primary Navigation Tabs */}
          <nav className="flex items-center gap-1" aria-label="Syncthing workspaces">
            <button
              type="button"
              data-testid="sy-nav-mesh"
              onClick={() => setActiveTab('mesh')}
              className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition"
              style={{
                backgroundColor:
                  activeTab === 'mesh' ? 'var(--sy-accent-soft)' : 'transparent',
                color:
                  activeTab === 'mesh' ? 'var(--sy-accent)' : 'var(--sy-text-secondary)',
              }}
            >
              <Network className="h-3.5 w-3.5" />
              Mesh &amp; Folders
            </button>

            <button
              type="button"
              data-testid="sy-nav-ignore"
              onClick={() => setActiveTab('ignore')}
              className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition"
              style={{
                backgroundColor:
                  activeTab === 'ignore' ? 'var(--sy-accent-soft)' : 'transparent',
                color:
                  activeTab === 'ignore' ? 'var(--sy-accent)' : 'var(--sy-text-secondary)',
              }}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              `.stignore` Evaluator
            </button>

            <button
              type="button"
              data-testid="sy-nav-conflicts"
              onClick={() => setActiveTab('conflicts')}
              className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition"
              style={{
                backgroundColor:
                  activeTab === 'conflicts' ? 'var(--sy-accent-soft)' : 'transparent',
                color:
                  activeTab === 'conflicts'
                    ? 'var(--sy-accent)'
                    : 'var(--sy-text-secondary)',
              }}
            >
              <GitCompareArrows className="h-3.5 w-3.5" />
              Conflicts
              <span
                className="font-mono-tech rounded-full px-1.5 py-0.5 text-[10px] font-bold"
                style={{
                  backgroundColor:
                    unresolvedConflictsCount > 0
                      ? 'var(--sy-warn-soft)'
                      : 'var(--sy-success-soft)',
                  color:
                    unresolvedConflictsCount > 0
                      ? 'var(--sy-warn)'
                      : 'var(--sy-success)',
                }}
              >
                {unresolvedConflictsCount}
              </span>
            </button>
          </nav>

          {/* Right Controls: Live Folder/Rule Counter + Config XML + On-Demand AI Architect */}
          <div className="flex items-center gap-2">
            <div
              className="inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs"
              style={{
                backgroundColor: 'var(--sy-surface-alt)',
                borderColor: 'var(--sy-border)',
                color: 'var(--sy-text-secondary)',
              }}
            >
              <span
                data-testid="sy-folder-count"
                className="font-mono-tech font-bold"
                style={{ color: 'var(--sy-accent)' }}
              >
                {cluster.folders.length}
              </span>
              <span>folders · {totalActiveRules} rules</span>
            </div>

            <button
              type="button"
              onClick={() => setConfigModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition hover:opacity-90"
              style={{
                backgroundColor: 'var(--sy-surface-alt)',
                borderColor: 'var(--sy-border-strong)',
                color: 'var(--sy-text-secondary)',
              }}
            >
              <FileCode2 className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Config XML</span>
            </button>

            <button
              type="button"
              data-testid="sy-open-ai-btn"
              onClick={() => setAiDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:brightness-110"
              style={{
                background: 'linear-gradient(135deg, #0882C8 0%, #26B6DB 100%)',
              }}
            >
              <Sparkles className="h-3.5 w-3.5" />
              AI Architect
            </button>
          </div>
        </div>
      </header>

      {/* Active Workspace */}
      <main className="flex-1">
        {activeTab === 'mesh' && (
          <MeshWorkspace
            devices={cluster.devices}
            folders={cluster.folders}
            unresolvedConflictsByFolder={unresolvedConflictsByFolder}
            selectedDeviceId={selectedDeviceId}
            onSelectDevice={setSelectedDeviceId}
            onToggleDevicePause={handleToggleDevicePause}
            onToggleFolderPause={handleToggleFolderPause}
            onRescanFolder={handleRescanFolder}
            onDeleteFolder={handleDeleteFolder}
            onInspectFolderIgnore={handleInspectFolderIgnore}
            onOpenAddFolder={() => setAddFolderOpen(true)}
            onOpenAddDevice={() => setAddDeviceOpen(true)}
            onOpenConfigModal={() => setConfigModalOpen(true)}
          />
        )}

        {activeTab === 'ignore' && (
          <StignoreWorkspace
            folders={cluster.folders}
            activeFolderId={cluster.activeFolderId}
            onSelectFolder={(folderId) =>
              updateCluster((prev) => ({ ...prev, activeFolderId: folderId }))
            }
            onUpdateFolderStignore={handleUpdateFolderStignore}
            onAddSamplePath={handleAddSamplePath}
            onRemoveSamplePath={handleRemoveSamplePath}
          />
        )}

        {activeTab === 'conflicts' && (
          <ConflictsWorkspace
            conflicts={cluster.conflicts}
            onResolveConflict={handleResolveConflict}
            onReopenConflict={handleReopenConflict}
          />
        )}
      </main>

      {/* On-Demand AI Sync Architect Drawer */}
      <AiArchitectDrawer
        open={aiDrawerOpen}
        cluster={cluster}
        onClose={() => setAiDrawerOpen(false)}
        onApplyDraft={handleApplyAiDraft}
        requireRuntimeFn={requireRuntimeFn}
      />

      {/* Modals */}
      {addFolderOpen && (
        <AddFolderModal
          remoteDevices={remoteDevices}
          existingFolderIds={cluster.folders.map((f) => f.id)}
          onClose={() => setAddFolderOpen(false)}
          onCreate={handleCreateFolder}
        />
      )}

      {addDeviceOpen && (
        <AddDeviceModal
          existingDeviceIds={cluster.devices.map((d) => d.id)}
          onClose={() => setAddDeviceOpen(false)}
          onCreate={handleCreateDevice}
        />
      )}

      {configModalOpen && (
        <ConfigPortabilityModal
          cluster={cluster}
          onClose={() => setConfigModalOpen(false)}
          onImportCluster={(next) => {
            setCluster(next);
            setSelectedDeviceId(next.localDeviceId);
          }}
          onResetCluster={handleResetCluster}
        />
      )}
    </div>
  );
};
