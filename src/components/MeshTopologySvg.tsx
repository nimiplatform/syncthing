import React from 'react';
import { formatRate } from '@/core/storage';
import type { SyncDevice, SyncFolder, TransportProtocol } from '@/core/types';

interface MeshTopologySvgProps {
  readonly devices: readonly SyncDevice[];
  readonly folders: readonly SyncFolder[];
  readonly selectedDeviceId: string;
  readonly onSelectDevice: (deviceId: string) => void;
}

function transportBadge(transport: TransportProtocol): string {
  switch (transport) {
    case 'quic-lan':
      return 'QUIC LAN · TLS 1.3';
    case 'tcp-lan':
      return 'TCP LAN · TLS 1.3';
    case 'quic-wan':
      return 'QUIC WAN · TLS 1.3';
    case 'tcp-wan':
      return 'TCP WAN · TLS 1.3';
    case 'relay':
      return 'QUIC Relay · TLS 1.3';
  }
}

function computeRemoteCoordinates(
  count: number,
  cx: number,
  cy: number,
): Array<{ x: number; y: number }> {
  if (count === 0) return [];
  if (count === 1) return [{ x: cx + 220, y: cy }];
  if (count === 2) {
    return [
      { x: cx - 220, y: cy - 40 },
      { x: cx + 220, y: cy - 40 },
    ];
  }
  if (count === 3) {
    return [
      { x: 132, y: 88 },
      { x: 548, y: 88 },
      { x: 548, y: 262 },
    ];
  }

  const coords: Array<{ x: number; y: number }> = [];
  const rx = 228;
  const ry = 114;
  for (let i = 0; i < count; i += 1) {
    const angle = (-Math.PI * 0.78) + (i * (Math.PI * 2)) / count;
    coords.push({
      x: Math.round(cx + Math.cos(angle) * rx),
      y: Math.round(cy + Math.sin(angle) * ry),
    });
  }
  return coords;
}

