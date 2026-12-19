import { createSeedClusterState } from './seed';
import type { SyncthingClusterState } from './types';

export const STORAGE_KEY = 'syncthing_nimi_cluster_v1';

export function loadClusterState(): SyncthingClusterState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createSeedClusterState();
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return createSeedClusterState();
    }
    const parsed = JSON.parse(raw) as Partial<SyncthingClusterState>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !Array.isArray(parsed.devices) ||
      !Array.isArray(parsed.folders) ||
      !Array.isArray(parsed.conflicts) ||
      parsed.devices.length === 0 ||
      parsed.folders.length === 0
    ) {
      return createSeedClusterState();
    }
    return {
      version: typeof parsed.version === 'number' ? parsed.version : 52,
      localDeviceId:
        typeof parsed.localDeviceId === 'string'
          ? parsed.localDeviceId
          : parsed.devices[0]!.id,
      devices: parsed.devices,
      folders: parsed.folders,
      conflicts: parsed.conflicts,
      activeFolderId:
        typeof parsed.activeFolderId === 'string' &&
        parsed.folders.some((f) => f.id === parsed.activeFolderId)
          ? parsed.activeFolderId
          : parsed.folders[0]!.id,
      updatedAt:
        typeof parsed.updatedAt === 'string'
          ? parsed.updatedAt
          : new Date().toISOString(),
    };
  } catch {
    return createSeedClusterState();
  }
}

export function saveClusterState(state: SyncthingClusterState): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or privacy-mode exceptions gracefully.
  }
}

export function resetClusterState(): SyncthingClusterState {
  const seed = createSeedClusterState();
  saveClusterState(seed);
  return seed;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes / 1024;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx += 1;
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIdx]}`;
}

export function formatRate(kbps: number): string {
  if (kbps <= 0) return '0 B/s';
  if (kbps < 1024) return `${kbps.toFixed(0)} KiB/s`;
  return `${(kbps / 1024).toFixed(1)} MiB/s`;
}
