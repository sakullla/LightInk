/**
 * 冷启动预置：在主包求值之前把持久化的主题与首屏底色写到 <html>，
 * 使首帧即与默认首页（书架或编辑器）主题一致，避免暗色书架 + 浅色编辑器
 * 冷启动出现白屏闪烁（R3 / ADR-3）。
 *
 * 作为 index.html 中更早的 module script 加载；刻意保持零依赖、极简。
 * ThemeService 与 app-shell 随后会写入权威值并清理首帧内联兜底样式。
 */

const BUILTIN_THEME_IDS = new Set(['warm-light', 'cool-light', 'dark', 'midnight']);
const DARK_PATTERN = /(?:^|[;{}\s])color-scheme\s*:\s*([^;}{]+)/i;

interface ShelfPreflightPreset {
  readonly bg: string;
  readonly scheme: 'light' | 'dark';
  readonly fallbackDataTheme: 'warm-light' | 'dark' | 'midnight';
}

const SHELF_PREFLIGHT_PRESETS: Readonly<Record<string, ShelfPreflightPreset>> = {
  gallery: { bg: '#f6f7f9', scheme: 'light', fallbackDataTheme: 'warm-light' },
  paper: { bg: '#faf8f4', scheme: 'light', fallbackDataTheme: 'warm-light' },
  moss: { bg: '#f2f6f4', scheme: 'light', fallbackDataTheme: 'warm-light' },
  walnut: { bg: '#1a1715', scheme: 'dark', fallbackDataTheme: 'dark' },
  ink: { bg: '#12151a', scheme: 'dark', fallbackDataTheme: 'midnight' },
};

const EDITOR_PREFLIGHT_BG: Readonly<Record<string, { readonly bg: string; readonly scheme: 'light' | 'dark' }>> = {
  'warm-light': { bg: '#f6f5f2', scheme: 'light' },
  'cool-light': { bg: '#f3f5f8', scheme: 'light' },
  dark: { bg: '#161618', scheme: 'dark' },
  midnight: { bg: '#11141a', scheme: 'dark' },
};

export interface PreflightStorageLike {
  getItem(key: string): string | null;
}

export interface StartupPreflightResult {
  readonly surface: 'shelf' | 'editor';
  readonly dataTheme: string | null;
  readonly backgroundColor: string | null;
  readonly colorScheme: 'light' | 'dark' | null;
}

function readStartupSurface(storage: PreflightStorageLike): 'shelf' | 'editor' {
  try {
    const raw = storage.getItem('lightink.general.prefs');
    if (raw === null || raw === '') return 'shelf';
    const parsed = JSON.parse(raw) as { startupSurface?: unknown } | null;
    return parsed?.startupSurface === 'editor' ? 'editor' : 'shelf';
  } catch {
    return 'shelf';
  }
}

function resolveEditorTheme(storage: PreflightStorageLike): string | null {
  const saved = storage.getItem('lightink.theme');
  if (saved === null || saved === '') return null;
  if (BUILTIN_THEME_IDS.has(saved)) return saved;
  if (saved === 'custom') {
    const css = storage.getItem('lightink.theme.customCss') ?? '';
    const scheme = DARK_PATTERN.exec(css)?.[1]?.trim().split(/\s+/)[0]?.toLowerCase();
    return scheme === 'dark' ? 'dark' : 'warm-light';
  }
  return null;
}

/** Pure resolver for cold-start first-paint theme & background color. */
export function resolveStartupPreflight(
  storage: PreflightStorageLike | null | undefined,
): StartupPreflightResult {
  if (storage == null) {
    return { surface: 'shelf', dataTheme: null, backgroundColor: null, colorScheme: null };
  }
  try {
    const surface = readStartupSurface(storage);
    if (surface === 'editor') {
      const editorTheme = resolveEditorTheme(storage);
      const colors = editorTheme !== null ? EDITOR_PREFLIGHT_BG[editorTheme] : undefined;
      return {
        surface: 'editor',
        dataTheme: editorTheme,
        backgroundColor: colors?.bg ?? null,
        colorScheme: colors?.scheme ?? null,
      };
    }
    const rawShelfTheme = storage.getItem('lightink.library.theme') ?? 'gallery';
    const preset = SHELF_PREFLIGHT_PRESETS[rawShelfTheme] ?? SHELF_PREFLIGHT_PRESETS['gallery']!;
    return {
      surface: 'shelf',
      dataTheme: preset.fallbackDataTheme,
      backgroundColor: preset.bg,
      colorScheme: preset.scheme,
    };
  } catch {
    return { surface: 'shelf', dataTheme: null, backgroundColor: null, colorScheme: null };
  }
}

export function applyStartupPreflight(
  doc: Document | null | undefined = typeof document === 'undefined' ? null : document,
  storage: PreflightStorageLike | null | undefined = typeof window === 'undefined'
    ? null
    : window.localStorage,
): StartupPreflightResult {
  const result = resolveStartupPreflight(storage);
  const root = doc?.documentElement;
  if (root == null) return result;
  if (result.dataTheme !== null) {
    root.setAttribute('data-theme', result.dataTheme);
  }
  if (result.backgroundColor !== null) {
    root.style.backgroundColor = result.backgroundColor;
    root.dataset.preflight = '1';
  }
  if (result.colorScheme !== null) {
    root.style.colorScheme = result.colorScheme;
  }
  return result;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  applyStartupPreflight(document, window.localStorage);
}
