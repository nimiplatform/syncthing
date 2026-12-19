import React from 'react';
import {
  Check,
  Copy,
  Download,
  FolderPlus,
  HardDrive,
  RefreshCw,
  RotateCcw,
  Upload,
  X,
} from 'lucide-react';
import {
  exportClusterToConfigXml,
  exportClusterToJson,
  importClusterFromConfigXml,
  importClusterFromJson,
} from '@/core/config-xml';
import { generateValidDeviceId, validateDeviceId } from '@/core/device-id';
import type {
  DeviceCompression,
  FolderType,
  SyncDevice,
  SyncFolder,
  SyncthingClusterState,
  TransportProtocol,
  VersioningType,
} from '@/core/types';

interface AddFolderModalProps {
  readonly remoteDevices: readonly SyncDevice[];
  readonly existingFolderIds: readonly string[];
  readonly onClose: () => void;
  readonly onCreate: (folder: SyncFolder) => void;
}

export const AddFolderModal: React.FC<AddFolderModalProps> = ({
  remoteDevices,
  existingFolderIds,
  onClose,
  onCreate,
}) => {
  const [label, setLabel] = React.useState('');
  const [folderId, setFolderId] = React.useState('');
  const [folderPath, setFolderPath] = React.useState('~/Sync/');
  const [type, setType] = React.useState<FolderType>('sendreceive');
  const [versioning, setVersioning] = React.useState<VersioningType>('staggered');
  const [rescanIntervalS, setRescanIntervalS] = React.useState(3600);
  const [sharedWith, setSharedWith] = React.useState<string[]>(
    remoteDevices.slice(0, 2).map((d) => d.id),
  );
  const [stignore, setStignore] = React.useState(
    '// Folder ignore rules\n(?d).DS_Store\n(?d)(?i)thumbs.db\n*.tmp',
  );
  const [error, setError] = React.useState<string | null>(null);

  const handleLabelChange = (nextLabel: string) => {
    setLabel(nextLabel);
    const derived = nextLabel
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 28);
    if (!folderId || folderId === label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28)) {
      setFolderId(derived);
    }
    if (!folderPath || folderPath === '~/Sync/' || folderPath.startsWith('~/Sync/')) {
      setFolderPath(`~/Sync/${nextLabel.trim().replace(/\s+/g, '') || 'Folder'}`);
    }
  };

  const togglePeer = (id: string) => {
    setSharedWith((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanLabel = label.trim();
    const cleanId = (
      folderId.trim() ||
      cleanLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    ).slice(0, 32);

    if (!cleanLabel) {
      setError('Enter a folder label.');
      return;
    }
    if (!cleanId) {
      setError('Enter a valid alphanumeric folder ID.');
      return;
    }
    if (existingFolderIds.includes(cleanId)) {
      setError(`Folder ID "${cleanId}" already exists in this cluster.`);
      return;
    }

    onCreate({
      id: cleanId,
      label: cleanLabel,
      path: folderPath.trim() || `~/Sync/${cleanId}`,
      type,
      state: 'idle',
      paused: false,
      rescanIntervalS: Math.max(60, rescanIntervalS),
      fsWatcherEnabled: true,
      versioning,
      sharedWith,
      globalFiles: 1,
      localFiles: 1,
      globalBytes: 4096,
      localBytes: 4096,
      syncPercent: 100,
      lastScan: 'Just created',
      stignore,
      samplePaths: ['README.md', '.DS_Store', 'draft.tmp', 'notes/summary.md'],
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Add Sync Folder"
    >
      <div
        className="w-full max-w-lg rounded-2xl border shadow-2xl"
        style={{
          backgroundColor: 'var(--sy-surface)',
          borderColor: 'var(--sy-border-strong)',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{ borderColor: 'var(--sy-border)' }}
        >
          <div className="flex items-center gap-2.5">
            <FolderPlus className="h-5 w-5" style={{ color: 'var(--sy-accent)' }} />
            <h2 className="text-base font-semibold">Add Sync Folder</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 hover:opacity-80"
            style={{ color: 'var(--sy-text-muted)' }}
            aria-label="Close Add Folder modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {error && (
            <div
              className="rounded-lg border px-3 py-2 text-xs font-medium"
              style={{
                backgroundColor: 'var(--sy-danger-soft)',
                borderColor: 'var(--sy-danger)',
                color: 'var(--sy-danger)',
              }}
            >
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-xs font-medium">
              <span style={{ color: 'var(--sy-text-secondary)' }}>Folder Label</span>
              <input
                type="text"
                value={label}
                onChange={(e) => handleLabelChange(e.target.value)}
                placeholder="e.g. Research Papers"
                className="w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-500/40"
                style={{
                  backgroundColor: 'var(--sy-surface-alt)',
                  borderColor: 'var(--sy-border-strong)',
                }}
                required
              />
            </label>
            <label className="block space-y-1 text-xs font-medium">
              <span style={{ color: 'var(--sy-text-secondary)' }}>Folder ID</span>
              <input
                type="text"
                value={folderId}
                onChange={(e) => setFolderId(e.target.value)}
                placeholder="research-papers"
                className="font-mono-tech w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-500/40"
                style={{
                  backgroundColor: 'var(--sy-surface-alt)',
                  borderColor: 'var(--sy-border-strong)',
                }}
              />
            </label>
          </div>

          <label className="block space-y-1 text-xs font-medium">
            <span style={{ color: 'var(--sy-text-secondary)' }}>Local Path</span>
            <input
              type="text"
              value={folderPath}
              onChange={(e) => setFolderPath(e.target.value)}
              className="font-mono-tech w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-500/40"
              style={{
                backgroundColor: 'var(--sy-surface-alt)',
                borderColor: 'var(--sy-border-strong)',
              }}
            />
          </label>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block space-y-1 text-xs font-medium">
              <span style={{ color: 'var(--sy-text-secondary)' }}>Folder Type</span>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as FolderType)}
                className="w-full rounded-lg border px-2.5 py-2 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--sy-surface-alt)',
                  borderColor: 'var(--sy-border-strong)',
                }}
              >
                <option value="sendreceive">Send &amp; Receive</option>
                <option value="sendonly">Send Only</option>
                <option value="receiveonly">Receive Only</option>
                <option value="receiveencrypted">Receive Encrypted</option>
              </select>
            </label>

            <label className="block space-y-1 text-xs font-medium">
              <span style={{ color: 'var(--sy-text-secondary)' }}>File Versioning</span>
              <select
                value={versioning}
                onChange={(e) => setVersioning(e.target.value as VersioningType)}
                className="w-full rounded-lg border px-2.5 py-2 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--sy-surface-alt)',
                  borderColor: 'var(--sy-border-strong)',
                }}
              >
                <option value="staggered">Staggered</option>
                <option value="simple">Simple (Keep 5)</option>
                <option value="trashcan">Trash Can (30d)</option>
                <option value="none">None</option>
              </select>
            </label>

            <label className="block space-y-1 text-xs font-medium">
              <span style={{ color: 'var(--sy-text-secondary)' }}>Rescan (sec)</span>
              <input
                type="number"
                min={60}
                max={86400}
                value={rescanIntervalS}
                onChange={(e) => setRescanIntervalS(Number(e.target.value) || 3600)}
                className="font-mono-tech w-full rounded-lg border px-2.5 py-2 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--sy-surface-alt)',
                  borderColor: 'var(--sy-border-strong)',
                }}
              />
            </label>
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-medium" style={{ color: 'var(--sy-text-secondary)' }}>
              Share With Remote Peers
            </span>
            <div className="flex flex-wrap gap-2">
              {remoteDevices.map((peer) => {
                const active = sharedWith.includes(peer.id);
                return (
                  <button
                    key={peer.id}
                    type="button"
                    onClick={() => togglePeer(peer.id)}
                    className="rounded-lg border px-2.5 py-1.5 text-xs font-medium transition"
                    style={{
                      backgroundColor: active ? 'var(--sy-accent-soft)' : 'var(--sy-surface-alt)',
                      borderColor: active ? 'var(--sy-accent)' : 'var(--sy-border)',
                      color: active ? 'var(--sy-accent)' : 'var(--sy-text-secondary)',
                    }}
                  >
                    {peer.name} ({peer.shortId})
                  </button>
                );
              })}
            </div>
          </div>

          <label className="block space-y-1 text-xs font-medium">
            <span style={{ color: 'var(--sy-text-secondary)' }}>Initial `.stignore` Rules</span>
            <textarea
              rows={3}
              value={stignore}
              onChange={(e) => setStignore(e.target.value)}
              className="font-mono-tech w-full rounded-lg border px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-sky-500/40"
              style={{
                backgroundColor: 'var(--sy-code-bg)',
                borderColor: 'var(--sy-border-strong)',
              }}
            />
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border px-4 py-2 text-xs font-semibold"
              style={{
                borderColor: 'var(--sy-border-strong)',
                color: 'var(--sy-text-secondary)',
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg px-4 py-2 text-xs font-semibold text-white transition hover:brightness-110"
              style={{ backgroundColor: '#0882C8' }}
            >
              Create Sync Folder
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface AddDeviceModalProps {
  readonly existingDeviceIds: readonly string[];
  readonly onClose: () => void;
  readonly onCreate: (device: SyncDevice) => void;
}

export const AddDeviceModal: React.FC<AddDeviceModalProps> = ({
  existingDeviceIds,
  onClose,
  onCreate,
}) => {
  const [deviceIdInput, setDeviceIdInput] = React.useState(() => generateValidDeviceId());
  const [name, setName] = React.useState('');
  const [transport, setTransport] = React.useState<TransportProtocol>('quic-lan');
  const [compression, setCompression] = React.useState<DeviceCompression>('metadata');
  const [address, setAddress] = React.useState('quic://192.168.1.64:22000');
  const [introducer, setIntroducer] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const validation = React.useMemo(
    () => validateDeviceId(deviceIdInput),
    [deviceIdInput],
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validation.valid || !validation.normalized || !validation.shortId) {
      setError(validation.error ?? 'Invalid Syncthing Device ID.');
      return;
    }
    if (existingDeviceIds.includes(validation.normalized)) {
      setError('This Device ID is already registered in your mesh.');
      return;
    }
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Enter a device name.');
      return;
    }

    onCreate({
      id: validation.normalized,
      shortId: validation.shortId,
      name: cleanName,
      role: 'remote',
      addresses: [address.trim() || 'dynamic'],
      compression,
      introducer,
      paused: false,
      status: 'connected',
      transport,
      tlsVersion: 'TLS 1.3',
      addressLabel: address.trim() || 'dynamic',
      latencyMs: transport === 'relay' ? 42 : transport.endsWith('wan') ? 24 : 3.2,
      downRateKbps: 1240,
      upRateKbps: 580,
      maxSendKbps: 0,
      maxRecvKbps: 0,
      lastSeen: 'Connected just now',
      platform: 'Syncthing Peer',
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Add Remote Peer Device"
    >
      <div
        className="w-full max-w-lg rounded-2xl border shadow-2xl"
        style={{
          backgroundColor: 'var(--sy-surface)',
          borderColor: 'var(--sy-border-strong)',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{ borderColor: 'var(--sy-border)' }}
        >
          <div className="flex items-center gap-2.5">
            <HardDrive className="h-5 w-5" style={{ color: 'var(--sy-accent)' }} />
            <h2 className="text-base font-semibold">Add Remote Peer Device</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 hover:opacity-80"
            style={{ color: 'var(--sy-text-muted)' }}
            aria-label="Close Add Device modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {error && (
            <div
              className="rounded-lg border px-3 py-2 text-xs font-medium"
              style={{
                backgroundColor: 'var(--sy-danger-soft)',
                borderColor: 'var(--sy-danger)',
                color: 'var(--sy-danger)',
              }}
            >
              {error}
            </div>
          )}

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium" style={{ color: 'var(--sy-text-secondary)' }}>
                Syncthing Device ID (Luhn-32 Base32)
              </span>
              <button
                type="button"
                onClick={() => {
                  setDeviceIdInput(generateValidDeviceId());
                  setError(null);
                }}
                className="inline-flex items-center gap-1 text-xs font-medium hover:underline"
                style={{ color: 'var(--sy-accent)' }}
              >
                <RefreshCw className="h-3 w-3" /> Generate Valid ID
              </button>
            </div>
            <input
              type="text"
              value={deviceIdInput}
              onChange={(e) => {
                setDeviceIdInput(e.target.value);
                setError(null);
              }}
              className="font-mono-tech w-full rounded-lg border px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-sky-500/40"
              style={{
                backgroundColor: 'var(--sy-code-bg)',
                borderColor: validation.valid ? 'var(--sy-success)' : 'var(--sy-danger)',
              }}
            />
            <p
              className="text-[11px]"
              style={{ color: validation.valid ? 'var(--sy-success)' : 'var(--sy-danger)' }}
            >
              {validation.valid
                ? `Valid Luhn-32 Device ID · Short ID: ${validation.shortId}`
                : validation.error}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-xs font-medium">
              <span style={{ color: 'var(--sy-text-secondary)' }}>Device Name</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. MacBook Studio"
                className="w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-500/40"
                style={{
                  backgroundColor: 'var(--sy-surface-alt)',
                  borderColor: 'var(--sy-border-strong)',
                }}
                required
              />
            </label>

            <label className="block space-y-1 text-xs font-medium">
              <span style={{ color: 'var(--sy-text-secondary)' }}>Transport Link</span>
              <select
                value={transport}
                onChange={(e) => setTransport(e.target.value as TransportProtocol)}
                className="w-full rounded-lg border px-2.5 py-2 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--sy-surface-alt)',
                  borderColor: 'var(--sy-border-strong)',
                }}
              >
                <option value="quic-lan">QUIC LAN · TLS 1.3</option>
                <option value="tcp-lan">TCP LAN · TLS 1.3</option>
                <option value="quic-wan">QUIC WAN · TLS 1.3</option>
                <option value="tcp-wan">TCP WAN · TLS 1.3</option>
                <option value="relay">QUIC Relay · TLS 1.3</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-xs font-medium">
              <span style={{ color: 'var(--sy-text-secondary)' }}>Endpoint Address</span>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="font-mono-tech w-full rounded-lg border px-3 py-2 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--sy-surface-alt)',
                  borderColor: 'var(--sy-border-strong)',
                }}
              />
            </label>

            <label className="block space-y-1 text-xs font-medium">
              <span style={{ color: 'var(--sy-text-secondary)' }}>Compression</span>
              <select
                value={compression}
                onChange={(e) => setCompression(e.target.value as DeviceCompression)}
                className="w-full rounded-lg border px-2.5 py-2 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--sy-surface-alt)',
                  borderColor: 'var(--sy-border-strong)',
                }}
              >
                <option value="metadata">Metadata Only</option>
                <option value="always">All Data</option>
                <option value="never">Off</option>
              </select>
            </label>
          </div>

          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={introducer}
              onChange={(e) => setIntroducer(e.target.checked)}
              className="rounded accent-sky-600"
            />
            <span style={{ color: 'var(--sy-text-secondary)' }}>
              Mark peer as cluster Introducer
            </span>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border px-4 py-2 text-xs font-semibold"
              style={{
                borderColor: 'var(--sy-border-strong)',
                color: 'var(--sy-text-secondary)',
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!validation.valid}
              className="rounded-lg px-4 py-2 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
              style={{ backgroundColor: '#0882C8' }}
            >
              Add Peer to Mesh
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface ConfigPortabilityModalProps {
  readonly cluster: SyncthingClusterState;
  readonly onClose: () => void;
  readonly onImportCluster: (nextCluster: SyncthingClusterState) => void;
  readonly onResetCluster: () => void;
}

export const ConfigPortabilityModal: React.FC<ConfigPortabilityModalProps> = ({
  cluster,
  onClose,
  onImportCluster,
  onResetCluster,
}) => {
  const [format, setFormat] = React.useState<'xml' | 'json'>('xml');
  const [mode, setMode] = React.useState<'export' | 'import'>('export');
  const [importText, setImportText] = React.useState('');
  const [copied, setCopied] = React.useState(false);
  const [statusMsg, setStatusMsg] = React.useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);

  const exportedText = React.useMemo(
    () =>
      format === 'xml'
        ? exportClusterToConfigXml(cluster)
        : exportClusterToJson(cluster),
    [cluster, format],
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(exportedText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setStatusMsg({ kind: 'err', text: 'Clipboard unavailable; use Download instead.' });
    }
  };

  const handleDownload = () => {
    const mime = format === 'xml' ? 'application/xml' : 'application/json';
    const filename = format === 'xml' ? 'config.xml' : 'syncthing-cluster.json';
    const blob = new Blob([exportedText], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleApplyImport = () => {
    try {
      const trimmed = importText.trim();
      const next =
        trimmed.startsWith('<') || format === 'xml'
          ? importClusterFromConfigXml(trimmed, cluster)
          : importClusterFromJson(trimmed);
      onImportCluster(next);
      setStatusMsg({
        kind: 'ok',
        text: `Imported ${next.folders.length} folders and ${next.devices.length} devices.`,
      });
      setTimeout(onClose, 600);
    } catch (error) {
      setStatusMsg({
        kind: 'err',
        text: error instanceof Error ? error.message : 'Failed to import configuration.',
      });
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.name.toLowerCase().endsWith('.json')) {
      setFormat('json');
    } else if (file.name.toLowerCase().endsWith('.xml')) {
      setFormat('xml');
    }
    const reader = new FileReader();
    reader.onload = () => {
      setImportText(String(reader.result ?? ''));
      setMode('import');
      setStatusMsg(null);
    };
    reader.readAsText(file);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Syncthing Config Export and Import"
    >
      <div
        className="flex max-h-[88vh] w-full max-w-2xl flex-col rounded-2xl border shadow-2xl"
        style={{
          backgroundColor: 'var(--sy-surface)',
          borderColor: 'var(--sy-border-strong)',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{ borderColor: 'var(--sy-border)' }}
        >
          <div>
            <h2 className="text-base font-semibold">Cluster Configuration (`config.xml` &amp; JSON)</h2>
            <p className="text-xs" style={{ color: 'var(--sy-text-muted)' }}>
              Export authentic Syncthing XML configuration or import a cluster snapshot locally.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 hover:opacity-80"
            style={{ color: 'var(--sy-text-muted)' }}
            aria-label="Close Config Portability modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3" style={{ borderColor: 'var(--sy-border)' }}>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setMode('export');
                setStatusMsg(null);
              }}
              className="rounded-lg px-3 py-1.5 text-xs font-semibold"
              style={{
                backgroundColor: mode === 'export' ? '#0882C8' : 'var(--sy-surface-alt)',
                color: mode === 'export' ? '#ffffff' : 'var(--sy-text-secondary)',
              }}
            >
              Export
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('import');
                setStatusMsg(null);
              }}
              className="rounded-lg px-3 py-1.5 text-xs font-semibold"
              style={{
                backgroundColor: mode === 'import' ? '#0882C8' : 'var(--sy-surface-alt)',
                color: mode === 'import' ? '#ffffff' : 'var(--sy-text-secondary)',
              }}
            >
              Import
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setFormat('xml')}
              className="font-mono-tech rounded-lg border px-2.5 py-1 text-xs font-medium"
              style={{
                backgroundColor: format === 'xml' ? 'var(--sy-accent-soft)' : 'transparent',
                borderColor: format === 'xml' ? 'var(--sy-accent)' : 'var(--sy-border)',
                color: format === 'xml' ? 'var(--sy-accent)' : 'var(--sy-text-secondary)',
              }}
            >
              config.xml
            </button>
            <button
              type="button"
              onClick={() => setFormat('json')}
              className="font-mono-tech rounded-lg border px-2.5 py-1 text-xs font-medium"
              style={{
                backgroundColor: format === 'json' ? 'var(--sy-accent-soft)' : 'transparent',
                borderColor: format === 'json' ? 'var(--sy-accent)' : 'var(--sy-border)',
                color: format === 'json' ? 'var(--sy-accent)' : 'var(--sy-text-secondary)',
              }}
            >
              cluster.json
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {statusMsg && (
            <div
              className="rounded-lg border px-3 py-2 text-xs font-medium"
              style={{
                backgroundColor:
                  statusMsg.kind === 'ok' ? 'var(--sy-success-soft)' : 'var(--sy-danger-soft)',
                borderColor:
                  statusMsg.kind === 'ok' ? 'var(--sy-success)' : 'var(--sy-danger)',
                color:
                  statusMsg.kind === 'ok' ? 'var(--sy-success)' : 'var(--sy-danger)',
              }}
            >
              {statusMsg.text}
            </div>
          )}

          {mode === 'export' ? (
            <pre
              className="font-mono-tech max-h-80 overflow-auto rounded-xl border p-3.5 text-[11px] leading-relaxed"
              style={{
                backgroundColor: 'var(--sy-code-bg)',
                borderColor: 'var(--sy-border)',
                color: 'var(--sy-text-secondary)',
              }}
            >
              {exportedText}
            </pre>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium" style={{ color: 'var(--sy-text-secondary)' }}>
                  Paste `{format === 'xml' ? 'config.xml' : 'syncthing-cluster.json'}` or upload a file
                </span>
                <label
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium"
                  style={{
                    borderColor: 'var(--sy-border-strong)',
                    color: 'var(--sy-accent)',
                  }}
                >
                  <Upload className="h-3.5 w-3.5" /> Load File
                  <input
                    type="file"
                    accept=".xml,.json,text/xml,application/json"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
              </div>
              <textarea
                rows={12}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder={
                  format === 'xml'
                    ? '<configuration version="52">\n  <folder id="..." label="..." path="~/Sync/..." type="sendreceive">...</folder>\n</configuration>'
                    : '{ "version": 52, "devices": [...], "folders": [...] }'
                }
                className="font-mono-tech w-full rounded-xl border p-3 text-xs outline-none focus:ring-2 focus:ring-sky-500/40"
                style={{
                  backgroundColor: 'var(--sy-code-bg)',
                  borderColor: 'var(--sy-border-strong)',
                }}
              />
            </div>
          )}
        </div>

        <div
          className="flex flex-wrap items-center justify-between gap-2 border-t px-5 py-3.5"
          style={{ borderColor: 'var(--sy-border)' }}
        >
          <button
            type="button"
            onClick={() => {
              onResetCluster();
              setStatusMsg({ kind: 'ok', text: 'Cluster reset to default demo topology.' });
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium"
            style={{
              borderColor: 'var(--sy-border-strong)',
              color: 'var(--sy-text-muted)',
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset Demo Cluster
          </button>

          <div className="flex items-center gap-2">
            {mode === 'export' ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold"
                  style={{
                    borderColor: 'var(--sy-border-strong)',
                    color: 'var(--sy-text)',
                  }}
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white hover:brightness-110"
                  style={{ backgroundColor: '#0882C8' }}
                >
                  <Download className="h-3.5 w-3.5" /> Download{' '}
                  {format === 'xml' ? 'config.xml' : 'JSON'}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handleApplyImport}
                disabled={!importText.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
                style={{ backgroundColor: '#0882C8' }}
              >
                <Upload className="h-3.5 w-3.5" /> Import &amp; Apply Cluster
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
