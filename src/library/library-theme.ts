/**
 * Shelf chrome themes (Apple Books / Kindle library, not editor paper).
 *
 * Owns `lightink.library.theme` and never reads or writes the editor key
 * `lightink.theme` or the reader key `lightink.reader.theme`.
 */

export const LIBRARY_THEME_STORAGE_KEY = 'lightink.library.theme';

export const LIBRARY_THEME_IDS = ['gallery', 'paper', 'moss', 'walnut', 'ink'] as const;

export type LibraryThemeId = (typeof LIBRARY_THEME_IDS)[number];

export const DEFAULT_LIBRARY_THEME: LibraryThemeId = 'gallery';

export interface LibraryThemeTokens {
  readonly id: LibraryThemeId;
  readonly page: string;
  readonly elevated: string;
  readonly ink: string;
  /**
   * Text-safe accent. `accent` is a fill/outline hue and can fall below 4.5:1
   * on light pages; home typography and hover text must use this token so the
   * magazine chrome stays readable in every theme.
   */
  readonly accentInk: string;
  readonly muted: string;
  readonly border: string;
  readonly accent: string;
  readonly accentSoft: string;
  readonly overlay: string;
  readonly shadow: string;
  readonly danger: string;
  readonly colorScheme: 'light' | 'dark';
  /**
   * 纸墨工作室扩展层（docs/design/ui-redesign-2026-10.md §3.21）：书架主题
   * 与全局主题同源的令牌。预设必须覆盖它们——书架根不带 data-theme，缺省会
   * 回退到编辑器主题的同名令牌，暗色书架配浅色编辑器时会得到深 fg-strong。
   */
  readonly sunken: string;
  readonly inkStrong: string;
  readonly borderStrong: string;
  readonly accentContrast: string;
  readonly shadowPop: string;
  readonly shadowStrong: string;
  readonly success: string;
  readonly warning: string;
  readonly info: string;
}

/*
 * 色板与 library.css 的 [data-library-theme] 预设块双写（同提交改），由
 * tokens.test.ts 与 library-redesign.test.ts 的「逐一相等」断言锁定。
 * 2026-11 清雅现代书房重构：
 * - gallery 默认浅色回归柔白冷雾灰 + 克制墨蓝，与编辑器浅白同源；
 * - paper / moss 提通透度并拉开气质区分；
 * - walnut / ink 转向层次分明的暖黑曜石 / 石墨炭黑与柔和暖砂 / 星蓝。
 */
