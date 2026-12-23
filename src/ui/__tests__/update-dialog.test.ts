// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  defaultUpdateDialogLabels,
  mountUpdateBanner,
  openUpdateDialog,
} from '../update-dialog.js';
import {
  createUpdateService,
  type PluginUpdateHandle,
  type UpdateServiceState,
} from '../update-service.js';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

describe('update-dialog & update-banner (R1)', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('disables and guards the header close × button while installing or restarting (P2 fix)', async () => {
    let resolveInstall!: () => void;
    const handle: PluginUpdateHandle = {
      currentVersion: '0.3.11',
      version: '0.4.0',
      body: '## Highlights\n- In-app updater',
      download: vi.fn(async (onEvent) => {
        onEvent?.({ event: 'Started', data: { contentLength: 100 } });
        onEvent?.({ event: 'Finished' });
      }),
      install: vi.fn(() => new Promise<void>((resolve) => {
        resolveInstall = resolve;
      })),
    };

    const service = createUpdateService({
      storage: memoryStorage(),
      getPlatformInfo: async () => ({
        platform: 'windows',
        inAppInstallSupported: true,
        releasePageUrl: 'https://github.com/sakullla/LightInk/releases/latest',
      }),
      checkPluginUpdate: async () => handle,
      relaunchApp: vi.fn(async () => undefined),
    });

    await service.checkForUpdates({ source: 'manual' });
    const onClose = vi.fn();
    const dialog = openUpdateDialog(document, {
      service,
      labels: () => defaultUpdateDialogLabels('en'),
      onClose,
    });

    const dismissBtn = dialog.element.querySelector<HTMLButtonElement>('[data-update-action="dismiss"]')!;
    const primaryBtn = dialog.element.querySelector<HTMLButtonElement>('[data-update-action="primary"]')!;
    expect(dismissBtn.disabled).toBe(false);

    // Trigger download & install -> enters 'installing' lock stage
    primaryBtn.click();
    await vi.waitFor(() => {
      expect(service.getState().installStage).toBe('installing');
    });

    // Header × button is disabled and ignores click events during install lock
    expect(dismissBtn.disabled).toBe(true);
    dismissBtn.disabled = false; // even if forced via DOM, handler must guard with isInstallLocked()
    dismissBtn.click();
    expect(onClose).not.toHaveBeenCalled();
    expect(dialog.element.isConnected).toBe(true);

    // Backdrop pointerdown and Escape also cannot dismiss while locked
    dialog.element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onClose).not.toHaveBeenCalled();
    expect(dialog.element.isConnected).toBe(true);

    // Complete install -> enters restarting (still locked)
    resolveInstall();
    await vi.waitFor(() => {
      expect(service.getState().installStage).toBe('restarting');
    });
    expect(dismissBtn.disabled).toBe(true);

    dialog.destroy();
    service.destroy();
  });

  it('hides the non-blocking auto-update banner immediately when autoCheck is turned off', async () => {
    const service = createUpdateService({
      storage: memoryStorage(),
      getPlatformInfo: async () => ({
        platform: 'macos',
        inAppInstallSupported: false,
        releasePageUrl: 'https://github.com/sakullla/LightInk/releases/latest',
      }),
      checkGithubRelease: async () => ({
        currentVersion: '0.3.11',
        latestVersion: '0.4.0',
        hasUpdate: true,
        notes: 'Release notes line 1',
        releaseUrl: 'https://github.com/sakullla/LightInk/releases/tag/v0.4.0',
        publishedAt: '2026-12-23T00:00:00Z',
      }),
    });

    const onOpenDetails = vi.fn();
    const banner = mountUpdateBanner(document, {
      service,
      labels: () => defaultUpdateDialogLabels('zh-CN'),
      onOpenDetails,
    });
    expect(banner.element.hidden).toBe(true);

    await service.checkForUpdates({ source: 'auto' });
    expect(banner.element.hidden).toBe(false);

    // Turning autoCheck off clears the banner immediately
    service.setAutoCheck(false);
    const state: UpdateServiceState = service.getState();
    expect(state.autoPromptVisible).toBe(false);
    expect(banner.element.hidden).toBe(true);

    banner.destroy();
    service.destroy();
  });
});
