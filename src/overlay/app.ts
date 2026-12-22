import {
  parseStignoreLines,
  runSyncthingAiStream,
  SYNC_ARCHITECT_SLOT_ID,
  type SyncthingAiMode,
} from '../nimi/sync-assistant.js';
import {
  applySyncthingFolderIgnores,
  fetchSyncthingDaemonInfo,
  fetchSyncthingDiagnostics,
  openSyncthingHomeDirectory,
  type SyncthingDiagnosticsSnapshot,
} from '../nimi/syncthing-api.js';
import { attachSyncthingScopeLifecycle } from '../nimi/shell-lifecycle.js';

const SPARK_ICON_SVG = `<svg class="syncthing-ai-trigger-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/>
  <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z"/>
</svg>`;

const STIGNORE_PRESETS = [
  {
    label: 'Dev Repo (Node/Go/Rust)',
    prompt: 'Sync source code and docs while ignoring node_modules, build outputs (dist, target, .next), OS metadata, and local .env secrets.',
  },
  {
    label: 'Obsidian / Notes Vault',
    prompt: 'Sync Markdown notes and attachments cleanly while ignoring Obsidian workspace state, cache files, trash, and OS temporary files without causing sync conflicts.',
  },
  {
    label: 'Photos & Media Archive',
    prompt: 'Sync RAW and JPEG photo libraries while ignoring macOS/Windows thumbnail databases, Lightroom previews/caches, and partial downloads.',
  },
] as const;

export interface SyncthingOverlayController {
  readonly openDrawer: (mode?: SyncthingAiMode) => void;
  readonly closeDrawer: () => void;
  readonly getMode: () => SyncthingAiMode;
  readonly getDiagnosticsOutputText: () => string;
  readonly getStignoreDraft: () => string;
  readonly destroy: () => void;
}

/**
 * Safely renders lightweight markdown prose (headings, bullets, fenced code blocks,
 * paragraphs) into DOM nodes without ever assigning untrusted raw HTML.
 */
