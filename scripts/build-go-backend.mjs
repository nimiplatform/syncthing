import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const forceRebuild = process.argv.includes('--force');
const exeName = process.platform === 'win32' ? 'syncthing.exe' : 'syncthing';
const outDir = path.join(appRoot, 'dist-electron', 'bin');
const outBinary = path.join(outDir, exeName);
const guiDir = path.join(appRoot, 'gui');
const guiAssetsFile = path.join(appRoot, 'lib', 'api', 'auto', 'gui.files.go');

function resolveGoExecutable() {
  if (process.env.GO_BIN && existsSync(process.env.GO_BIN)) {
    return process.env.GO_BIN;
  }
  if (process.platform === 'win32') {
    const standardPath = 'C:\\Program Files\\Go\\bin\\go.exe';
    if (existsSync(standardPath)) {
      return standardPath;
    }
  }
  return 'go';
}

function resolveBuildStamp() {
  const res = spawnSync('git', ['show', '-s', '--format=%ct', 'HEAD'], {
    cwd: appRoot,
    encoding: 'utf8',
    windowsHide: true,
  });
  const parsed = res.status === 0 ? Number.parseInt(res.stdout.trim(), 10) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? String(parsed) : String(Math.floor(Date.now() / 1000));
}

function latestMtimeMs(targetPath, matcher = null) {
  if (!existsSync(targetPath)) {
    return 0;
  }
  const stat = statSync(targetPath);
  if (!stat.isDirectory()) {
    return stat.mtimeMs;
  }
  let latest = stat.mtimeMs;
  for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules'
      || entry.name === '.git'
      || entry.name === 'dist'
      || entry.name === 'dist-electron'
      || entry.name === 'dist-electron-package'
    ) {
      continue;
    }
    const child = path.join(targetPath, entry.name);
    if (entry.isDirectory()) {
      latest = Math.max(latest, latestMtimeMs(child, matcher));
    } else if (!matcher || matcher(entry.name)) {
      latest = Math.max(latest, statSync(child).mtimeMs);
    }
  }
  return latest;
}

const isGoSource = (name) => name.endsWith('.go') || name === 'go.mod' || name === 'go.sum' || name.endsWith('.sql');

const guiSourceMtime = latestMtimeMs(guiDir);
const assetsMtime = existsSync(guiAssetsFile) ? statSync(guiAssetsFile).mtimeMs : 0;
const needsAssets = forceRebuild || !existsSync(guiAssetsFile) || assetsMtime < guiSourceMtime;

if (!forceRebuild && !needsAssets && existsSync(outBinary)) {
  const binaryMtime = statSync(outBinary).mtimeMs;
  const sourceMtime = Math.max(
    latestMtimeMs(path.join(appRoot, 'go.mod'), isGoSource),
    latestMtimeMs(path.join(appRoot, 'go.sum'), isGoSource),
    latestMtimeMs(path.join(appRoot, 'cmd', 'syncthing'), isGoSource),
    latestMtimeMs(path.join(appRoot, 'internal'), isGoSource),
    latestMtimeMs(path.join(appRoot, 'lib'), isGoSource),
    latestMtimeMs(path.join(appRoot, 'proto'), isGoSource),
    assetsMtime,
  );
  if (binaryMtime >= sourceMtime) {
    process.stdout.write(`[syncthing] Pure-Go backend binary up-to-date: ${outBinary}\n`);
    process.exit(0);
  }
}

mkdirSync(outDir, { recursive: true });
const pkg = JSON.parse(readFileSync(path.join(appRoot, 'package.json'), 'utf8'));
const version = typeof pkg.version === 'string' && pkg.version ? pkg.version : '2.2.0';
const buildStamp = resolveBuildStamp();
const goBin = resolveGoExecutable();

const env = {
  ...process.env,
  CGO_ENABLED: '0',
  GOTOOLCHAIN: process.env.GOTOOLCHAIN || 'auto',
  SOURCE_DATE_EPOCH: buildStamp,
};

if (needsAssets) {
  process.stdout.write('[syncthing] Embedding upstream Web GUI assets into lib/api/auto/gui.files.go...\n');
  const genResult = spawnSync(
    goBin,
    ['run', './script/genassets.go', '-o', guiAssetsFile, guiDir],
    {
      cwd: appRoot,
      env,
      stdio: 'inherit',
      windowsHide: true,
    },
  );
  if (genResult.status !== 0) {
    throw genResult.error || new Error(`Syncthing GUI asset generation failed with exit code ${String(genResult.status)}`);
  }
}

const ldflags = [
  '-w',
  '-s',
  '-buildid=',
  `-X github.com/syncthing/syncthing/lib/build.Version=v${version}`,
  `-X github.com/syncthing/syncthing/lib/build.Stamp=${buildStamp}`,
  '-X github.com/syncthing/syncthing/lib/build.User=nimi',
  '-X github.com/syncthing/syncthing/lib/build.Host=nimi',
  '-X github.com/syncthing/syncthing/lib/build.Tags=noupgrade',
].join(' ');

process.stdout.write(`[syncthing] Building pure-Go (CGO_ENABLED=0, modernc.org/sqlite) Syncthing binary (${exeName})...\n`);
const buildResult = spawnSync(
  goBin,
  [
    'build',
    '-trimpath',
    '-tags', 'noupgrade',
    '-ldflags', ldflags,
    '-o', outBinary,
    './cmd/syncthing',
  ],
  {
    cwd: appRoot,
    env,
    stdio: 'inherit',
    windowsHide: true,
  },
);

if (buildResult.status !== 0) {
  throw buildResult.error || new Error(`Syncthing Go backend build failed with exit code ${String(buildResult.status)}`);
}

process.stdout.write(`[syncthing] Built pure-Go Syncthing binary: ${outBinary}\n`);