export const MeshTopologySvg: React.FC<MeshTopologySvgProps> = ({
  devices,
  folders,
  selectedDeviceId,
  onSelectDevice,
}) => {
  const localDevice = devices.find((d) => d.role === 'local') ?? devices[0];
  const remoteDevices = devices.filter((d) => d.role === 'remote');

  const cx = 310;
  const cy = 180;
  const remotePositions = computeRemoteCoordinates(remoteDevices.length, cx, cy);
  const bgGridId = React.useId();
  const nodeGradId = React.useId();

  return (
    <div
      className="relative w-full overflow-hidden rounded-xl border"
      style={{
        borderColor: 'var(--sy-border)',
        backgroundColor: 'var(--sy-svg-bg)',
      }}
    >
      <svg
        data-testid="sy-mesh-svg"
        viewBox="0 0 680 348"
        className="block h-auto w-full select-none"
        role="img"
        aria-label="Syncthing Peer-to-Peer Device Mesh Topology"
      >
        <defs>
          <pattern
            id={bgGridId}
            width="28"
            height="28"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M 28 0 L 0 0 0 28"
              fill="none"
              stroke="var(--sy-svg-grid)"
              strokeWidth="1"
            />
          </pattern>
          <linearGradient id={nodeGradId} x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="#0882C8" />
            <stop offset="100%" stopColor="#26B6DB" />
          </linearGradient>
        </defs>

        <rect x="0" y="0" width="680" height="348" fill={`url(#${bgGridId})`} />

        {/* Outer P2P discovery halo */}
        <circle
          cx={cx}
          cy={cy}
          r="138"
          fill="none"
          stroke="var(--sy-accent-border)"
          strokeWidth="1.25"
          strokeDasharray="4 6"
          opacity="0.65"
        />

        {/* Peer-to-peer links */}
        {remoteDevices.map((peer, index) => {
          const pos = remotePositions[index] ?? { x: cx + 210, y: cy };
          const midX = Math.round((cx + pos.x) / 2);
          const midY = Math.round((cy + pos.y) / 2);
          const isSelected = selectedDeviceId === peer.id;
          const isPaused = peer.paused || peer.status === 'paused' || peer.status === 'disconnected';
          const isRelay = peer.transport === 'relay';
          const strokeColor = isPaused
            ? 'var(--sy-text-muted)'
            : isRelay
              ? '#6366f1'
              : '#0882C8';

          return (
            <g key={`link-${peer.id}`}>
              <line
                x1={cx}
                y1={cy}
                x2={pos.x}
                y2={pos.y}
                stroke={strokeColor}
                strokeWidth={isSelected ? 3.2 : 2.2}
                strokeOpacity={isPaused ? 0.35 : 0.78}
                strokeDasharray={isPaused ? '5 5' : isRelay ? '7 4' : undefined}
              />
              {!isPaused && (
                <line
                  x1={cx}
                  y1={cy}
                  x2={pos.x}
                  y2={pos.y}
                  stroke="#26B6DB"
                  strokeWidth="2.2"
                  strokeDasharray="6 22"
                  className="sy-link-flow"
                  opacity="0.9"
                />
              )}
              {/* QUIC/TLS link badge */}
              <g transform={`translate(${midX}, ${midY})`}>
                <rect
                  x="-64"
                  y="-14"
                  width="128"
                  height="28"
                  rx="7"
                  fill="var(--sy-surface)"
                  stroke={isSelected ? '#0882C8' : 'var(--sy-border-strong)'}
                  strokeWidth={isSelected ? 1.5 : 1}
                />
                <text
                  x="0"
                  y="-1"
                  textAnchor="middle"
                  fill="var(--sy-text)"
                  fontSize="9.5"
                  fontWeight="600"
                >
                  {isPaused ? 'PAUSED · TLS 1.3' : transportBadge(peer.transport)}
                </text>
                <text
                  x="0"
                  y="10"
                  textAnchor="middle"
                  fill="var(--sy-text-muted)"
                  fontSize="8.5"
                  className="font-mono-tech"
                >
                  {isPaused
                    ? '0 B/s'
                    : `${peer.latencyMs}ms · ↓${formatRate(peer.downRateKbps)}`}
                </text>
              </g>
            </g>
          );
        })}

        {/* Local Workstation center node */}
        {localDevice && (
          <g
            transform={`translate(${cx}, ${cy})`}
            onClick={() => onSelectDevice(localDevice.id)}
            style={{ cursor: 'pointer' }}
            role="button"
            tabIndex={0}
            aria-label={`Inspect local device ${localDevice.name}`}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelectDevice(localDevice.id);
              }
            }}
          >
            <circle
              r="34"
              fill="none"
              stroke="#26B6DB"
              strokeWidth="2"
              className="sy-pulse-ring"
            />
            {selectedDeviceId === localDevice.id && (
              <circle
                r="40"
                fill="none"
                stroke="#0882C8"
                strokeWidth="2.5"
                strokeDasharray="4 3"
              />
            )}
            <circle r="32" fill={`url(#${nodeGradId})`} />
            <circle
              r="23"
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="2.5"
              opacity="0.92"
            />
            <circle cx="0" cy="0" r="5" fill="#FFFFFF" />
            <circle cx="14" cy="-9" r="3.2" fill="#FFFFFF" />
            <circle cx="10" cy="14" r="3.2" fill="#FFFFFF" />
            <circle cx="-15" cy="6" r="3.2" fill="#FFFFFF" />
            <line x1="0" y1="0" x2="14" y2="-9" stroke="#FFFFFF" strokeWidth="2" />
            <line x1="0" y1="0" x2="10" y2="14" stroke="#FFFFFF" strokeWidth="2" />
            <line x1="0" y1="0" x2="-15" y2="6" stroke="#FFFFFF" strokeWidth="2" />

            <rect
              x="-78"
              y="40"
              width="156"
              height="40"
              rx="8"
              fill="var(--sy-surface)"
              stroke={
                selectedDeviceId === localDevice.id ? '#0882C8' : 'var(--sy-border-strong)'
              }
              strokeWidth="1.25"
            />
            <text
              x="0"
              y="56"
              textAnchor="middle"
              fill="var(--sy-text)"
              fontSize="11.5"
              fontWeight="700"
            >
              {localDevice.name}
            </text>
            <text
              x="0"
              y="71"
              textAnchor="middle"
              fill="var(--sy-accent)"
              fontSize="9.5"
              fontWeight="600"
              className="font-mono-tech"
            >
              LOCAL · {localDevice.shortId}
            </text>
          </g>
        )}

        {/* Remote Peer Nodes */}
        {remoteDevices.map((peer, index) => {
          const pos = remotePositions[index] ?? { x: cx + 210, y: cy };
          const isSelected = selectedDeviceId === peer.id;
          const isPaused = peer.paused || peer.status === 'paused';
          const sharedCount = folders.filter((f) => f.sharedWith.includes(peer.id)).length;
          const statusDotColor = isPaused
            ? '#94a3b8'
            : peer.status === 'syncing'
              ? '#0882C8'
              : '#10b981';

          return (
            <g
              key={peer.id}
              transform={`translate(${pos.x}, ${pos.y})`}
              onClick={() => onSelectDevice(peer.id)}
              style={{ cursor: 'pointer' }}
              role="button"
              tabIndex={0}
              aria-label={`Inspect remote device ${peer.name}`}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectDevice(peer.id);
                }
              }}
            >
              {isSelected && (
                <rect
                  x="-82"
                  y="-32"
                  width="164"
                  height="66"
                  rx="13"
                  fill="none"
                  stroke="#0882C8"
                  strokeWidth="2.5"
                />
              )}
              <rect
                x="-78"
                y="-28"
                width="156"
                height="58"
                rx="10"
                fill="var(--sy-surface)"
                stroke={isSelected ? '#0882C8' : 'var(--sy-border-strong)'}
                strokeWidth="1.25"
              />
              <circle cx="-62" cy="-9" r="5" fill={statusDotColor} />
              <text
                x="-50"
                y="-5"
                fill="var(--sy-text)"
                fontSize="11.5"
                fontWeight="700"
              >
                {peer.name.slice(0, 17)}
              </text>
              <text
                x="-66"
                y="10"
                fill="var(--sy-text-muted)"
                fontSize="9"
                className="font-mono-tech"
              >
                {peer.shortId} · {sharedCount} {sharedCount === 1 ? 'folder' : 'folders'}
              </text>
              <text
                x="-66"
                y="22"
                fill={isPaused ? 'var(--sy-text-muted)' : 'var(--sy-accent)'}
                fontSize="8.5"
                className="font-mono-tech"
              >
                {isPaused
                  ? 'Paused'
                  : `↑${formatRate(peer.upRateKbps)} · ${peer.introducer ? 'Introducer' : peer.status}`}
              </text>
            </g>
          );
        })}

        {/* Legend pill */}
        <g transform="translate(16, 316)">
          <rect
            x="0"
            y="0"
            width="234"
            height="22"
            rx="6"
            fill="var(--sy-surface)"
            stroke="var(--sy-border)"
            strokeWidth="1"
            opacity="0.95"
          />
          <circle cx="14" cy="11" r="4" fill="#10b981" />
          <text x="23" y="14.5" fontSize="9.5" fill="var(--sy-text-secondary)">
            Connected
          </text>
          <circle cx="88" cy="11" r="4" fill="#0882C8" />
          <text x="97" y="14.5" fontSize="9.5" fill="var(--sy-text-secondary)">
            Syncing
          </text>
          <circle cx="150" cy="11" r="4" fill="#6366f1" />
          <text x="159" y="14.5" fontSize="9.5" fill="var(--sy-text-secondary)">
            Relay TLS
          </text>
        </g>
      </svg>
    </div>
  );
};
