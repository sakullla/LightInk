/**
 * `general-prefs` — 通用偏好（启动默认表面 + 关闭窗口最小化到托盘，R2 / ADR-2）。
 *
 * 将「关闭窗口最小化到托盘 / 后台运行」从摸鱼模块（`conceal-prefs.ts`）解耦为
 * 独立通用偏好：关闭摸鱼总开关不影响普通用户的系统托盘常驻能力。
 *
 * 存储键为 `lightink.general.prefs`（本机设备级偏好，走普通 localStorage，
 * 不纳入跨设备同步白名单）。首次读取若该键缺失，自动检测旧 `lightink.conceal.prefs`：
 * 当且仅当旧配置同时满足 `enabled !== false && runInBackground === true` 时平滑迁移
 * `closeToTray = true`，否则为 `false`。
 */

import { CONCEAL_PREFS_STORAGE_KEY } from '../conceal/conceal-prefs.js';

export type StartupSurface = 'shelf' | 'editor';

export interface GeneralPrefs {
  /** 冷启动默认进入的表面（Android 端运行期始终固定为 `'shelf'`）。 */
  readonly startupSurface: StartupSurface;
  /** 关闭主窗口时最小化到系统托盘后台运行（桌面专属；移动端恒为 `false`）。 */
  readonly closeToTray: boolean;
}

export interface GeneralPrefsStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const GENERAL_PREFS_STORAGE_KEY = 'lightink.general.prefs';

export function defaultGeneralPrefs(): GeneralPrefs {
  return {
    startupSurface: 'shelf',
    closeToTray: false,
  };
}

function normalizeStartupSurface(raw: unknown, mobile: boolean): StartupSurface {
  if (mobile) return 'shelf';
  return raw === 'editor' ? 'editor' : 'shelf';
}

function migrateCloseToTrayFromConceal(storage: GeneralPrefsStorageLike): boolean {
  try {
    const raw = storage.getItem(CONCEAL_PREFS_STORAGE_KEY);
    if (raw === null || raw === '') return false;
    const parsed = JSON.parse(raw) as { enabled?: unknown; runInBackground?: unknown };
    if (parsed === null || typeof parsed !== 'object') return false;
    const enabled = typeof parsed.enabled === 'boolean' ? parsed.enabled : true;
    const runInBackground = parsed.runInBackground === true;
    return enabled && runInBackground;
  } catch {
    return false;
  }
}

/**
 * 读取通用偏好。
 *
 * - 键缺失时自动从旧 `lightink.conceal.prefs` 平滑迁移 `closeToTray`；
 * - 损坏 JSON 或字段非法时逐字段安全回落默认值；
 * - `options.mobile === true` 时强制 `startupSurface = 'shelf'`、`closeToTray = false`。
 */
export function loadGeneralPrefs(
  storage: GeneralPrefsStorageLike | null | undefined,
  options?: { readonly mobile?: boolean },
): GeneralPrefs {
  const mobile = options?.mobile === true;
  const defaults = defaultGeneralPrefs();
  if (storage == null) {
    return defaults;
  }
  try {
    const raw = storage.getItem(GENERAL_PREFS_STORAGE_KEY);
    if (raw === null || raw === '') {
      return {
        startupSurface: 'shelf',
        closeToTray: mobile ? false : migrateCloseToTrayFromConceal(storage),
      };
    }
    const parsed = JSON.parse(raw) as Partial<GeneralPrefs>;
    if (parsed === null || typeof parsed !== 'object') {
      return defaults;
    }
    return {
      startupSurface: normalizeStartupSurface(parsed.startupSurface, mobile),
      closeToTray: mobile
        ? false
        : typeof parsed.closeToTray === 'boolean'
          ? parsed.closeToTray
          : defaults.closeToTray,
    };
  } catch {
    return defaults;
  }
}

/** 规范化并持久化通用偏好；存储不可用时忽略写异常并返回规范化对象。 */
export function saveGeneralPrefs(
  storage: GeneralPrefsStorageLike | null | undefined,
  next: GeneralPrefs,
  options?: { readonly mobile?: boolean },
): GeneralPrefs {
  const mobile = options?.mobile === true;
  const normalized: GeneralPrefs = {
    startupSurface: normalizeStartupSurface(next.startupSurface, mobile),
    closeToTray: mobile ? false : next.closeToTray === true,
  };
  if (storage != null) {
    try {
      storage.setItem(GENERAL_PREFS_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // 隐私模式或存储配额异常时保持内存态生效。
    }
  }
  return normalized;
}

/** 统一系统托盘挂载判定：通用托盘常驻或摸鱼总开关任一开启即保留托盘。 */
export function shouldKeepTray(general: GeneralPrefs, concealEnabled: boolean): boolean {
  return general.closeToTray || concealEnabled;
}

/** 统一窗口关闭收起到托盘判定：通用关闭到托盘优先，兼容旧摸鱼后台运行开关。 */
export function shouldCloseToTray(
  general: GeneralPrefs,
  conceal: { readonly enabled: boolean; readonly runInBackground: boolean },
): boolean {
  return general.closeToTray || (conceal.enabled && conceal.runInBackground);
}
