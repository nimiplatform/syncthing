import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { createSeedClusterState } from './core/seed';
import { STORAGE_KEY } from './core/storage';
import type { RequireRuntimeFn } from './nimi/runtime';

describe('Syncthing Nimi v2 App end-to-end interactions', () => {
  beforeEach(() => {
    window.localStorage.removeItem(STORAGE_KEY);
  });

  it('renders offline guest mesh with SVG topology, folders, and zero forced login prompts', () => {
    const requireSpy = vi.fn<RequireRuntimeFn>();
    render(<App initialCluster={createSeedClusterState()} requireRuntimeFn={requireSpy} />);

    // Passive lifecycle: requireNimiRuntime must NEVER run on boot
    expect(requireSpy).not.toHaveBeenCalled();

    expect(screen.getByTestId('sy-nav-mesh')).toBeInTheDocument();
    expect(screen.getByTestId('sy-nav-ignore')).toBeInTheDocument();
    expect(screen.getByTestId('sy-nav-conflicts')).toBeInTheDocument();
    expect(screen.getByTestId('sy-mesh-svg')).toBeInTheDocument();
    expect(screen.getByTestId('sy-folder-count')).toHaveTextContent('4');
    expect(screen.getByTestId('sy-open-ai-btn')).toBeInTheDocument();

    // AI drawer is closed by default
    expect(screen.queryByTestId('sy-ai-drawer')).not.toBeInTheDocument();

    // Pre-seeded folders & remote peers visible
    expect(screen.getByText('Obsidian Notes')).toBeInTheDocument();
    expect(screen.getByText('KeePassXC Vault')).toBeInTheDocument();
    expect(screen.getByText('Family Photos')).toBeInTheDocument();
    expect(screen.getByText('Projects Archive')).toBeInTheDocument();
  });

  it('evaluates live .stignore rules and custom test paths in the .stignore workbench', async () => {
    const user = userEvent.setup();
    render(<App initialCluster={createSeedClusterState()} />);

    await user.click(screen.getByTestId('sy-nav-ignore'));

    const pathInput = screen.getByLabelText(/Test file path against \.stignore/i);
    await user.type(pathInput, 'Subdir/THUMBS.DB');

    // Live match shows IGNORED (?d) and exact line number for (?d)(?i)thumbs.db
    expect(screen.getAllByText('IGNORED (?d)').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Live Match:/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Line 10/i).length).toBeGreaterThanOrEqual(2);

    await user.click(screen.getByRole('button', { name: /Pin Path/i }));
    expect(screen.getByText('Subdir/THUMBS.DB')).toBeInTheDocument();
  });

  it('resolves a .sync-conflict entry side-by-side and updates the conflict badge', async () => {
    const user = userEvent.setup();
    render(<App initialCluster={createSeedClusterState()} />);

    const conflictsTab = screen.getByTestId('sy-nav-conflicts');
    expect(within(conflictsTab).getByText('3')).toBeInTheDocument();

    await user.click(conflictsTab);
    expect(screen.getAllByText(/2026-12-19\.sync-conflict-/i).length).toBeGreaterThanOrEqual(2);

    await user.click(screen.getByRole('button', { name: /Merge & Resolve/i }));
    expect(within(conflictsTab).getByText('2')).toBeInTheDocument();
    expect(screen.getByText(/Resolved via/i)).toBeInTheDocument();
  });

  it('supports pausing/resuming folders, adding a folder via modal, and opening config.xml export', async () => {
    const user = userEvent.setup();
    render(<App initialCluster={createSeedClusterState()} />);

    // Open Add Folder modal and create a new folder
    await user.click(screen.getByRole('button', { name: /Add Folder/i }));
    await user.type(screen.getByPlaceholderText(/Research Papers/i), 'Design Assets');
    await user.click(screen.getByRole('button', { name: /Create Sync Folder/i }));

    expect(screen.getByTestId('sy-folder-count')).toHaveTextContent('5');
    expect(screen.getByText('Design Assets')).toBeInTheDocument();

    // Open Config XML modal and inspect exported XML
    await user.click(screen.getByRole('button', { name: /Config XML/i }));
    expect(screen.getByText(/<configuration version="52">/i)).toBeInTheDocument();
    await user.click(screen.getByLabelText(/Close Config Portability modal/i));
  });

  it('runs AI Sync Architect drawer, shows sy-ai-error on failure, and applies generated folder to increment sy-folder-count', async () => {
    const user = userEvent.setup();
    const controller = new AbortController();

    let callIndex = 0;
    const mockRequireRuntime = vi.fn<RequireRuntimeFn>(async () => {
      callIndex += 1;
      if (callIndex === 1) {
        return {
          ok: true,
          scope: {
            signal: controller.signal,
            client: {
              ai: {
                text: {
                  streamTurn: async () => ({
                    cancel: async () => undefined,
                    async *[Symbol.asyncIterator]() {
                      yield {
                        type: 'failed',
                        reasonCode: 'MODEL_OFFLINE',
                        actionHint: 'Start local runtime',
                      };
                    },
                  }),
                },
              },
            },
          } as never,
        };
      }

      const validJson = JSON.stringify({
        folderId: 'rust-ts-lab',
        folderLabel: 'Rust & TypeScript Lab',
        folderPath: '~/Code/RustTsLab',
        folderType: 'sendreceive',
        versioning: 'staggered',
        rescanIntervalS: 1800,
        diagnosticSummary: 'Optimal cross-platform monorepo sync profile.',
        recommendations: ['Keep !.env.example above broad ignores'],
        stignoreLines: [
          '!.env.example',
          '!/docs/dist/**',
          'target/',
          'node_modules',
          '(?d)(?i)thumbs.db',
        ],
        sampleTestPaths: ['.env.example', 'target/debug/main', 'Thumbs.db'],
      });

      return {
        ok: true,
        scope: {
          signal: controller.signal,
          client: {
            ai: {
              text: {
                streamTurn: async () => ({
                  cancel: async () => undefined,
                  async *[Symbol.asyncIterator]() {
                    yield { type: 'delta', text: validJson };
                    yield { type: 'completed', finishReason: 'stop' };
                  },
                }),
              },
            },
          },
        } as never,
      };
    });

    render(
      <App
        initialCluster={createSeedClusterState()}
        requireRuntimeFn={mockRequireRuntime}
      />,
    );

    expect(screen.getByTestId('sy-folder-count')).toHaveTextContent('4');

    await user.click(screen.getByTestId('sy-open-ai-btn'));
    const drawer = screen.getByTestId('sy-ai-drawer');
    expect(drawer).toBeInTheDocument();
    expect(drawer.querySelector('nimi-model-pill[slot-id="sync_architect"]')).not.toBeNull();

    // Sample prompt chip populates textarea
    await user.click(screen.getByTestId('sy-ai-sample-btn'));
    const input = screen.getByTestId('sy-ai-input') as HTMLTextAreaElement;
    expect(input.value).toContain('Rust & TypeScript Lab');

    // First attempt fails -> sy-ai-error shown, no fake save button
    await user.click(screen.getByTestId('sy-ai-generate-btn'));
    expect(await screen.findByTestId('sy-ai-error')).toHaveTextContent('MODEL_OFFLINE');
    expect(screen.queryByTestId('sy-ai-save-btn')).not.toBeInTheDocument();

    // Second attempt succeeds -> apply increments sy-folder-count from 4 to 5
    await user.click(screen.getByTestId('sy-ai-generate-btn'));
    const saveBtn = await screen.findByTestId('sy-ai-save-btn');
    await user.click(saveBtn);

    expect(screen.getByTestId('sy-folder-count')).toHaveTextContent('5');
    expect(screen.getByText(/Applied "Rust & TypeScript Lab"/i)).toBeInTheDocument();
  });
});
