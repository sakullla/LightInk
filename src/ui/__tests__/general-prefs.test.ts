import { describe, expect, it } from 'vitest';

import { CONCEAL_PREFS_STORAGE_KEY } from '../../conceal/conceal-prefs.js';
import {
  defaultGeneralPrefs,
  GENERAL_PREFS_STORAGE_KEY,
  loadGeneralPrefs,
  saveGeneralPrefs,
  shouldCloseToTray,
  shouldKeepTray,
  type GeneralPrefsStorageLike,
} from '../general-prefs.js';

function createMemoryStorage(initial: Record<string, string> = {}): GeneralPrefsStorageLike {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

describe('general-prefs', () => {
  it('returns safe defaults when storage is empty or unavailable', () => {
    expect(loadGeneralPrefs(null)).toEqual(defaultGeneralPrefs());
    expect(loadGeneralPrefs(createMemoryStorage())).toEqual({
      startupSurface: 'shelf',
      closeToTray: false,
    });
  });

  it('migrates closeToTray on first read when legacy conceal prefs had enabled && runInBackground', () => {
    const storage = createMemoryStorage({
      [CONCEAL_PREFS_STORAGE_KEY]: JSON.stringify({
        enabled: true,
        runInBackground: true,
      }),
    });
    expect(loadGeneralPrefs(storage)).toEqual({
      startupSurface: 'shelf',
      closeToTray: true,
    });
  });

  it('migrates closeToTray when legacy conceal prefs omitted enabled (legacy default true)', () => {
    const storage = createMemoryStorage({
      [CONCEAL_PREFS_STORAGE_KEY]: JSON.stringify({
        runInBackground: true,
      }),
    });
    expect(loadGeneralPrefs(storage).closeToTray).toBe(true);
  });

  it('does not migrate closeToTray when legacy conceal master switch was disabled', () => {
    const storage = createMemoryStorage({
      [CONCEAL_PREFS_STORAGE_KEY]: JSON.stringify({
        enabled: false,
        runInBackground: true,
      }),
    });
    expect(loadGeneralPrefs(storage).closeToTray).toBe(false);
  });

  it('prefers explicit saved general prefs over legacy conceal prefs', () => {
    const storage = createMemoryStorage({
      [CONCEAL_PREFS_STORAGE_KEY]: JSON.stringify({
        enabled: true,
        runInBackground: true,
      }),
      [GENERAL_PREFS_STORAGE_KEY]: JSON.stringify({
        startupSurface: 'editor',
        closeToTray: false,
      }),
    });
    expect(loadGeneralPrefs(storage)).toEqual({
      startupSurface: 'editor',
      closeToTray: false,
    });
  });

  it('falls back safely on corrupted JSON or invalid field types', () => {
    expect(
      loadGeneralPrefs(createMemoryStorage({ [GENERAL_PREFS_STORAGE_KEY]: '{broken' })),
    ).toEqual(defaultGeneralPrefs());

    expect(
      loadGeneralPrefs(
        createMemoryStorage({
          [GENERAL_PREFS_STORAGE_KEY]: JSON.stringify({
            startupSurface: 'unknown',
            closeToTray: 'yes',
          }),
        }),
      ),
    ).toEqual(defaultGeneralPrefs());
  });

  it('forces shelf startup and disables tray on mobile platforms', () => {
    const storage = createMemoryStorage({
      [GENERAL_PREFS_STORAGE_KEY]: JSON.stringify({
        startupSurface: 'editor',
        closeToTray: true,
      }),
    });
    expect(loadGeneralPrefs(storage, { mobile: true })).toEqual({
      startupSurface: 'shelf',
      closeToTray: false,
    });

    const saved = saveGeneralPrefs(
      storage,
      { startupSurface: 'editor', closeToTray: true },
      { mobile: true },
    );
    expect(saved).toEqual({
      startupSurface: 'shelf',
      closeToTray: false,
    });
  });

  it('round-trips saved desktop general prefs', () => {
    const storage = createMemoryStorage();
    const saved = saveGeneralPrefs(storage, {
      startupSurface: 'editor',
      closeToTray: true,
    });
    expect(saved).toEqual({ startupSurface: 'editor', closeToTray: true });
    expect(loadGeneralPrefs(storage)).toEqual({ startupSurface: 'editor', closeToTray: true });
  });

  it('decouples tray lifecycle and close-to-tray from conceal master switch', () => {
    const trayOn = { startupSurface: 'shelf' as const, closeToTray: true };
    const trayOff = { startupSurface: 'shelf' as const, closeToTray: false };

    // Disabling conceal does not remove tray when general closeToTray is enabled.
    expect(shouldKeepTray(trayOn, false)).toBe(true);
    expect(shouldCloseToTray(trayOn, { enabled: false, runInBackground: false })).toBe(true);

    // Conceal enabled keeps tray even when general closeToTray is off.
    expect(shouldKeepTray(trayOff, true)).toBe(true);
    expect(shouldCloseToTray(trayOff, { enabled: true, runInBackground: true })).toBe(true);
    expect(shouldCloseToTray(trayOff, { enabled: false, runInBackground: true })).toBe(false);

    // Both disabled removes tray.
    expect(shouldKeepTray(trayOff, false)).toBe(false);
  });
});