export const LIBRARY_THEMES: readonly LibraryThemeTokens[] = [
  {
    id: 'gallery',
    page: '#f6f7f9',
    elevated: '#ffffff',
    ink: '#1c2128',
    accentInk: '#163e6c',
    muted: '#57606a',
    border: '#dfe4ec',
    borderStrong: '#c5cedb',
    accent: '#1d4e89',
    accentSoft: '#e6eff9',
    overlay: '#11151c48',
    shadow: '0 10px 28px #11151c14',
    shadowStrong: '0 24px 60px rgba(17, 21, 28, 0.18), 0 6px 18px rgba(17, 21, 28, 0.08)',
    danger: '#b42318',
    colorScheme: 'light',
    sunken: '#eceff4',
    inkStrong: '#11151c',
    accentContrast: '#ffffff',
    shadowPop: '0 6px 20px #11151c1a, 0 1px 3px #11151c10',
    success: '#236947',
    warning: '#915d16',
    info: '#1d4e89',
  },
  {
    id: 'paper',
    page: '#faf8f4',
    elevated: '#ffffff',
    ink: '#25231f',
    accentInk: '#23455a',
    muted: '#625d54',
    border: '#e5dfd3',
    borderStrong: '#cfc6b6',
    accent: '#325a73',
    accentSoft: '#e7eff4',
    overlay: '#16141148',
    shadow: '0 10px 28px #16141114',
    shadowStrong: '0 24px 60px rgba(22, 20, 17, 0.18), 0 6px 18px rgba(22, 20, 17, 0.08)',
    danger: '#b42318',
    colorScheme: 'light',
    sunken: '#f1ede5',
    inkStrong: '#161411',
    accentContrast: '#ffffff',
    shadowPop: '0 6px 20px #1614111a, 0 1px 3px #16141110',
    success: '#2e6b4a',
    warning: '#8f6218',
    info: '#325a73',
  },
  {
    id: 'moss',
    page: '#f2f6f4',
    elevated: '#fbfdfc',
    ink: '#1c2823',
    accentInk: '#1f4e3e',
    muted: '#506159',
    border: '#d4e0da',
    borderStrong: '#b7c9c0',
    accent: '#2c6652',
    accentSoft: '#e1efe9',
    overlay: '#111b1748',
    shadow: '0 10px 28px #111b1714',
    shadowStrong: '0 24px 60px rgba(17, 27, 23, 0.18), 0 6px 18px rgba(17, 27, 23, 0.08)',
    danger: '#b42318',
    colorScheme: 'light',
    sunken: '#e6eeea',
    inkStrong: '#111b17',
    accentContrast: '#ffffff',
    shadowPop: '0 6px 20px #111b171a, 0 1px 3px #111b1710',
    success: '#1f6b4e',
    warning: '#8f6218',
    info: '#2d5e7a',
  },
  {
    id: 'walnut',
    page: '#1a1715',
    elevated: '#24201d',
    ink: '#ece6de',
    accentInk: '#dfb98f',
    muted: '#a69d92',
    border: '#36302b',
    borderStrong: '#4e463e',
    accent: '#cca276',
    accentSoft: '#2f2720',
    overlay: '#0c0a0978',
    shadow: '0 12px 32px #0c0a095c',
    shadowStrong: '0 28px 70px rgba(0, 0, 0, 0.56), 0 6px 18px rgba(0, 0, 0, 0.32)',
    danger: '#f97066',
    colorScheme: 'dark',
    sunken: '#13110f',
    inkStrong: '#f7f3ed',
    accentContrast: '#1a1510',
    shadowPop: '0 8px 22px #0c0a0968, 0 2px 6px #0c0a0944',
    success: '#7eb693',
    warning: '#d5ae64',
    info: '#8eaad0',
  },
  {
    id: 'ink',
    page: '#12151a',
    elevated: '#1a1f27',
    ink: '#e3e8f0',
    accentInk: '#9bc0ea',
    muted: '#909aa8',
    border: '#28303d',
    borderStrong: '#3d495c',
    accent: '#7aa7db',
    accentSoft: '#1e2a3b',
    overlay: '#080a0e78',
    shadow: '0 12px 32px #080a0e5c',
    shadowStrong: '0 28px 70px rgba(0, 0, 0, 0.58), 0 6px 18px rgba(0, 0, 0, 0.34)',
    danger: '#f97066',
    colorScheme: 'dark',
    sunken: '#0d1014',
    inkStrong: '#f3f6fb',
    accentContrast: '#0d1520',
    shadowPop: '0 8px 22px #080a0e68, 0 2px 6px #080a0e44',
    success: '#6eb89f',
    warning: '#cda960',
    info: '#7aa7db',
  },
];

export interface LibraryThemeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface LibraryThemeRoot {
  dataset: DOMStringMap;
  style: {
    setProperty?(name: string, value: string, priority?: string): void;
    removeProperty?(name: string): string;
    colorScheme?: string;
    color?: string;
    backgroundColor?: string;
  };
}

export function isLibraryThemeId(value: string | null | undefined): value is LibraryThemeId {
  return (
    value === 'gallery' ||
    value === 'paper' ||
    value === 'moss' ||
    value === 'walnut' ||
    value === 'ink'
  );
}

export function parseLibraryTheme(raw: string | null | undefined): LibraryThemeId {
  return isLibraryThemeId(raw) ? raw : DEFAULT_LIBRARY_THEME;
}

export function libraryThemeTokens(id: LibraryThemeId): LibraryThemeTokens {
  return LIBRARY_THEMES.find((theme) => theme.id === id) ?? LIBRARY_THEMES[0]!;
}

export function libraryNativeWindowChrome(theme: LibraryThemeId): {
  readonly dark: boolean;
  readonly caption: string;
  readonly text: string;
} {
  const tokens = libraryThemeTokens(parseLibraryTheme(theme));
  return {
    dark: tokens.colorScheme === 'dark',
    caption: tokens.page,
    text: tokens.ink,
  };
}

