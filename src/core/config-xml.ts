import { getShortDeviceId, validateDeviceId } from './device-id';
import type {
  DeviceCompression,
  FolderType,
  SyncDevice,
  SyncFolder,
  SyncthingClusterState,
  VersioningType,
} from './types';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const VALID_FOLDER_TYPES = new Set<FolderType>([
  'sendreceive',
  'sendonly',
  'receiveonly',
  'receiveencrypted',
]);

const VALID_VERSIONING_TYPES = new Set<VersioningType>([
  'none',
  'simple',
  'staggered',
  'trashcan',
]);

const VALID_COMPRESSIONS = new Set<DeviceCompression>(['metadata', 'always', 'never']);

/**
 * Serializes the cluster state to an authentic Syncthing `config.xml` document
 * (`<configuration version="52">`), preserving folder `.stignore` patterns inside
 * `<defaults>` and per-folder `<stignore>` elements for lossless round-trip import.
 */
export function exportClusterToConfigXml(state: SyncthingClusterState): string {
  const lines: string[] = [];
  lines.push(`<configuration version="${state.version || 52}">`);

  for (const folder of state.folders) {
    lines.push(
      `    <folder id="${escapeXml(folder.id)}" label="${escapeXml(folder.label)}" path="${escapeXml(folder.path)}" type="${escapeXml(folder.type)}" rescanIntervalS="${folder.rescanIntervalS}" fsWatcherEnabled="${folder.fsWatcherEnabled ? 'true' : 'false'}" fsWatcherDelayS="10" ignorePerms="false" autoNormalize="true">`,
    );
    lines.push('        <filesystemType>basic</filesystemType>');
    lines.push(`        <device id="${escapeXml(state.localDeviceId)}" introducedBy=""></device>`);
    for (const peerId of folder.sharedWith) {
      if (peerId !== state.localDeviceId) {
        lines.push(`        <device id="${escapeXml(peerId)}" introducedBy=""></device>`);
      }
    }
    lines.push('        <minDiskFree unit="%">1</minDiskFree>');
    if (folder.versioning === 'none') {
      lines.push('        <versioning></versioning>');
    } else {
      lines.push(`        <versioning type="${escapeXml(folder.versioning)}">`);
      if (folder.versioning === 'staggered') {
        lines.push('            <param key="maxAge" val="31536000"></param>');
      } else if (folder.versioning === 'simple') {
        lines.push('            <param key="keep" val="5"></param>');
      } else if (folder.versioning === 'trashcan') {
        lines.push('            <param key="cleanoutDays" val="30"></param>');
      }
      lines.push('        </versioning>');
    }
    lines.push(`        <paused>${folder.paused ? 'true' : 'false'}</paused>`);
    lines.push('        <maxConflicts>10</maxConflicts>');
    const ignoreLines = folder.stignore
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0);
    if (ignoreLines.length > 0) {
      lines.push('        <stignore>');
      for (const ignoreLine of ignoreLines) {
        lines.push(`            <line>${escapeXml(ignoreLine)}</line>`);
      }
      lines.push('        </stignore>');
    }
    lines.push('    </folder>');
  }

  for (const device of state.devices) {
    lines.push(
      `    <device id="${escapeXml(device.id)}" name="${escapeXml(device.name)}" compression="${escapeXml(device.compression)}" introducer="${device.introducer ? 'true' : 'false'}" skipIntroductionRemovals="false" introducedBy="">`,
    );
    for (const addr of device.addresses) {
      lines.push(`        <address>${escapeXml(addr)}</address>`);
    }
    lines.push(`        <paused>${device.paused ? 'true' : 'false'}</paused>`);
    lines.push(`        <maxSendKbps>${device.maxSendKbps}</maxSendKbps>`);
    lines.push(`        <maxRecvKbps>${device.maxRecvKbps}</maxRecvKbps>`);
    lines.push('    </device>');
  }

  lines.push('    <options>');
  lines.push('        <listenAddress>quic://0.0.0.0:22000</listenAddress>');
  lines.push('        <listenAddress>tcp://0.0.0.0:22000</listenAddress>');
  lines.push('        <globalAnnounceEnabled>true</globalAnnounceEnabled>');
  lines.push('        <localAnnounceEnabled>true</localAnnounceEnabled>');
  lines.push('        <relaysEnabled>true</relaysEnabled>');
  lines.push('    </options>');
  lines.push('</configuration>');

  return lines.join('\n');
}

