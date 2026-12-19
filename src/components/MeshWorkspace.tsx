import React from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  FileCode2,
  FolderPlus,
  HardDrive,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { countActiveStignoreRules } from '@/core/stignore';
import { formatBytes, formatRate } from '@/core/storage';
import type { FolderType, SyncDevice, SyncFolder } from '@/core/types';
import { MeshTopologySvg } from './MeshTopologySvg';

interface MeshWorkspaceProps {
  readonly devices: readonly SyncDevice[];
  readonly folders: readonly SyncFolder[];
  readonly unresolvedConflictsByFolder: ReadonlyMap<string, number>;
  readonly selectedDeviceId: string;
  readonly onSelectDevice: (deviceId: string) => void;
  readonly onToggleDevicePause: (deviceId: string) => void;
  readonly onToggleFolderPause: (folderId: string) => void;
  readonly onRescanFolder: (folderId: string) => void;
  readonly onDeleteFolder: (folderId: string) => void;
  readonly onInspectFolderIgnore: (folderId: string) => void;
  readonly onOpenAddFolder: () => void;
  readonly onOpenAddDevice: () => void;
  readonly onOpenConfigModal: () => void;
}

function folderTypeLabel(type: FolderType): string {
  switch (type) {
    case 'sendreceive':
      return 'Send & Receive';
    case 'sendonly':
      return 'Send Only';
    case 'receiveonly':
      return 'Receive Only';
    case 'receiveencrypted':
      return 'Receive Encrypted';
  }
}

function folderStateBadge(folder: SyncFolder, conflictCount: number): {
  label: string;
  bg: string;
  fg: string;
} {
  if (folder.paused) {
    return { label: 'Paused', bg: 'var(--sy-surface-elevated)', fg: 'var(--sy-text-muted)' };
  }
  if (folder.state === 'scanning') {
    return { label: 'Scanning', bg: 'var(--sy-accent-soft)', fg: 'var(--sy-accent)' };
  }
  if (folder.state === 'syncing') {
    return {
      label: `Syncing ${folder.syncPercent}%`,
      bg: 'var(--sy-accent-soft)',
      fg: 'var(--sy-accent)',
    };
  }
  if (folder.state === 'out-of-sync' || conflictCount > 0) {
    return {
      label: conflictCount > 0 ? `${conflictCount} Conflict${conflictCount > 1 ? 's' : ''}` : 'Out of Sync',
      bg: 'var(--sy-warn-soft)',
      fg: 'var(--sy-warn)',
    };
  }
  return { label: 'Up to Date', bg: 'var(--sy-success-soft)', fg: 'var(--sy-success)' };
}