export function loadLibraryTheme(storage: LibraryThemeStorage | null | undefined): LibraryThemeId {
  if (storage == null) {
    return DEFAULT_LIBRARY_THEME;
  }
  try {
    return parseLibraryTheme(storage.getItem(LIBRARY_THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_LIBRARY_THEME;
  }
}

export function saveLibraryTheme(
  storage: LibraryThemeStorage | null | undefined,
  theme: LibraryThemeId,
): LibraryThemeId {
  const next = parseLibraryTheme(theme);
  if (storage == null) {
    return next;
  }
  try {
    storage.setItem(LIBRARY_THEME_STORAGE_KEY, next);
  } catch {
    // Privacy mode / quota — keep the session value.
  }
  return next;
}

/**
 * Preset colors live on `[data-library-theme]` in library.css, not inline.
 * Inline variables would beat `#lightink-custom-theme`. Clearing leftovers
 * from older sessions lets that stylesheet (and a later custom sheet) win.
 */
export function applyLibraryTheme(root: LibraryThemeRoot, theme: LibraryThemeId): LibraryThemeId {
  const next = parseLibraryTheme(theme);
  root.dataset.libraryTheme = next;
  const style = root.style;
  if (typeof style.removeProperty === 'function') {
    for (const name of LIBRARY_OVERLAY_THEME_VARS) style.removeProperty(name);
  }
  style.colorScheme = '';
  style.color = '';
  style.backgroundColor = '';
  return next;
}

function libraryThemeVariable(theme: LibraryThemeId, name: string): string {
  const tokens = libraryThemeTokens(theme);
  switch (name) {
    case '--lightink-bg':
    case '--lightink-surface-canvas':
      return tokens.page;
    case '--lightink-bg-elevated':
    case '--lightink-surface-paper':
    case '--lightink-surface-overlay':
      return tokens.elevated;
    case '--lightink-bg-sunken':
    case '--lightink-surface-base':
      return tokens.sunken;
    case '--lightink-fg':
      return tokens.ink;
    case '--lightink-fg-strong':
      return tokens.inkStrong;
    case '--lightink-accent-ink':
      return tokens.accentInk;
    case '--lightink-muted':
      return tokens.muted;
    case '--lightink-border':
      return tokens.border;
    case '--lightink-border-strong':
      return tokens.borderStrong;
    case '--lightink-accent':
      return tokens.accent;
    case '--lightink-accent-soft':
      return tokens.accentSoft;
    case '--lightink-accent-contrast':
      return tokens.accentContrast;
    case '--lightink-overlay':
      return tokens.overlay;
    case '--lightink-shadow':
      return tokens.shadow;
    case '--lightink-shadow-pop':
      return tokens.shadowPop;
    case '--lightink-shadow-strong':
      return tokens.shadowStrong;
    case '--lightink-danger':
      return tokens.danger;
    case '--lightink-success':
      return tokens.success;
    case '--lightink-warning':
      return tokens.warning;
    case '--lightink-info':
      return tokens.info;
    default:
      return '';
  }
}

const LIBRARY_OVERLAY_THEME_VARS = [
  '--lightink-bg',
  '--lightink-bg-elevated',
  '--lightink-bg-sunken',
  '--lightink-surface-base',
  '--lightink-surface-canvas',
  '--lightink-surface-paper',
  '--lightink-surface-overlay',
  '--lightink-fg',
  '--lightink-fg-strong',
  '--lightink-accent-ink',
  '--lightink-muted',
  '--lightink-border',
  '--lightink-border-strong',
  '--lightink-accent',
  '--lightink-accent-soft',
  '--lightink-accent-contrast',
  '--lightink-overlay',
  '--lightink-shadow',
  '--lightink-shadow-pop',
  '--lightink-shadow-strong',
  '--lightink-danger',
  '--lightink-success',
  '--lightink-warning',
  '--lightink-info',
] as const;

/**
 * Copy shelf tokens onto a portaled overlay so it does not inherit editor paper.
 */
export function adoptLibraryOverlayTheme(overlay: HTMLElement, host: HTMLElement): void {
  if (typeof getComputedStyle !== 'function') {
    return;
  }
  const style = getComputedStyle(host);
  const parent = host.parentElement;
  const parentStyle = parent === null ? null : getComputedStyle(parent);
  const theme = host.dataset.libraryTheme;
  for (const name of LIBRARY_OVERLAY_THEME_VARS) {
    const inline = host.style.getPropertyValue(name).trim();
    const computed = style.getPropertyValue(name).trim();
    const inherited = parentStyle?.getPropertyValue(name).trim() ?? '';
    // Inherited values are the editor/page underneath the shelf. A preset or a
    // custom rule that actually targets the host differs from that parent.
    const value =
      inline !== ''
        ? inline
        : computed !== '' && computed !== inherited
          ? computed
          : isLibraryThemeId(theme)
            ? libraryThemeVariable(theme, name)
            : computed;
    if (value !== '') overlay.style.setProperty(name, value);
  }
  if (theme !== undefined && theme !== '') overlay.dataset.libraryTheme = theme;
  if (style.color !== '') overlay.style.color = style.color;
}

/** Escape library overflow clip by mounting on document.body. */
export function mountLibraryOverlay(overlay: HTMLElement, host: HTMLElement): void {
  adoptLibraryOverlayTheme(overlay, host);
  const layer = host.ownerDocument?.body ?? (typeof document !== 'undefined' ? document.body : null);
  if (layer !== null && overlay.parentNode !== layer) {
    layer.appendChild(overlay);
  }
}