export function exportClusterToJson(state: SyncthingClusterState): string {
  return JSON.stringify(state, null, 2);
}

function getChildText(parent: Element, tagName: string): string {
  const el = parent.getElementsByTagName(tagName)[0];
  return el?.textContent?.trim() ?? '';
}

function parseTransportFromAddress(addr: string): SyncDevice['transport'] {
  const lower = addr.toLowerCase();
  if (lower.includes('relay')) return 'relay';
  if (lower.startsWith('quic://')) {
    return lower.includes('192.168.') || lower.includes('10.') || lower.includes('127.')
      ? 'quic-lan'
      : 'quic-wan';
  }
  if (lower.startsWith('tcp://')) {
    return lower.includes('192.168.') || lower.includes('10.') || lower.includes('127.')
      ? 'tcp-lan'
      : 'tcp-wan';
  }
  return 'quic-lan';
}

/**
 * Parses a standard Syncthing `config.xml` string into a normalized `SyncthingClusterState`,
 * merging with existing runtime telemetry/conflicts where matching IDs exist.
 */
export function importClusterFromConfigXml(
  xmlText: string,
  fallbackState: SyncthingClusterState,
): SyncthingClusterState {
  const trimmed = xmlText.trim();
  if (!trimmed) {
    throw new Error('config.xml input is empty.');
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(trimmed, 'application/xml');
  const parserError = doc.getElementsByTagName('parsererror')[0];
  if (parserError) {
    throw new Error('Malformed XML document — check opening and closing tags.');
  }

  const root = doc.documentElement;
  if (!root || root.tagName.toLowerCase() !== 'configuration') {
    throw new Error('Expected root <configuration> element in Syncthing config.xml.');
  }

  const versionAttr = Number.parseInt(root.getAttribute('version') ?? '52', 10);
  const version = Number.isFinite(versionAttr) && versionAttr > 0 ? versionAttr : 52;

  const existingDevicesById = new Map(fallbackState.devices.map((d) => [d.id, d]));
  const existingFoldersById = new Map(fallbackState.folders.map((f) => [f.id, f]));

  const deviceNodes = Array.from(root.children).filter(
    (el) => el.tagName.toLowerCase() === 'device',
  );
  const folderNodes = Array.from(root.children).filter(
    (el) => el.tagName.toLowerCase() === 'folder',
  );

  if (deviceNodes.length === 0 && folderNodes.length === 0) {
    throw new Error('config.xml contains no <folder> or <device> entries.');
  }

  let localDeviceId = fallbackState.localDeviceId;
  const importedDevices: SyncDevice[] = [];
  const seenDeviceIds = new Set<string>();

  for (let i = 0; i < deviceNodes.length; i += 1) {
    const el = deviceNodes[i]!;
    const rawId = el.getAttribute('id') ?? '';
    const check = validateDeviceId(rawId);
    if (!check.valid || !check.normalized) {
      throw new Error(`Invalid <device id="${rawId}">: ${check.error ?? 'invalid Device ID'}`);
    }
    const id = check.normalized;
    if (seenDeviceIds.has(id)) continue;
    seenDeviceIds.add(id);

    const existing = existingDevicesById.get(id);
    const isLocal =
      id === fallbackState.localDeviceId ||
      (i === 0 && !deviceNodes.some((n) => n.getAttribute('id') === fallbackState.localDeviceId));
    if (isLocal) {
      localDeviceId = id;
    }

    const addresses = Array.from(el.getElementsByTagName('address'))
      .map((a) => a.textContent?.trim() ?? '')
      .filter(Boolean);
    const resolvedAddresses = addresses.length > 0 ? addresses : ['dynamic'];
    const paused = getChildText(el, 'paused').toLowerCase() === 'true';
    const rawCompression = (el.getAttribute('compression') ?? 'metadata') as DeviceCompression;
    const compression: DeviceCompression = VALID_COMPRESSIONS.has(rawCompression)
      ? rawCompression
      : 'metadata';
    const introducer = (el.getAttribute('introducer') ?? 'false').toLowerCase() === 'true';
    const maxSendKbps = Number.parseInt(getChildText(el, 'maxSendKbps') || '0', 10) || 0;
    const maxRecvKbps = Number.parseInt(getChildText(el, 'maxRecvKbps') || '0', 10) || 0;
    const primaryAddr = resolvedAddresses[0] ?? 'dynamic';

    importedDevices.push({
      id,
      shortId: check.shortId ?? getShortDeviceId(id),
      name: el.getAttribute('name')?.trim() || existing?.name || `Peer ${id.slice(0, 7)}`,
      role: isLocal ? 'local' : 'remote',
      addresses: resolvedAddresses,
      compression,
      introducer,
      paused,
      status: paused ? 'paused' : existing?.status ?? 'connected',
      transport: existing?.transport ?? parseTransportFromAddress(primaryAddr),
      tlsVersion: 'TLS 1.3',
      addressLabel: existing?.addressLabel ?? (primaryAddr === 'dynamic' ? 'quic://dynamic:22000' : primaryAddr),
      latencyMs: isLocal ? 0 : existing?.latencyMs ?? 12,
      downRateKbps: paused || isLocal ? 0 : existing?.downRateKbps ?? 1400,
      upRateKbps: paused || isLocal ? 0 : existing?.upRateKbps ?? 640,
      maxSendKbps,
      maxRecvKbps,
      lastSeen: existing?.lastSeen ?? 'Just now',
      platform: existing?.platform ?? (isLocal ? 'Local Node' : 'Syncthing Peer'),
    });
  }

  // Ensure local device always exists in device list
  if (!importedDevices.some((d) => d.role === 'local')) {
    const localFallback =
      fallbackState.devices.find((d) => d.role === 'local') ?? fallbackState.devices[0];
    if (localFallback) {
      importedDevices.unshift(localFallback);
      localDeviceId = localFallback.id;
    }
  }

  const importedFolders: SyncFolder[] = [];
  const seenFolderIds = new Set<string>();

  for (const el of folderNodes) {
    const id = el.getAttribute('id')?.trim() ?? '';
    if (!id) {
      throw new Error('Encountered a <folder> element missing an id attribute.');
    }
    if (seenFolderIds.has(id)) continue;
    seenFolderIds.add(id);

    const existing = existingFoldersById.get(id);
    const label = el.getAttribute('label')?.trim() || existing?.label || id;
    const folderPath = el.getAttribute('path')?.trim() || existing?.path || `~/Sync/${id}`;
    const rawType = (el.getAttribute('type') ?? 'sendreceive') as FolderType;
    const type: FolderType = VALID_FOLDER_TYPES.has(rawType) ? rawType : 'sendreceive';
    const rescanIntervalS =
      Number.parseInt(el.getAttribute('rescanIntervalS') ?? '3600', 10) || 3600;
    const fsWatcherEnabled =
      (el.getAttribute('fsWatcherEnabled') ?? 'true').toLowerCase() !== 'false';
    const paused = getChildText(el, 'paused').toLowerCase() === 'true';

    const versioningEl = el.getElementsByTagName('versioning')[0];
    const rawVersioning = (versioningEl?.getAttribute('type') ?? 'none') as VersioningType;
    const versioning: VersioningType = VALID_VERSIONING_TYPES.has(rawVersioning)
      ? rawVersioning
      : 'none';

    const sharedWith = Array.from(el.getElementsByTagName('device'))
      .map((d) => validateDeviceId(d.getAttribute('id') ?? ''))
      .filter((res): res is { valid: true; normalized: string } => Boolean(res.valid && res.normalized))
      .map((res) => res.normalized)
      .filter((devId) => devId !== localDeviceId);

    const stignoreEl = el.getElementsByTagName('stignore')[0];
    const xmlIgnoreLines = stignoreEl
      ? Array.from(stignoreEl.getElementsByTagName('line')).map((l) => l.textContent ?? '')
      : [];
    const stignore =
      xmlIgnoreLines.length > 0
        ? xmlIgnoreLines.join('\n')
        : existing?.stignore ?? '// Imported from config.xml\n(?d).DS_Store\n(?d)(?i)thumbs.db';

    importedFolders.push({
      id,
      label,
      path: folderPath,
      type,
      state: paused ? 'paused' : existing?.state ?? 'idle',
      paused,
      rescanIntervalS,
      fsWatcherEnabled,
      versioning,
      sharedWith: [...new Set(sharedWith)],
      globalFiles: existing?.globalFiles ?? 128,
      localFiles: existing?.localFiles ?? 128,
      globalBytes: existing?.globalBytes ?? 48_000_000,
      localBytes: existing?.localBytes ?? 48_000_000,
      syncPercent: paused ? existing?.syncPercent ?? 100 : existing?.syncPercent ?? 100,
      lastScan: existing?.lastScan ?? 'Imported just now',
      stignore,
      samplePaths: existing?.samplePaths ?? ['README.md', '.DS_Store', 'notes/draft.tmp'],
    });
  }

  const finalFolders = importedFolders.length > 0 ? importedFolders : [...fallbackState.folders];

  return {
    version,
    localDeviceId,
    devices: importedDevices,
    folders: finalFolders,
    conflicts: fallbackState.conflicts.filter((c) =>
      finalFolders.some((f) => f.id === c.folderId),
    ),
    activeFolderId: finalFolders[0]?.id ?? fallbackState.activeFolderId,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Parses and validates a JSON cluster backup file.
 */
export function importClusterFromJson(jsonText: string): SyncthingClusterState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Malformed JSON cluster snapshot.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('JSON cluster snapshot must be an object.');
  }

  const obj = parsed as Partial<SyncthingClusterState>;
  if (!Array.isArray(obj.devices) || !Array.isArray(obj.folders)) {
    throw new Error('JSON cluster snapshot must contain "devices" and "folders" arrays.');
  }

  if (obj.devices.length === 0 || obj.folders.length === 0) {
    throw new Error('JSON cluster snapshot must contain at least one device and one folder.');
  }

  for (const device of obj.devices) {
    if (!device || typeof device.id !== 'string' || !validateDeviceId(device.id).valid) {
      throw new Error(`Invalid device ID in JSON snapshot: "${String(device?.id ?? '')}".`);
    }
  }

  const localDevice = obj.devices.find((d) => d.role === 'local') ?? obj.devices[0]!;

  return {
    version: typeof obj.version === 'number' ? obj.version : 52,
    localDeviceId: typeof obj.localDeviceId === 'string' ? obj.localDeviceId : localDevice.id,
    devices: obj.devices,
    folders: obj.folders,
    conflicts: Array.isArray(obj.conflicts) ? obj.conflicts : [],
    activeFolderId:
      typeof obj.activeFolderId === 'string' &&
      obj.folders.some((f) => f.id === obj.activeFolderId)
        ? obj.activeFolderId
        : obj.folders[0]!.id,
    updatedAt: new Date().toISOString(),
  };
}
