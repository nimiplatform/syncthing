# Syncthing

Syncthing is a decentralized, continuous peer-to-peer file synchronization application powered by the real embedded pure-Go and SQLite (`modernc.org/sqlite`) Syncthing v2.2.0 engine and its upstream Web GUI. Synchronize folders directly across your own devices over encrypted TLS 1.3 QUIC/TCP connections without a central cloud server, expose live sync state to authorized Nimi apps, and optionally invoke the on-demand Nimi **Sync Assistant** for live diagnostics and `.stignore` generation.

## First Steps

1. **Launch into the Real Syncthing Web GUI** — Syncthing starts an embedded local daemon automatically inside your Nimi host profile (`syncthing-home/`) with its own generated TLS device identity and SQLite index database. No Nimi sign-in or external account is required.
2. **Add Local Folders & Pair Devices** — Use **Add Folder** in the Syncthing Web GUI to select any local directory to sync, and exchange Device IDs via **Actions → Show ID** and **Add Remote Device** to connect peers on your LAN or over the internet.
3. **Inspect Live Diagnostics or Draft `.stignore` Rules on Demand** — Click **Sync Assistant** in the bottom-right corner whenever you want AI assistance grounded in your running Syncthing daemon.

## On-Demand AI Sync Assistant (Nimi Runtime)

The floating **Sync Assistant** drawer uses the optional `sync_architect` (`text.generate`) model slot strictly when you click **Diagnose Live Sync** or **Generate `.stignore`**:

- **Sync Diagnostics**: Reads live data from Syncthing's local REST API (`/rest/system/status`, `/rest/system/connections`, `/rest/config/folders`, `/rest/db/status`, and `/rest/system/error`) and summarizes folder health, out-of-sync files, peer status, and concrete remediation steps.
- **`.stignore` Generator**: Drafts authentic Syncthing ignore patterns (`//` comments, `(?d)` deletable caches, `(?i)` case-insensitive rules, `!` negations before broad globs) tailored to a selected folder or preset, lets you edit the draft, and applies it directly via `/rest/db/ignores` followed by a folder rescan.

If Nimi Runtime is disconnected or no model is selected for `sync_architect`, requesting generation opens Nimi Center to connect or pick a model while leaving your running Syncthing daemon, folders, and local drafts untouched.

## Cross-App Folder Sync Integration

When connected to Nimi Runtime, Syncthing passively registers the Nimi Integration `io.github.nimiplatform.syncthing.sync.v1` backed directly by the live local Syncthing REST API:

- `sync.list_folders` (read) — Returns your local Device ID, daemon version, and live sync state/counts for all configured folders.
- `sync.folder_status` (read) — Returns detailed `/rest/db/status` metrics and active `.stignore` rule count for a single folder ID.
- `sync.trigger_rescan` (write) — Triggers a live `/rest/db/scan` on all folders or a specific configured folder and optional subpath.

## Data Handling, Storage & Networking

- **App-owned OS storage**: Syncthing stores its XML configuration (`config.xml`), TLS device keypair (`cert.pem`, `key.pem`), and SQLite block index database (`index-v2/`) inside `syncthing-home/` in your Nimi-assigned Electron `userData` directory on this computer, alongside whatever local folders you configure to sync. This storage is machine-local and **not** isolated per Nimi account.
- **Account sign-out behavior**: Signing out of or switching a Nimi account resets only the renderer's Nimi AI and Integration session (`io.github.nimiplatform.syncthing.sync.v1`); your local `syncthing-home/` configuration, device identity, SQLite index, and synced folders remain intact on this PC.
- **P2P & LAN/WAN networking**: The embedded Syncthing GUI and REST API bind strictly to loopback (`127.0.0.1` on an ephemeral port with a host-managed API key). Syncthing's file synchronization protocol uses direct P2P/LAN discovery and, unless disabled in Syncthing settings, upstream Syncthing global discovery, NAT traversal, and relay servers to connect your explicitly paired peer devices.
- **AI privacy**: Only explicit, user-triggered clicks in **Sync Assistant** send your prompt and compact folder/status metadata (never synced file contents) to your chosen Nimi Runtime text model.

## Limitations & Process Lifecycle

- **Active window lifecycle**: The embedded Syncthing daemon runs while the Syncthing application window is open. Closing the application cleanly requests `/rest/system/shutdown` and stops the `syncthing` process so no background daemon remains running after close.
- Automatic self-upgrades inside the embedded binary are disabled (`noupgrade`); updates are delivered through the Nimi App package.

## Help & Upstream Project

- Nimi adaptation repository & issue tracker: https://github.com/nimiplatform/syncthing/issues
- Upstream Syncthing project (MPL-2.0 License): https://github.com/syncthing/syncthing
- Official Syncthing documentation & `.stignore` reference: https://docs.syncthing.net/
