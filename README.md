# Syncthing — Nimi v2 Decentralized P2P Sync Console & `.stignore` Workbench

Local-first Nimi v2 adaptation (`managed-web` + `web`, `app_id: io.github.nimiplatform.syncthing`) of [Syncthing](https://github.com/syncthing/syncthing), licensed under **MPL-2.0** (preserved verbatim in `LICENSE`).

- **Upstream repository**: `https://github.com/syncthing/syncthing`
- **Upstream baseline commit**: `f685b98`
- **License**: Mozilla Public License 2.0 (`LICENSE`)

## Features

- **Interactive SVG P2P Device Mesh Topology**: Visualizes the local device (with authentic Luhn-32 Base32 Syncthing Device ID validation/generation) linked to remote peers over QUIC/TCP TLS 1.3 links with throughput telemetry, folder sync controls (pause/resume/rescan), Add Folder/Device modals, and Syncthing `config.xml` + JSON export/import.
- **Authentic `.stignore` Pattern Evaluator**: Faithful TypeScript port of Syncthing's `lib/ignore` matcher supporting `(?d)` deletable, `(?i)` case-insensitive, `!` negation, `**` recursive globs, `/root`-anchored patterns, trailing `/` directories, `#escape=`, `//` comments, built-in internal/temp detection, and exact matched-line trace inspection.
- **Sync Conflict Diff Resolver**: Side-by-side LCS line diff workbench for `.sync-conflict-YYYYMMDD-HHMMSS-DEVICEID` queues with 1-click **Keep Local**, **Accept Remote**, and **Merge & Resolve** actions.
- **Non-Intrusive Nimi v2 Integration**:
  - Passive sibling `<nimi-shell app-id="io.github.nimiplatform.syncthing"></nimi-shell>` (`access_mode: guest-preview`, zero boot-time login prompts or persistent status bars).
  - Read-only integration provider `io.github.nimiplatform.syncthing.mesh.v1` exposing `mesh.get_health` and `mesh.list_folders`.
  - On-demand **AI Sync Diagnostics & `.stignore` Architect** drawer (`slot_id: sync_architect`, `text.generate`, `maxTokens: 2048`) with 1-click folder/ruleset apply.

## Development & Verification

```bash
pnpm install
pnpm exec nimi-app sync
pnpm run dev:web          # http://127.0.0.1:4528
pnpm run typecheck
pnpm test
pnpm run build
pnpm run build:web
pnpm exec nimi-app check --json
pnpm exec nimi-app pack --target desktop-universal --json
```