export const MeshWorkspace: React.FC<MeshWorkspaceProps> = ({
  devices,
  folders,
  unresolvedConflictsByFolder,
  selectedDeviceId,
  onSelectDevice,
  onToggleDevicePause,
  onToggleFolderPause,
  onRescanFolder,
  onDeleteFolder,
  onInspectFolderIgnore,
  onOpenAddFolder,
  onOpenAddDevice,
  onOpenConfigModal,
}) => {
  const [copiedId, setCopiedId] = React.useState(false);

  const selectedDevice =
    devices.find((d) => d.id === selectedDeviceId) ??
    devices.find((d) => d.role === 'local') ??
    devices[0];
  const remoteDevices = devices.filter((d) => d.role === 'remote');
  const deviceById = React.useMemo(
    () => new Map(devices.map((d) => [d.id, d])),
    [devices],
  );

  const maxDownKbps = Math.max(
    1,
    ...remoteDevices.map((d) => (d.paused ? 0 : d.downRateKbps)),
    6400,
  );
  const maxUpKbps = Math.max(
    1,
    ...remoteDevices.map((d) => (d.paused ? 0 : d.upRateKbps)),
    3200,
  );

  const aggregateDown = remoteDevices.reduce(
    (sum, d) => sum + (d.paused ? 0 : d.downRateKbps),
    0,
  );
  const aggregateUp = remoteDevices.reduce(
    (sum, d) => sum + (d.paused ? 0 : d.upRateKbps),
    0,
  );
  const connectedCount = remoteDevices.filter(
    (d) => !d.paused && (d.status === 'connected' || d.status === 'syncing'),
  ).length;

  const handleCopyDeviceId = async (id: string) => {
    try {
      await navigator.clipboard?.writeText(id);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1600);
    } catch {
      // Ignore clipboard failures in restricted test/sandbox environments.
    }
  };

  return (
    <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-5 p-4 lg:grid-cols-12 lg:p-5">
      {/* Left 7 cols: Interactive SVG Mesh + Selected Device Telemetry + Peers */}
      <section className="space-y-4 lg:col-span-7">
        {/* Live Telemetry Summary Strip */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div
            className="rounded-xl border px-3.5 py-2.5"
            style={{
              backgroundColor: 'var(--sy-surface)',
              borderColor: 'var(--sy-border)',
            }}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: 'var(--sy-text-muted)' }}>
              <ShieldCheck className="h-3.5 w-3.5" style={{ color: 'var(--sy-success)' }} />
              Connected Peers
            </div>
            <div className="mt-1 text-lg font-bold">
              {connectedCount}
              <span className="text-xs font-medium" style={{ color: 'var(--sy-text-muted)' }}>
                {' '}
                / {remoteDevices.length}
              </span>
            </div>
          </div>

          <div
            className="rounded-xl border px-3.5 py-2.5"
            style={{
              backgroundColor: 'var(--sy-surface)',
              borderColor: 'var(--sy-border)',
            }}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: 'var(--sy-text-muted)' }}>
              <ArrowDown className="h-3.5 w-3.5" style={{ color: 'var(--sy-accent)' }} />
              Mesh Download
            </div>
            <div className="font-mono-tech mt-1 text-base font-bold">
              {formatRate(aggregateDown)}
            </div>
          </div>

          <div
            className="rounded-xl border px-3.5 py-2.5"
            style={{
              backgroundColor: 'var(--sy-surface)',
              borderColor: 'var(--sy-border)',
            }}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: 'var(--sy-text-muted)' }}>
              <ArrowUp className="h-3.5 w-3.5" style={{ color: 'var(--sy-success)' }} />
              Mesh Upload
            </div>
            <div className="font-mono-tech mt-1 text-base font-bold">
              {formatRate(aggregateUp)}
            </div>
          </div>

          <div
            className="rounded-xl border px-3.5 py-2.5"
            style={{
              backgroundColor: 'var(--sy-surface)',
              borderColor: 'var(--sy-border)',
            }}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: 'var(--sy-text-muted)' }}>
              <Activity className="h-3.5 w-3.5" style={{ color: 'var(--sy-accent)' }} />
              Transport Crypto
            </div>
            <div className="mt-1 text-sm font-bold">QUIC · TLS 1.3</div>
          </div>
        </div>

        {/* Interactive SVG Mesh Topology */}
        <div
          className="rounded-2xl border p-4"
          style={{
            backgroundColor: 'var(--sy-surface)',
            borderColor: 'var(--sy-border)',
          }}
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">P2P Device Mesh Topology</h2>
              <p className="text-xs" style={{ color: 'var(--sy-text-muted)' }}>
                Click any node to inspect Device ID, QUIC/TLS link telemetry, and shared folders.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onOpenAddDevice}
                className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition hover:opacity-90"
                style={{
                  borderColor: 'var(--sy-border-strong)',
                  backgroundColor: 'var(--sy-surface-alt)',
                  color: 'var(--sy-text)',
                }}
              >
                <HardDrive className="h-3.5 w-3.5" style={{ color: 'var(--sy-accent)' }} />
                Add Device
              </button>
              <button
                type="button"
                onClick={onOpenConfigModal}
                className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition hover:opacity-90"
                style={{
                  borderColor: 'var(--sy-border-strong)',
                  backgroundColor: 'var(--sy-surface-alt)',
                  color: 'var(--sy-text)',
                }}
              >
                <FileCode2 className="h-3.5 w-3.5" style={{ color: 'var(--sy-accent)' }} />
                config.xml
              </button>
            </div>
          </div>

          <MeshTopologySvg
            devices={devices}
            folders={folders}
            selectedDeviceId={selectedDevice?.id ?? ''}
            onSelectDevice={onSelectDevice}
          />
        </div>

        {/* Selected Node Inspector + Throughput Bars */}
        {selectedDevice && (
          <div
            className="rounded-2xl border p-4"
            style={{
              backgroundColor: 'var(--sy-surface)',
              borderColor: 'var(--sy-border)',
            }}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-full"
                    style={{
                      backgroundColor: selectedDevice.paused
                        ? 'var(--sy-text-muted)'
                        : selectedDevice.status === 'syncing'
                          ? '#0882C8'
                          : '#10b981',
                    }}
                  />
                  <h3 className="text-sm font-bold">{selectedDevice.name}</h3>
                  <span
                    className="rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase"
                    style={{
                      backgroundColor:
                        selectedDevice.role === 'local'
                          ? 'var(--sy-accent-soft)'
                          : 'var(--sy-surface-elevated)',
                      color:
                        selectedDevice.role === 'local'
                          ? 'var(--sy-accent)'
                          : 'var(--sy-text-secondary)',
                    }}
                  >
                    {selectedDevice.role === 'local' ? 'This Device' : selectedDevice.transport.toUpperCase()}
                  </span>
                  {selectedDevice.introducer && (
                    <span
                      className="rounded-md px-2 py-0.5 text-[11px] font-semibold"
                      style={{
                        backgroundColor: 'var(--sy-purple-soft)',
                        color: 'var(--sy-purple)',
                      }}
                    >
                      Introducer
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <code
                    className="font-mono-tech break-all rounded-md px-2 py-1 text-[11px]"
                    style={{
                      backgroundColor: 'var(--sy-code-bg)',
                      color: 'var(--sy-text-secondary)',
                    }}
                  >
                    {selectedDevice.id}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyDeviceId(selectedDevice.id)}
                    className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium"
                    style={{
                      borderColor: 'var(--sy-border)',
                      color: 'var(--sy-text-secondary)',
                    }}
                  >
                    {copiedId ? (
                      <>
                        <Check className="h-3 w-3" style={{ color: 'var(--sy-success)' }} />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" /> Copy ID
                      </>
                    )}
                  </button>
                </div>
              </div>

              {selectedDevice.role === 'remote' && (
                <button
                  type="button"
                  onClick={() => onToggleDevicePause(selectedDevice.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold"
                  style={{
                    borderColor: 'var(--sy-border-strong)',
                    backgroundColor: 'var(--sy-surface-alt)',
                    color: 'var(--sy-text)',
                  }}
                >
                  {selectedDevice.paused ? (
                    <>
                      <Play className="h-3.5 w-3.5" style={{ color: 'var(--sy-success)' }} />
                      Resume Peer
                    </>
                  ) : (
                    <>
                      <Pause className="h-3.5 w-3.5" style={{ color: 'var(--sy-warn)' }} />
                      Pause Peer
                    </>
                  )}
                </button>
              )}
            </div>

            {/* Live Throughput Bars & Metadata */}
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span style={{ color: 'var(--sy-text-muted)' }}>Download Throughput</span>
                  <span className="font-mono-tech font-semibold">
                    {formatRate(selectedDevice.paused ? 0 : selectedDevice.downRateKbps)}
                  </span>
                </div>
                <div
                  className="h-2 w-full overflow-hidden rounded-full"
                  style={{ backgroundColor: 'var(--sy-surface-elevated)' }}
                >
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          ((selectedDevice.paused ? 0 : selectedDevice.downRateKbps) / maxDownKbps) *
                            100,
                        ),
                      )}%`,
                      background: 'linear-gradient(90deg, #0882C8, #26B6DB)',
                    }}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span style={{ color: 'var(--sy-text-muted)' }}>Upload Throughput</span>
                  <span className="font-mono-tech font-semibold">
                    {formatRate(selectedDevice.paused ? 0 : selectedDevice.upRateKbps)}
                  </span>
                </div>
                <div
                  className="h-2 w-full overflow-hidden rounded-full"
                  style={{ backgroundColor: 'var(--sy-surface-elevated)' }}
                >
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          ((selectedDevice.paused ? 0 : selectedDevice.upRateKbps) / maxUpKbps) *
                            100,
                        ),
                      )}%`,
                      backgroundColor: '#10b981',
                    }}
                  />
                </div>
              </div>
            </div>

            <div
              className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 border-t pt-3 text-xs"
              style={{ borderColor: 'var(--sy-border)', color: 'var(--sy-text-muted)' }}
            >
              <span>
                Address:{' '}
                <strong className="font-mono-tech" style={{ color: 'var(--sy-text-secondary)' }}>
                  {selectedDevice.addressLabel}
                </strong>
              </span>
              <span>
                TLS:{' '}
                <strong style={{ color: 'var(--sy-text-secondary)' }}>
                  {selectedDevice.tlsVersion}
                </strong>
              </span>
              <span>
                Compression:{' '}
                <strong style={{ color: 'var(--sy-text-secondary)' }}>
                  {selectedDevice.compression}
                </strong>
              </span>
              <span>
                Platform:{' '}
                <strong style={{ color: 'var(--sy-text-secondary)' }}>
                  {selectedDevice.platform}
                </strong>
              </span>
            </div>
          </div>
        )}
      </section>

      {/* Right 5 cols: Shared Folders Sync Status Cards */}
      <section className="space-y-3 lg:col-span-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold">Synchronized Folders</h2>
            <p className="text-xs" style={{ color: 'var(--sy-text-muted)' }}>
              Pause, trigger rescans, or open `.stignore` evaluation for any folder.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenAddFolder}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white transition hover:brightness-110"
            style={{ backgroundColor: '#0882C8' }}
          >
            <FolderPlus className="h-3.5 w-3.5" /> Add Folder
          </button>
        </div>

        <div className="space-y-3">
          {folders.map((folder) => {
            const conflictCount = unresolvedConflictsByFolder.get(folder.id) ?? 0;
            const badge = folderStateBadge(folder, conflictCount);
            const activeRules = countActiveStignoreRules(folder.stignore);
            const isSharedWithSelected =
              selectedDevice?.role === 'local' ||
              (selectedDevice ? folder.sharedWith.includes(selectedDevice.id) : false);

            return (
              <article
                key={folder.id}
                className="rounded-2xl border p-4 transition"
                style={{
                  backgroundColor: 'var(--sy-surface)',
                  borderColor: isSharedWithSelected
                    ? 'var(--sy-border-strong)'
                    : 'var(--sy-border)',
                  opacity: isSharedWithSelected ? 1 : 0.78,
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate text-sm font-bold">{folder.label}</h3>
                      <span
                        className="font-mono-tech rounded px-1.5 py-0.5 text-[10px]"
                        style={{
                          backgroundColor: 'var(--sy-code-bg)',
                          color: 'var(--sy-text-muted)',
                        }}
                      >
                        {folder.id}
                      </span>
                    </div>
                    <p
                      className="font-mono-tech mt-0.5 truncate text-[11px]"
                      style={{ color: 'var(--sy-text-muted)' }}
                    >
                      {folder.path}
                    </p>
                  </div>

                  <span
                    className="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                    style={{ backgroundColor: badge.bg, color: badge.fg }}
                  >
                    {badge.label}
                  </span>
                </div>

                {/* Progress bar */}
                <div
                  className="mt-3 h-1.5 w-full overflow-hidden rounded-full"
                  style={{ backgroundColor: 'var(--sy-surface-elevated)' }}
                >
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${folder.paused ? folder.syncPercent : folder.syncPercent}%`,
                      backgroundColor: folder.paused
                        ? 'var(--sy-text-muted)'
                        : folder.syncPercent === 100
                          ? '#10b981'
                          : '#0882C8',
                    }}
                  />
                </div>

                <div
                  className="mt-2.5 grid grid-cols-3 gap-2 text-[11px]"
                  style={{ color: 'var(--sy-text-muted)' }}
                >
                  <div>
                    <span className="block text-[10px] uppercase">Type</span>
                    <strong style={{ color: 'var(--sy-text-secondary)' }}>
                      {folderTypeLabel(folder.type)}
                    </strong>
                  </div>
                  <div>
                    <span className="block text-[10px] uppercase">Global State</span>
                    <strong className="font-mono-tech" style={{ color: 'var(--sy-text-secondary)' }}>
                      {folder.globalFiles.toLocaleString()} · {formatBytes(folder.globalBytes)}
                    </strong>
                  </div>
                  <div>
                    <span className="block text-[10px] uppercase">Versioning</span>
                    <strong className="capitalize" style={{ color: 'var(--sy-text-secondary)' }}>
                      {folder.versioning}
                    </strong>
                  </div>
                </div>

                {/* Shared peer pills */}
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  {folder.sharedWith.map((peerId) => {
                    const peer = deviceById.get(peerId);
                    if (!peer) return null;
                    return (
                      <button
                        key={peerId}
                        type="button"
                        onClick={() => onSelectDevice(peerId)}
                        className="rounded-md border px-2 py-0.5 text-[10px] font-medium transition hover:opacity-80"
                        style={{
                          backgroundColor:
                            selectedDeviceId === peerId
                              ? 'var(--sy-accent-soft)'
                              : 'var(--sy-surface-alt)',
                          borderColor:
                            selectedDeviceId === peerId
                              ? 'var(--sy-accent)'
                              : 'var(--sy-border)',
                          color:
                            selectedDeviceId === peerId
                              ? 'var(--sy-accent)'
                              : 'var(--sy-text-secondary)',
                        }}
                      >
                        {peer.name}
                      </button>
                    );
                  })}
                </div>

                {/* Folder Actions */}
                <div
                  className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-2.5"
                  style={{ borderColor: 'var(--sy-border)' }}
                >
                  <span className="text-[11px]" style={{ color: 'var(--sy-text-muted)' }}>
                    Last scan: {folder.lastScan}
                  </span>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onInspectFolderIgnore(folder.id)}
                      className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition hover:opacity-90"
                      style={{
                        borderColor: 'var(--sy-accent-border)',
                        backgroundColor: 'var(--sy-accent-soft)',
                        color: 'var(--sy-accent)',
                      }}
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                      .stignore ({activeRules})
                    </button>

                    <button
                      type="button"
                      onClick={() => onRescanFolder(folder.id)}
                      disabled={folder.paused}
                      className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium disabled:opacity-45"
                      style={{
                        borderColor: 'var(--sy-border-strong)',
                        color: 'var(--sy-text-secondary)',
                      }}
                      title="Rescan folder"
                    >
                      <RefreshCw className="h-3 w-3" /> Rescan
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleFolderPause(folder.id)}
                      className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium"
                      style={{
                        borderColor: 'var(--sy-border-strong)',
                        color: 'var(--sy-text-secondary)',
                      }}
                      title={folder.paused ? 'Resume folder sync' : 'Pause folder sync'}
                    >
                      {folder.paused ? (
                        <>
                          <Play className="h-3 w-3" style={{ color: 'var(--sy-success)' }} />
                          Resume
                        </>
                      ) : (
                        <>
                          <Pause className="h-3 w-3" style={{ color: 'var(--sy-warn)' }} />
                          Pause
                        </>
                      )}
                    </button>

                    {folders.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onDeleteFolder(folder.id)}
                        className="rounded-md border p-1 transition hover:opacity-80"
                        style={{
                          borderColor: 'var(--sy-border)',
                          color: 'var(--sy-text-muted)',
                        }}
                        aria-label={`Remove folder ${folder.label}`}
                        title="Remove folder from console"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
};
