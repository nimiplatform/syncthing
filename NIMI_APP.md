# Syncthing — Decentralized P2P Sync Console & `.stignore` Workbench

Syncthing is a local-first peer-to-peer synchronization console, authentic `.stignore` pattern evaluator, and `.sync-conflict` diff resolver modeled on the open-source Syncthing architecture. Inspect your device mesh topology, test complex ignore rules before deploying them to live devices, resolve sync conflicts line by line, export authentic `config.xml` files, and optionally design tailored folder profiles with the on-demand AI Sync Diagnostics & `.stignore` Architect.

## First Steps

1. **Inspect the P2P Mesh Topology — 100% offline** — Syncthing opens straight into a working local mesh featuring your local **Desktop Workstation** (with a valid Luhn-32 Base32 Device ID) connected to **ThinkPad X1**, **Home NAS Vault**, and **Pixel Phone** over QUIC/TCP TLS 1.3 links, plus four pre-configured folders (**Obsidian Notes**, **KeePassXC Vault**, **Family Photos**, and **Projects Archive**). No sign-in or server is required.
2. **Manage Folders, Devices & `config.xml`** — Click any peer node in the SVG mesh to inspect transport latency, throughput, and shared folders, or pause/resume and trigger rescans on any folder. Add new folders or devices (with real Syncthing Luhn-32 Device ID check-digit validation), and export or import standard Syncthing `config.xml` or JSON cluster snapshots.
3. **Evaluate `.stignore` Rules Live** — Open **`.stignore` Evaluator** to edit per-folder ignore files using authentic Syncthing syntax: `(?d)` deletable, `(?i)` case-insensitive, `!` negation, `**` recursive globs, `/root`-anchored patterns, `#escape=`, and `//` comments. Test any file path and inspect the exact winning rule line and step-by-step evaluation trace.
4. **Resolve Sync Conflicts Side by Side** — Switch to **Conflict Resolver** to review `.sync-conflict-YYYYMMDD-HHMMSS-DEVICEID` files with line-by-line side-by-side diffs, then click **Keep Local**, **Accept Remote**, or **Merge & Resolve**.

## On-Demand AI Sync Diagnostics & `.stignore` Architect (Nimi Runtime)

Click **AI Architect** in the top bar whenever you want AI help diagnosing a cluster layout or drafting a new folder profile and `.stignore` ruleset:

- Uses the optional `sync_architect` (`text.generate`) model slot, selectable via the model pill inside the drawer.
- Generates a structured folder profile, versioning recommendation, conflict-risk diagnosis, and validated `.stignore` rules.
- Click **Apply Sync Folder / `.stignore` Profile** to save the generated folder directly into your local cluster workspace.

If Nimi is not connected or no model is configured for `sync_architect`, requesting generation opens Nimi Center to guide connection or model selection while leaving all local folders, devices, `.stignore` rules, and conflict resolutions intact.

## Cross-App Mesh Integration

When connected to Nimi Runtime, Syncthing passively exposes the read-only integration `io.github.nimiplatform.syncthing.mesh.v1` with two operations:

- `mesh.get_health` — Summarizes local device identity, peer connectivity, folder counts, unresolved conflict count, and aggregate transfer rates.
- `mesh.list_folders` — Lists configured sync folders with sync state, versioning policy, shared peer count, and active `.stignore` rule count.

## Data Handling & Storage

- All devices, folders, `.stignore` rules, test paths, and conflict resolutions are stored locally in your browser (`localStorage`).
- Syncthing makes zero direct external network requests and sends zero telemetry. Only explicit, user-triggered invocations of **AI Architect** send your prompt and cluster summary to your configured Nimi Runtime model slot.

## Limitations

- This standalone local-first web console models Syncthing configuration, `.stignore` evaluation, `config.xml` portability, and conflict diff resolution inside the browser; it does not run the native Go background daemon or directly read/write host filesystem directories over live BEP sockets.
- `#include` directives in `.stignore` are parsed and flagged as informational entries because the web sandbox cannot read external files from disk.

## Help & Upstream Project

- Syncthing Nimi adaptation & issue tracker: https://github.com/nimiplatform/syncthing/issues
- Upstream Syncthing project (MPL-2.0 License): https://github.com/syncthing/syncthing
- Official Syncthing documentation & `.stignore` specification: https://docs.syncthing.net/users/ignoring.html
