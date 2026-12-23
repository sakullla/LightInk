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
 * 2026-12 Porcelain & Ink / Obsidian Ink 现代出版书房统一设计语言：
 * - gallery 默认浅色：暖瓷白画布 + 暖石侧栏 + 文学墨蓝强调，与编辑器同源；
 * - paper / moss 保留通透暖米纸与植物鼠尾草辨识度；
 * - walnut / ink 采用暖黑曜石与深石板暗色体系，层次柔和克制。
 */
export const LIBRARY_THEMES: readonly LibraryThemeTokens[] = [
  {
    id: 'gallery',
    page: '#f7f6f2',
    elevated: '#ffffff',
    ink: '#1c1a17',
    accentInk: '#1f3e66',
    muted: '#706a60',
    border: '#e6e2da',
    borderStrong: '#cfc9be',
    accent: '#2b4f7e',
    accentSoft: '#ebf0f7',
    overlay: '#14120f48',
    shadow: '0 10px 28px #14120f12',
    shadowStrong: '0 24px 60px rgba(20, 18, 15, 0.16), 0 6px 18px rgba(20, 18, 15, 0.07)',
    danger: '#b83b32',
    colorScheme: 'light',
    sunken: '#f1efea',
    inkStrong: '#11100e',
    accentContrast: '#ffffff',
    shadowPop: '0 8px 24px #14120f18, 0 2px 6px #14120f0d',
    success: '#2d6a4f',
    warning: '#9a6318',
    info: '#2b4f7e',
  },
  {
    id: 'paper',
    page: '#faf7f0',
    elevated: '#fffefb',
    ink: '#24201a',
    accentInk: '#5f371d',
    muted: '#6d6559',
    border: '#e6dfd1',
    borderStrong: '#cfc4b0',
    accent: '#7c4b2b',
    accentSoft: '#f4ebe3',
    overlay: '#16130f48',
    shadow: '0 10px 28px #16130f12',
    shadowStrong: '0 24px 60px rgba(22, 19, 15, 0.16), 0 6px 18px rgba(22, 19, 15, 0.07)',
    danger: '#b83b32',
    colorScheme: 'light',
    sunken: '#f2ede2',
    inkStrong: '#16130f',
    accentContrast: '#ffffff',
    shadowPop: '0 8px 24px #16130f18, 0 2px 6px #16130f0d',
    success: '#2e6b4a',
    warning: '#936016',
    info: '#325a73',
  },
  {
    id: 'moss',
    page: '#f3f6f3',
    elevated: '#fcfdfc',
    ink: '#1c2620',
    accentInk: '#1f4c3b',
    muted: '#55665c',
    border: '#d7e2da',
    borderStrong: '#bacbc0',
    accent: '#2d644f',
    accentSoft: '#e2efe9',
    overlay: '#10191448',
    shadow: '0 10px 28px #10191412',
    shadowStrong: '0 24px 60px rgba(16, 25, 20, 0.16), 0 6px 18px rgba(16, 25, 20, 0.07)',
    danger: '#b83b32',
    colorScheme: 'light',
    sunken: '#e8efe9',
    inkStrong: '#101914',
    accentContrast: '#ffffff',
    shadowPop: '0 8px 24px #10191418, 0 2px 6px #1019140d',
    success: '#246b4b',
    warning: '#936016',
    info: '#2d5e7a',
  },
  {
    id: 'walnut',
    page: '#161619',
    elevated: '#1f1f24',
    ink: '#eae8e3',
    accentInk: '#e5c094',
    muted: '#8e8c88',
    border: '#2a2a30',
    borderStrong: '#3d3d46',
    accent: '#d4a977',
    accentSoft: '#2c251e',
    overlay: '#0a0a0c78',
    shadow: '0 12px 32px #0a0a0c5c',
    shadowStrong: '0 28px 70px rgba(0, 0, 0, 0.56), 0 6px 18px rgba(0, 0, 0, 0.32)',
    danger: '#ef746a',
    colorScheme: 'dark',
    sunken: '#121214',
    inkStrong: '#f7f6f2',
    accentContrast: '#18130e',
    shadowPop: '0 8px 24px #0a0a0c68, 0 2px 6px #0a0a0c44',
    success: '#7eb693',
    warning: '#d5ae64',
    info: '#8eaad0',
  },
  {
    id: 'ink',
    page: '#11141b',
    elevated: '#191e28',
    ink: '#e4e9f2',
    accentInk: '#9ab9fa',
    muted: '#8b95a7',
    border: '#252d3c',
    borderStrong: '#384459',
    accent: '#7aa2f7',
    accentSoft: '#1c263b',
    overlay: '#07090d78',
    shadow: '0 12px 32px #07090d5c',
    shadowStrong: '0 28px 70px rgba(0, 0, 0, 0.58), 0 6px 18px rgba(0, 0, 0, 0.34)',
    danger: '#ef746a',
    colorScheme: 'dark',
    sunken: '#0c0f14',
    inkStrong: '#f5f7fc',
    accentContrast: '#0b1120',
    shadowPop: '0 8px 24px #07090d68, 0 2px 6px #07090d44',
    success: '#6eb89f',
    warning: '#cda960',
    info: '#7aa2f7',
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
