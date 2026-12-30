/** An optional paper surface around the writing column, independent of document content. */
/** localStorage key for the editor paper-card preference. */
export const PAPER_CARD_STORAGE_KEY = 'lightink.editorPaperCard';

/** 未显式选择时，用连续的书写背景。 */
export const PAPER_CARD_DEFAULT = false;

/** 应用在版心宿主上的纸卡类名（editor.css 消费）。 */
export const PAPER_CARD_CLASS = 'is-paper-card';

export type StorageLike = Pick<Storage, 'getItem' | 'setItem'> | null | undefined;

/** Preserve an explicit choice, even when the application default changes. */
export function resolvePaperCardEnabled(storage: StorageLike): boolean {
  if (storage === null || storage === undefined) {
    return PAPER_CARD_DEFAULT;
  }
  try {
    const raw = storage.getItem(PAPER_CARD_STORAGE_KEY);
    if (raw === null || raw === '') {
      return PAPER_CARD_DEFAULT;
    }
    if (raw === 'false' || raw === '0') {
      return false;
    }
    if (raw === 'true' || raw === '1') {
      return true;
    }
    return PAPER_CARD_DEFAULT;
  } catch {
    return PAPER_CARD_DEFAULT;
  }
}

/** 持久化纸卡偏好（best-effort；隐私模式/配额失败静默忽略）。 */
export function savePaperCardEnabled(storage: StorageLike, enabled: boolean): void {
  if (storage === null || storage === undefined) {
    return;
  }
  try {
    storage.setItem(PAPER_CARD_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    /* privacy mode / quota */
  }
}

/** 解析生产环境的存储句柄（localStorage 不可用时返回 null）。 */
function resolveStorage(): StorageLike {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage;
    }
  } catch {
    /* privacy mode */
  }
  return null;
}

/** 按偏好给编辑器宿主加/去纸卡类；返回最终是否启用（供测试断言）。 */
export function applyPaperCardClass(
  container: HTMLElement,
  enabled: boolean,
): boolean {
  container.classList.toggle(PAPER_CARD_CLASS, enabled);
  return enabled;
}

/** mountEditor 用的默认入口：读偏好并应用到宿主。缺省存储不可用 → 默认开。 */
export function applyPaperCardPreference(container: HTMLElement): boolean {
  return applyPaperCardClass(container, resolvePaperCardEnabled(resolveStorage()));
}