function renderSafeMarkdownInto(container: HTMLElement, text: string, emptyHint: string): void {
  container.replaceChildren();
  const trimmed = text.trim();
  if (!trimmed) {
    const p = document.createElement('p');
    p.className = 'syncthing-ai-output-empty';
    p.textContent = emptyHint;
    container.appendChild(p);
    return;
  }

  const lines = trimmed.split(/\r?\n/u);
  let activeList: HTMLUListElement | null = null;
  let inCodeBlock = false;
  let codeLines: string[] = [];

  const flushList = (): void => {
    activeList = null;
  };

  for (const rawLine of lines) {
    if (rawLine.trim().startsWith('```')) {
      flushList();
      if (inCodeBlock) {
        const pre = document.createElement('pre');
        pre.textContent = codeLines.join('\n');
        container.appendChild(pre);
        codeLines = [];
        inCodeBlock = false;
      } else {
        inCodeBlock = true;
      }
      continue;
    }

    if (inCodeBlock) {
      codeLines.push(rawLine);
      continue;
    }

    const line = rawLine.trim();
    if (!line) {
      flushList();
      continue;
    }

    const headingMatch = line.match(/^#{1,4}\s+(.+)$/u);
    if (headingMatch?.[1]) {
      flushList();
      const h = document.createElement('h4');
      h.textContent = headingMatch[1].replace(/\*\*/gu, '');
      container.appendChild(h);
      continue;
    }

    const bulletMatch = line.match(/^[-*•]\s+(.+)$/u);
    if (bulletMatch?.[1]) {
      if (!activeList) {
        activeList = document.createElement('ul');
        container.appendChild(activeList);
      }
      const li = document.createElement('li');
      li.textContent = bulletMatch[1].replace(/\*\*/gu, '');
      activeList.appendChild(li);
      continue;
    }

    flushList();
    const p = document.createElement('p');
    p.textContent = line.replace(/\*\*/gu, '');
    container.appendChild(p);
  }

  if (inCodeBlock && codeLines.length > 0) {
    const pre = document.createElement('pre');
    pre.textContent = codeLines.join('\n');
    container.appendChild(pre);
  }
}

export function mountSyncthingOverlayApp(
  mountPoint: HTMLElement,
  options: {
    readonly skipIframeBoot?: boolean;
    readonly fetchDiagnostics?: () => Promise<SyncthingDiagnosticsSnapshot>;
    readonly applyIgnores?: (
      folderId: string,
      ignoreLines: readonly string[],
    ) => Promise<{ readonly ok: true; readonly folderId: string; readonly ignore: readonly string[] }>;
    readonly requireRuntime?: Parameters<typeof runSyncthingAiStream>[0]['requireRuntime'];
  } = {},
): SyncthingOverlayController {
  mountPoint.replaceChildren();

  const loadDiagnostics = options.fetchDiagnostics ?? fetchSyncthingDiagnostics;
  const saveIgnores = options.applyIgnores ?? applySyncthingFolderIgnores;

  const root = document.createElement('div');
  root.className = 'syncthing-shell-root';

  const iframe = document.createElement('iframe');
  iframe.className = 'syncthing-viewport';
  iframe.dataset.testid = 'syncthing-viewport';
  iframe.title = 'Syncthing Web GUI';

  const bootOverlay = document.createElement('div');
  bootOverlay.className = 'syncthing-boot-overlay';
  if (options.skipIframeBoot) {
    bootOverlay.classList.add('is-hidden');
  }
  const spinner = document.createElement('div');
  spinner.className = 'syncthing-boot-spinner';
  const bootText = document.createElement('span');
  bootText.textContent = 'Starting embedded Syncthing daemon…';
  bootOverlay.append(spinner, bootText);

  // Subtle floating on-demand entry point (zero permanent status bar or model pills)
  const triggerBtn = document.createElement('button');
  triggerBtn.type = 'button';
  triggerBtn.className = 'syncthing-ai-trigger';
  triggerBtn.dataset.testid = 'nimi-syncthing-ai-btn';
  triggerBtn.setAttribute('aria-label', 'Open Nimi Sync Assistant');
  triggerBtn.setAttribute('aria-expanded', 'false');
  triggerBtn.innerHTML = `${SPARK_ICON_SVG}<span>Sync Assistant</span>`;

  // Slide-over drawer backdrop + panel
  const backdrop = document.createElement('div');
  backdrop.className = 'syncthing-ai-backdrop';

  const drawer = document.createElement('aside');
  drawer.className = 'syncthing-ai-drawer';
  drawer.dataset.testid = 'nimi-syncthing-ai-drawer';
  drawer.setAttribute('aria-label', 'Nimi Sync Assistant');
  drawer.setAttribute('aria-hidden', 'true');

  // Header
  const header = document.createElement('div');
  header.className = 'syncthing-ai-header';
  const headerLeft = document.createElement('div');
  headerLeft.className = 'syncthing-ai-header-left';
  const titleEl = document.createElement('h2');
  titleEl.className = 'syncthing-ai-title';
  titleEl.textContent = 'Sync Assistant';
  const modelPill = document.createElement('nimi-model-pill');
  modelPill.setAttribute('slot-id', SYNC_ARCHITECT_SLOT_ID);
  headerLeft.append(titleEl, modelPill);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'syncthing-ai-close';
  closeBtn.dataset.testid = 'nimi-syncthing-ai-close';
  closeBtn.setAttribute('aria-label', 'Close drawer');
  closeBtn.textContent = '×';
  header.append(headerLeft, closeBtn);

  // Live daemon telemetry summary bar inside drawer
  const liveBar = document.createElement('div');
  liveBar.className = 'syncthing-live-summary';
  const liveMeta = document.createElement('div');
  liveMeta.className = 'syncthing-live-summary-meta';
  const livePill = document.createElement('span');
  livePill.className = 'syncthing-live-pill';
  livePill.dataset.testid = 'nimi-live-summary';
  livePill.textContent = 'Connecting to local Syncthing daemon…';
  liveMeta.appendChild(livePill);

  const refreshBtn = document.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.className = 'syncthing-btn syncthing-btn-ghost';
  refreshBtn.textContent = 'Refresh';
  liveBar.append(liveMeta, refreshBtn);

  // Mode Tabs
  const tabs = document.createElement('div');
  tabs.className = 'syncthing-ai-tabs';
  tabs.setAttribute('role', 'tablist');

  const diagnoseTabBtn = document.createElement('button');
  diagnoseTabBtn.type = 'button';
  diagnoseTabBtn.className = 'syncthing-ai-tab is-active';
  diagnoseTabBtn.dataset.testid = 'nimi-mode-diagnose';
  diagnoseTabBtn.setAttribute('role', 'tab');
  diagnoseTabBtn.setAttribute('aria-selected', 'true');
  diagnoseTabBtn.textContent = 'Sync Diagnostics';

  const stignoreTabBtn = document.createElement('button');
  stignoreTabBtn.type = 'button';
  stignoreTabBtn.className = 'syncthing-ai-tab';
  stignoreTabBtn.dataset.testid = 'nimi-mode-stignore';
  stignoreTabBtn.setAttribute('role', 'tab');
  stignoreTabBtn.setAttribute('aria-selected', 'false');
  stignoreTabBtn.textContent = '.stignore Generator';

  tabs.append(diagnoseTabBtn, stignoreTabBtn);

  // Body
  const body = document.createElement('div');
  body.className = 'syncthing-ai-body';

  const inputGroup = document.createElement('div');
  inputGroup.className = 'syncthing-ai-input-group';

  const folderRow = document.createElement('div');
  folderRow.className = 'syncthing-field-row is-hidden';
  const folderLabel = document.createElement('label');
  folderLabel.className = 'syncthing-field-label';
  folderLabel.textContent = 'Target folder';
  const folderSelect = document.createElement('select');
  folderSelect.className = 'syncthing-select';
  folderSelect.dataset.testid = 'nimi-stignore-folder-select';
  folderSelect.setAttribute('aria-label', 'Target Syncthing folder');
  folderRow.append(folderLabel, folderSelect);

  const promptTextarea = document.createElement('textarea');
  promptTextarea.className = 'syncthing-ai-textarea';
  promptTextarea.dataset.testid = 'nimi-assistant-prompt';
  promptTextarea.placeholder = 'Optional focus question (e.g. "Why are my folders out of sync?" or leave blank for a full live health check)…';

  const chipsRow = document.createElement('div');
  chipsRow.className = 'syncthing-ai-chips is-hidden';
  for (const preset of STIGNORE_PRESETS) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'syncthing-ai-chip';
    chip.textContent = preset.label;
    chip.addEventListener('click', () => {
      promptTextarea.value = preset.prompt;
      promptTextarea.focus();
    });
    chipsRow.appendChild(chip);
  }

  const actionsRow = document.createElement('div');
  actionsRow.className = 'syncthing-ai-actions';

  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'syncthing-btn syncthing-btn-primary';
  runBtn.dataset.testid = 'nimi-assistant-run';
  runBtn.textContent = 'Diagnose Live Sync';

  const stopBtn = document.createElement('button');
  stopBtn.type = 'button';
  stopBtn.className = 'syncthing-btn is-hidden';
  stopBtn.textContent = 'Stop';

  actionsRow.append(runBtn, stopBtn);
  inputGroup.append(folderRow, promptTextarea, chipsRow, actionsRow);

  const statusLine = document.createElement('div');
  statusLine.className = 'syncthing-status-line';
  statusLine.dataset.testid = 'nimi-assistant-status';

  const outputPanel = document.createElement('div');
  outputPanel.className = 'syncthing-ai-output';
  outputPanel.dataset.testid = 'nimi-assistant-output';

  // Editable .stignore draft section (visible in .stignore mode)
  const stignoreSection = document.createElement('div');
  stignoreSection.className = 'syncthing-stignore-section is-hidden';

  const stignoreToolbar = document.createElement('div');
  stignoreToolbar.className = 'syncthing-stignore-toolbar';
  const stignoreLabel = document.createElement('span');
  stignoreLabel.className = 'syncthing-stignore-label';
  stignoreLabel.textContent = '.stignore Draft';

  const stignoreBtnGroup = document.createElement('div');
  stignoreBtnGroup.className = 'syncthing-ai-actions';

  const copyStignoreBtn = document.createElement('button');
  copyStignoreBtn.type = 'button';
  copyStignoreBtn.className = 'syncthing-btn';
  copyStignoreBtn.textContent = 'Copy';

  const applyStignoreBtn = document.createElement('button');
  applyStignoreBtn.type = 'button';
  applyStignoreBtn.className = 'syncthing-btn syncthing-btn-primary';
  applyStignoreBtn.dataset.testid = 'nimi-stignore-apply';
  applyStignoreBtn.textContent = 'Apply to Folder';

  stignoreBtnGroup.append(copyStignoreBtn, applyStignoreBtn);
  stignoreToolbar.append(stignoreLabel, stignoreBtnGroup);

  const stignoreEditor = document.createElement('textarea');
  stignoreEditor.className = 'syncthing-stignore-editor';
  stignoreEditor.dataset.testid = 'nimi-stignore-editor';
  stignoreEditor.spellcheck = false;
  stignoreEditor.placeholder = '// Generated Syncthing .stignore patterns will appear here.\n// Review or edit lines before applying to a live folder.';

  stignoreSection.append(stignoreToolbar, stignoreEditor);
  body.append(inputGroup, statusLine, outputPanel, stignoreSection);

  // Drawer footer
  const footer = document.createElement('div');
  footer.className = 'syncthing-drawer-footer';

  const copyDeviceBtn = document.createElement('button');
  copyDeviceBtn.type = 'button';
  copyDeviceBtn.className = 'syncthing-btn syncthing-btn-ghost';
  copyDeviceBtn.textContent = 'Copy Device ID';

  const openHomeBtn = document.createElement('button');
  openHomeBtn.type = 'button';
  openHomeBtn.className = 'syncthing-btn syncthing-btn-ghost';
  openHomeBtn.textContent = 'Open Syncthing Home';

  footer.append(copyDeviceBtn, openHomeBtn);

  drawer.append(header, liveBar, tabs, body, footer);
  root.append(iframe, bootOverlay, triggerBtn, backdrop, drawer);
  mountPoint.appendChild(root);

  // State
  let mode: SyncthingAiMode = 'diagnose';
  let isOpen = false;
  let isStreaming = false;
  let activeAbort: AbortController | null = null;
  let latestSnapshot: SyncthingDiagnosticsSnapshot | null = null;
  let diagnoseOutput = '';
  let stignoreOutput = '';

  const setStatus = (message: string, tone: 'neutral' | 'error' | 'success' = 'neutral'): void => {
    statusLine.textContent = message;
    statusLine.classList.toggle('is-error', tone === 'error');
    statusLine.classList.toggle('is-success', tone === 'success');
  };

  const renderFolderSelect = (snapshot: SyncthingDiagnosticsSnapshot | null): void => {
    const previous = folderSelect.value;
    folderSelect.replaceChildren();

    const standaloneOpt = document.createElement('option');
    standaloneOpt.value = '';
    standaloneOpt.textContent = 'Standalone ruleset (copy manually)';
    folderSelect.appendChild(standaloneOpt);

    if (snapshot) {
      for (const folder of snapshot.folders) {
        const opt = document.createElement('option');
        opt.value = folder.id;
        opt.textContent = `${folder.label} (${folder.id})`;
        folderSelect.appendChild(opt);
      }
    }

    if (previous && [...folderSelect.options].some((o) => o.value === previous)) {
      folderSelect.value = previous;
    } else if (snapshot && snapshot.folders.length > 0) {
      folderSelect.value = snapshot.folders[0]!.id;
    }
    updateApplyButtonState();
  };

  const updateApplyButtonState = (): void => {
    const hasTarget = Boolean(folderSelect.value);
    const hasContent = stignoreEditor.value.trim().length > 0;
    applyStignoreBtn.disabled = !hasTarget || !hasContent || isStreaming;
    copyStignoreBtn.disabled = !hasContent;
  };

  const refreshLiveSnapshot = async (silent = false): Promise<SyncthingDiagnosticsSnapshot | null> => {
    try {
      const snapshot = await loadDiagnostics();
      latestSnapshot = snapshot;
      const errCount = snapshot.systemErrors.length;
      livePill.textContent = `${snapshot.shortDeviceId} · ${snapshot.version} · ${snapshot.folders.length} folders · ${snapshot.connectedPeerCount}/${snapshot.configuredPeerCount} peers${errCount > 0 ? ` · ${errCount} errors` : ''}`;
      renderFolderSelect(snapshot);
      if (!silent) {
        setStatus(`Live snapshot updated (${snapshot.folders.length} folder${snapshot.folders.length === 1 ? '' : 's'}).`);
      }
      return snapshot;
    } catch (error) {
      livePill.textContent = 'Waiting for local Syncthing daemon…';
      if (!silent) {
        setStatus(error instanceof Error ? error.message : 'Unable to reach Syncthing daemon.', 'error');
      }
      return null;
    }
  };

  const syncModeUi = (): void => {
    const isDiagnose = mode === 'diagnose';
    diagnoseTabBtn.classList.toggle('is-active', isDiagnose);
    diagnoseTabBtn.setAttribute('aria-selected', String(isDiagnose));
    stignoreTabBtn.classList.toggle('is-active', !isDiagnose);
    stignoreTabBtn.setAttribute('aria-selected', String(!isDiagnose));

    folderRow.classList.toggle('is-hidden', isDiagnose);
    chipsRow.classList.toggle('is-hidden', isDiagnose);
    stignoreSection.classList.toggle('is-hidden', isDiagnose);
    outputPanel.classList.toggle('is-compact', !isDiagnose);

    promptTextarea.placeholder = isDiagnose
      ? 'Optional focus question (e.g. "Check why my folder is out of sync" or leave blank for a full live health check)…'
      : 'Describe what to sync and ignore (e.g. "Sync my TypeScript & Go repo, ignore node_modules, dist, and OS clutter")…';
    runBtn.textContent = isDiagnose ? 'Diagnose Live Sync' : 'Generate .stignore';

    renderSafeMarkdownInto(
      outputPanel,
      isDiagnose ? diagnoseOutput : stignoreOutput,
      isDiagnose
        ? 'Click "Diagnose Live Sync" to analyze real folder states, peer connections, and system errors from your running Syncthing daemon.'
        : 'Describe your folder or pick a preset above, then click "Generate .stignore" to draft authentic Syncthing ignore patterns.',
    );
    updateApplyButtonState();
  };

  const setStreamingState = (streaming: boolean): void => {
    isStreaming = streaming;
    runBtn.disabled = streaming;
    stopBtn.classList.toggle('is-hidden', !streaming);
    updateApplyButtonState();
  };

  const openDrawer = (nextMode?: SyncthingAiMode): void => {
    if (nextMode) {
      mode = nextMode;
    }
    isOpen = true;
    backdrop.classList.add('is-open');
    drawer.classList.add('is-open');
    drawer.setAttribute('aria-hidden', 'false');
    triggerBtn.setAttribute('aria-expanded', 'true');
    syncModeUi();
    void refreshLiveSnapshot(true);
  };

  const closeDrawer = (): void => {
    isOpen = false;
    backdrop.classList.remove('is-open');
    drawer.classList.remove('is-open');
    drawer.setAttribute('aria-hidden', 'true');
    triggerBtn.setAttribute('aria-expanded', 'false');
  };

  // Event handlers
  triggerBtn.addEventListener('click', () => {
    if (isOpen) {
      closeDrawer();
    } else {
      openDrawer();
    }
  });
  closeBtn.addEventListener('click', closeDrawer);
  backdrop.addEventListener('click', closeDrawer);

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && isOpen) {
      closeDrawer();
    }
  };
  document.addEventListener('keydown', onKeyDown);

  diagnoseTabBtn.addEventListener('click', () => {
    mode = 'diagnose';
    syncModeUi();
  });

  stignoreTabBtn.addEventListener('click', () => {
    mode = 'stignore';
    syncModeUi();
    const selectedId = folderSelect.value;
    if (selectedId && !stignoreEditor.value.trim()) {
      const folder = latestSnapshot?.folders.find((f) => f.id === selectedId);
      if (folder && folder.ignoreLines.length > 0) {
        stignoreEditor.value = folder.ignoreLines.join('\n');
        updateApplyButtonState();
      }
    }
  });

  folderSelect.addEventListener('change', () => {
    const selectedId = folderSelect.value;
    const folder = latestSnapshot?.folders.find((f) => f.id === selectedId);
    if (folder && !stignoreEditor.value.trim() && folder.ignoreLines.length > 0) {
      stignoreEditor.value = folder.ignoreLines.join('\n');
    }
    updateApplyButtonState();
  });

  stignoreEditor.addEventListener('input', updateApplyButtonState);

  refreshBtn.addEventListener('click', () => {
    void refreshLiveSnapshot(false);
  });

  stopBtn.addEventListener('click', () => {
    activeAbort?.abort();
  });

  runBtn.addEventListener('click', async () => {
    if (isStreaming) return;
    const currentMode = mode;
    const promptText = promptTextarea.value.trim();

    if (currentMode === 'stignore' && !promptText) {
      setStatus('Describe what files or directories to keep and ignore first.', 'error');
      promptTextarea.focus();
      return;
    }

    setStatus('Reading live Syncthing state…');
    const snapshot = await refreshLiveSnapshot(true);
    if (!snapshot) {
      setStatus('Local Syncthing daemon is not ready yet.', 'error');
      return;
    }

    activeAbort?.abort();
    const controller = new AbortController();
    activeAbort = controller;
    setStreamingState(true);
    setStatus(currentMode === 'diagnose' ? 'Analyzing live Syncthing state…' : 'Generating .stignore patterns…');

    try {
      const result = await runSyncthingAiStream({
        mode: currentMode,
        promptText,
        snapshot,
        targetFolderId: folderSelect.value || undefined,
        signal: controller.signal,
        requireRuntime: options.requireRuntime,
        onDelta: (text) => {
          if (currentMode === 'diagnose') {
            diagnoseOutput = text;
          } else {
            stignoreOutput = text;
          }
          if (mode === currentMode) {
            renderSafeMarkdownInto(outputPanel, text, '');
          }
        },
      });

      if (result.status === 'connection-required') {
        setStatus('Connect Nimi Runtime or select a model in Nimi Center to run Sync Assistant.', 'neutral');
      } else if (result.status === 'canceled') {
        setStatus('Generation stopped.');
      } else if (result.status === 'failed') {
        setStatus(result.message, 'error');
      } else {
        if (currentMode === 'diagnose') {
          diagnoseOutput = result.text;
          setStatus('Live sync diagnostics complete.', 'success');
        } else {
          stignoreOutput = result.text;
          if (result.extractedStignore) {
            stignoreEditor.value = result.extractedStignore;
            setStatus('Generated .stignore draft — review and click "Apply to Folder" or copy.', 'success');
          } else {
            setStatus('Generated response (no fenced .stignore block detected — edit draft below manually).', 'neutral');
          }
        }
        if (mode === currentMode) {
          renderSafeMarkdownInto(outputPanel, result.text, '');
        }
      }
    } finally {
      if (activeAbort === controller) {
        activeAbort = null;
      }
      setStreamingState(false);
    }
  });

  copyStignoreBtn.addEventListener('click', async () => {
    const content = stignoreEditor.value.trim();
    if (!content) return;
    try {
      await navigator.clipboard.writeText(`${content}\n`);
      setStatus('Copied .stignore patterns to clipboard.', 'success');
    } catch {
      setStatus('Clipboard write failed — select and copy from the editor directly.', 'error');
    }
  });

  applyStignoreBtn.addEventListener('click', async () => {
    const folderId = folderSelect.value;
    if (!folderId) {
      setStatus('Choose a configured Syncthing folder first.', 'error');
      return;
    }
    const lines = parseStignoreLines(stignoreEditor.value);
    applyStignoreBtn.disabled = true;
    setStatus(`Applying ${lines.length} line(s) to folder "${folderId}"…`);
    try {
      await saveIgnores(folderId, lines);
      await refreshLiveSnapshot(true);
      setStatus(`Applied .stignore to "${folderId}" and triggered a rescan.`, 'success');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Failed to update folder ignores.', 'error');
    } finally {
      updateApplyButtonState();
    }
  });

  copyDeviceBtn.addEventListener('click', async () => {
    const snapshot = latestSnapshot;
    const deviceId = snapshot?.deviceId;
    if (!snapshot || !deviceId) {
      setStatus('Device ID not loaded yet.', 'error');
      return;
    }
    try {
      await navigator.clipboard.writeText(deviceId);
      setStatus(`Copied Device ID (${snapshot.shortDeviceId}) to clipboard.`, 'success');
    } catch {
      setStatus(`Device ID: ${deviceId}`);
    }
  });

  openHomeBtn.addEventListener('click', async () => {
    const opened = await openSyncthingHomeDirectory();
    if (!opened) {
      setStatus('Unable to open Syncthing home folder.', 'error');
    }
  });

  const clearAccountScopedAiOutputs = (): void => {
    activeAbort?.abort();
    diagnoseOutput = '';
    stignoreOutput = '';
    syncModeUi();
  };

  // Passive scope lifecycle (never clears Syncthing state or local .stignore drafts on transient disconnect;
  // clears private account-scoped AI outputs on genuine sign-out or revocation while keeping local .stignore draft).
  const detachLifecycle = attachSyncthingScopeLifecycle(
    document.querySelector('nimi-shell'),
    {
      onSignedOut: () => {
        clearAccountScopedAiOutputs();
      },
      onAccountRevoked: () => {
        clearAccountScopedAiOutputs();
      },
    },
  );

  // Boot the embedded real Syncthing Web GUI inside the same-origin iframe
  if (!options.skipIframeBoot) {
    iframe.addEventListener('load', () => {
      bootOverlay.classList.add('is-hidden');
    });

    void fetchSyncthingDaemonInfo()
      .then(() => {
        iframe.src = '/syncthing/';
      })
      .catch((error: unknown) => {
        bootText.textContent = error instanceof Error
          ? `Failed to start Syncthing daemon: ${error.message}`
          : 'Failed to start embedded Syncthing daemon.';
      });
  }

  syncModeUi();

  return {
    openDrawer,
    closeDrawer,
    getMode: () => mode,
    getDiagnosticsOutputText: () => diagnoseOutput,
    getStignoreDraft: () => stignoreEditor.value,
    destroy: () => {
      activeAbort?.abort();
      detachLifecycle();
      document.removeEventListener('keydown', onKeyDown);
      mountPoint.replaceChildren();
    },
  };
}
