/**
 * tokens.css 结构性测试（node 环境，经 fs 读取文件文本断言）：
 *   - warm-light / dark 两个内置主题块均存在；
 *   - warm-light（Markdown 默认）桌面为浅白、版心为纯白，不是暖纸；
 *   - 四个主题都定义了主要语法令牌（keyword/comment/string/number/
 *     function/title/variable/attr/builtin/literal/punctuation）；
 *   - function 与 title、number 与 literal 在每套主题里必须是不同 hex；
 *   - comment/keyword/string/function/variable/number 两两 hex 不同；
 *   - attr ≠ string、attr ≠ punctuation、number ≠ punctuation；
 *   - keyword/comment/string/number/attr/punctuation/code-fg 相对该主题
 *     --lightink-code-bg 的 WCAG 对比度 ≥ 4.5:1；
 *   - :root / warm-light 定义嵌套 chrome 半径令牌，且 control < panel < dialog
 *     （纸墨工作室 §1.4：8/12/16）；
 *   - 纸墨工作室加法层（§2.1）：:root 字号阶梯/间距网格/控件高度/动效补充；
 *     四主题三层表面（bg-sunken 更沉）与 success/warning/info/highlight 等
 *     新语义令牌；focus-ring 四主题同式；accent-contrast 在 accent 上 ≥4.5:1；
 *     不新增衬线阅读栈；
 *   - hljs-* 类选择器已映射到主题令牌（T5 高亮输出的类有颜色来源），
 *     含 .hljs-punctuation、.hljs-meta、.hljs-variable、
 *     .hljs-addition → string、.hljs-deletion → danger；
 *     .hljs-attr / .hljs-attribute 留在 attr，不与 variable 共用。
 *
 * 说明：不锁死具体艺术 hex，只锁不变量。视觉气质无法 headless 验证。
 * 注：项目未装 @types/node 且 vitest 会把 CSS 的 `?raw` 导入存根为空，
 * 故用最小 ambient 声明 + fs 读取原始文件文本。
 */

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { LIBRARY_THEMES } from '../../library/library-theme.js';

const css = readFileSync(new URL('../tokens.css', import.meta.url), 'utf-8');

const BUILTIN_THEMES = ['warm-light', 'cool-light', 'dark', 'midnight'] as const;

const SYNTAX_ROLES = [
  'comment',
  'keyword',
  'string',
  'function',
  'variable',
  'number',
] as const;

/** R3 要求相对 code-bg ≥4.5:1 的语法角色（不含已由 code-fg 覆盖的默认字色）。 */
const CONTRAST_ROLES = [
  'keyword',
  'comment',
  'string',
  'number',
  'attr',
  'punctuation',
] as const;

/** 提取 `[data-theme="<id>"] { ... }` 块的内容（允许组合选择器如 `:root,`）。 */
function themeBlock(id: string): string {
  const re = new RegExp(`\\[data-theme="${id}"\\][^{]*\\{([\\s\\S]*?)\\}`);
  const match = re.exec(css);
  if (match === null) {
    throw new Error(`tokens.css 缺少 [data-theme="${id}"] 主题块`);
  }
  return match[1];
}

/** 从块文本中取某个 CSS 自定义属性的值。 */
function tokenValue(block: string, name: string): string {
  const re = new RegExp(`${name}\\s*:\\s*([^;]+);`);
  const match = re.exec(block);
  if (match === null) {
    throw new Error(`主题块缺少令牌 ${name}`);
  }
  return match[1].trim();
}

function parseHex(value: string): [number, number, number] {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex === null) {
    throw new Error(`期望 #rrggbb，实际 ${value}`);
  }
  const n = hex[1];
  return [1, 3, 5].map((i) => parseInt(n.slice(i - 1, i + 1), 16)) as [number, number, number];
}

function channelLuminance(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(value: string): number {
  const [r, g, b] = parseHex(value);
  return 0.2126 * channelLuminance(r) + 0.7152 * channelLuminance(g) + 0.0722 * channelLuminance(b);
}

/** WCAG 2 相对亮度对比度；(L1 + 0.05) / (L2 + 0.05)。 */
function contrastRatio(foreground: string, background: string): number {
  const l1 = relativeLuminance(foreground);
  const l2 = relativeLuminance(background);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

describe('tokens.css 内置主题', () => {
  it('包含 warm-light 与 dark 两个主题块', () => {
    expect(css).toContain('[data-theme="warm-light"]');
    expect(css).toContain('[data-theme="dark"]');
  });

  it('warm-light 是浅白：桌面近白，Markdown 版心纯白', () => {
    const block = themeBlock('warm-light');
    const bg = tokenValue(block, '--lightink-bg').toLowerCase();
    const sheet = tokenValue(block, '--lightink-bg-elevated').toLowerCase();
    expect(sheet).toBe('#ffffff');
    expect(bg).not.toBe('#ffffff');
    expect(bg).not.toBe('#fff');
    expect(bg).not.toBe('white');
    const hex = /^#([0-9a-f]{6})$/.exec(bg);
    expect(hex, `warm-light 背景应为 #rrggbb，实际 ${bg}`).not.toBeNull();
    const [r, g, b] = [1, 3, 5].map((i) => parseInt((hex as RegExpExecArray)[1].slice(i - 1, i + 1), 16));
    expect(r).toBeGreaterThan(0xe8);
    expect(g).toBeGreaterThan(0xe8);
    expect(b).toBeGreaterThan(0xe8);
    // 中性浅白，不带暖纸的红偏。
    expect(Math.abs(r - b)).toBeLessThan(12);
  });

  it('dark 背景为深色', () => {
    const bg = tokenValue(themeBlock('dark'), '--lightink-bg').toLowerCase();
    const hex = /^#([0-9a-f]{6})$/.exec(bg);
    expect(hex, `dark 背景应为 #rrggbb，实际 ${bg}`).not.toBeNull();
    const [r, g, b] = [1, 3, 5].map((i) => parseInt((hex as RegExpExecArray)[1].slice(i - 1, i + 1), 16));
    expect((r + g + b) / 3).toBeLessThan(0x60);
  });

  it.each(['warm-light', 'dark'])('%s 定义 chrome/overlay elevation 令牌 (R5)', (id) => {
    const block = themeBlock(id);
    for (const token of ['--lightink-overlay', '--lightink-shadow', '--lightink-shadow-strong']) {
      expect(tokenValue(block, token).length).toBeGreaterThan(0);
    }
  });

  it.each(['warm-light', 'dark'])('%s 定义可读性字体/排版令牌', (id) => {
    const block = themeBlock(id);
    for (const token of [
      '--lightink-font-ui',
      '--lightink-font-body',
      '--lightink-font-mono',
      '--lightink-font-size',
      '--lightink-font-size-code',
      '--lightink-line-height-body',
      '--lightink-line-height-code',
      '--lightink-measure',
      '--lightink-page-pad-x',
      '--lightink-page-pad-y',
      '--lightink-outline-width',
    ]) {
      expect(tokenValue(block, token).length).toBeGreaterThan(0);
    }
  });

  it.each(BUILTIN_THEMES)('%s --lightink-measure 默认为 min(56rem, 94%)', (id) => {
    expect(tokenValue(themeBlock(id), '--lightink-measure')).toBe('min(56rem, 94%)');
  });

  it.each(BUILTIN_THEMES)('%s 正文行高仍 ≥1.75', (id) => {
    expect(Number(tokenValue(themeBlock(id), '--lightink-line-height-body'))).toBeGreaterThanOrEqual(
      1.75,
    );
  });

  it('warm-light 注释色比旧版更易读（非过浅灰）', () => {
    const comment = tokenValue(themeBlock('warm-light'), '--lightink-syntax-comment').toLowerCase();
    const hex = /^#([0-9a-f]{6})$/.exec(comment);
    expect(hex).not.toBeNull();
    const [r, g, b] = [1, 3, 5].map((i) =>
      parseInt((hex as RegExpExecArray)[1].slice(i - 1, i + 1), 16),
    );
    // Readable muted text on cream: average channel should sit mid-dark, not washed out.
    expect((r + g + b) / 3).toBeLessThan(0xb0);
    expect((r + g + b) / 3).toBeGreaterThan(0x50);
  });

  it.each(BUILTIN_THEMES)('%s 定义全部主要语法令牌', (id) => {
    const block = themeBlock(id);
    for (const token of [
      '--lightink-syntax-keyword',
      '--lightink-syntax-comment',
      '--lightink-syntax-string',
      '--lightink-syntax-number',
      '--lightink-syntax-function',
      '--lightink-syntax-title',
      '--lightink-syntax-variable',
      '--lightink-syntax-attr',
      '--lightink-syntax-builtin',
      '--lightink-syntax-literal',
      '--lightink-syntax-punctuation',
    ]) {
      const value = tokenValue(block, token);
      expect(value, `${id} 的 ${token} 应有颜色值`).toMatch(/^#[0-9a-f]{3,8}$/i);
    }
    // 基础界面令牌
    for (const token of [
      '--lightink-bg',
      '--lightink-fg',
      '--lightink-muted',
      '--lightink-accent',
      '--lightink-border',
      '--lightink-code-bg',
      '--lightink-code-fg',
    ]) {
      tokenValue(block, token);
    }
  });

  it.each(BUILTIN_THEMES)('%s number 与 literal 令牌颜色不同', (id) => {
    const block = themeBlock(id);
    const number = tokenValue(block, '--lightink-syntax-number').toLowerCase();
    const literal = tokenValue(block, '--lightink-syntax-literal').toLowerCase();
    expect(number, `${id} number 与 literal 不得同色`).not.toBe(literal);
    expect(number).toMatch(/^#[0-9a-f]{3,8}$/i);
    expect(literal).toMatch(/^#[0-9a-f]{3,8}$/i);
  });

  it.each(BUILTIN_THEMES)('%s function 与 title 令牌颜色不同', (id) => {
    const block = themeBlock(id);
    const fn = tokenValue(block, '--lightink-syntax-function').toLowerCase();
    const title = tokenValue(block, '--lightink-syntax-title').toLowerCase();
    expect(fn, `${id} function 与 title 不得同色`).not.toBe(title);
    expect(fn).toMatch(/^#[0-9a-f]{6}$/i);
    expect(title).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it.each(BUILTIN_THEMES)('%s 六类语法角色两两 hex 不同', (id) => {
    const block = themeBlock(id);
    const roles = SYNTAX_ROLES.map((role) => ({
      role,
      value: tokenValue(block, `--lightink-syntax-${role}`).toLowerCase(),
    }));
    for (const { role, value } of roles) {
      expect(value, `${id} ${role} 应为 #rrggbb`).toMatch(/^#[0-9a-f]{6}$/i);
    }
    for (let i = 0; i < roles.length; i++) {
      for (let j = i + 1; j < roles.length; j++) {
        expect(
          roles[i].value,
          `${id} ${roles[i].role} 与 ${roles[j].role} 不得同色`,
        ).not.toBe(roles[j].value);
      }
    }
  });

  it.each(BUILTIN_THEMES)('%s attr 与 string、punctuation 不同色，number 与 punctuation 不同色', (id) => {
    const block = themeBlock(id);
    const attr = tokenValue(block, '--lightink-syntax-attr').toLowerCase();
    const string = tokenValue(block, '--lightink-syntax-string').toLowerCase();
    const punctuation = tokenValue(block, '--lightink-syntax-punctuation').toLowerCase();
    const number = tokenValue(block, '--lightink-syntax-number').toLowerCase();
    expect(attr).toMatch(/^#[0-9a-f]{6}$/i);
    expect(string).toMatch(/^#[0-9a-f]{6}$/i);
    expect(punctuation).toMatch(/^#[0-9a-f]{6}$/i);
    expect(number).toMatch(/^#[0-9a-f]{6}$/i);
    expect(attr, `${id} attr 与 string 不得同色`).not.toBe(string);
    expect(attr, `${id} attr 与 punctuation 不得同色`).not.toBe(punctuation);
    expect(number, `${id} number 与 punctuation 不得同色`).not.toBe(punctuation);
  });

  it.each(BUILTIN_THEMES)('%s R3 角色与 code-fg 相对 code-bg 对比度 ≥ 4.5:1', (id) => {
    const block = themeBlock(id);
    const codeBg = tokenValue(block, '--lightink-code-bg');
    expect(codeBg).toMatch(/^#[0-9a-f]{6}$/i);
    const roles: Array<readonly [string, string]> = [
      ...CONTRAST_ROLES.map((role) => [`--lightink-syntax-${role}`, tokenValue(block, `--lightink-syntax-${role}`)] as const),
      ['--lightink-code-fg', tokenValue(block, '--lightink-code-fg')] as const,
    ];
    for (const [name, value] of roles) {
      expect(value, `${id} ${name}`).toMatch(/^#[0-9a-f]{6}$/i);
      expect(
        contrastRatio(value, codeBg),
        `${id} ${name} ${value} vs code-bg ${codeBg}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('定义嵌套 chrome 半径令牌且 control < panel < dialog', () => {
    const block = themeBlock('warm-light');
    const control = tokenValue(block, '--lightink-radius-control');
    const panel = tokenValue(block, '--lightink-radius-panel');
    const dialog = tokenValue(block, '--lightink-radius-dialog');
    // 纸墨工作室 §1.4：整体上调一档（6/10/12 → 8/12/16）。
    expect(control).toBe('8px');
    expect(panel).toBe('12px');
    expect(dialog).toBe('16px');
    expect(parseFloat(control)).toBeLessThan(parseFloat(panel));
    expect(parseFloat(panel)).toBeLessThan(parseFloat(dialog));
  });
});

describe('tokens.css 主题无关共享令牌（T1: motion/z）', () => {
  /** 提取文件级 `:root { ... }` 共享块（仅匹配行首 :root，避开 `:root,\n[data-theme=...]` 组合）。 */
  function sharedRootBlock(): string {
    // 只取单行 `:root {` 开头的块，排除 `:root,` 组合选择器。
    const single = /(^|\n)\s*:root\s*\{([\s\S]*?)\}/.exec(css);
    if (single === null) {
      throw new Error('tokens.css 缺少独立 :root 共享块');
    }
    return single[2];
  }

  it('在主题块外的共享 :root 定义 motion 令牌', () => {
    const block = sharedRootBlock();
    expect(tokenValue(block, '--lightink-duration-fast')).toBe('100ms');
    expect(tokenValue(block, '--lightink-duration-base')).toBe('180ms');
    // 缓动必须是克制 ease-out 族（终点导数为 0）。
    expect(tokenValue(block, '--lightink-easing-standard')).toBe('cubic-bezier(0.2, 0, 0, 1)');
  });

  it('在主题块外的共享 :root 定义三层 z-index 且 dialog < menu < progress', () => {
    const block = sharedRootBlock();
    const dialog = tokenValue(block, '--lightink-z-dialog');
    const menu = tokenValue(block, '--lightink-z-menu');
    const progress = tokenValue(block, '--lightink-z-progress');
    expect(dialog).toBe('100'); // 对齐现有 .lightink-modal-overlay（theme.css z-index:100）
    expect(menu).toBe('10050'); // 对齐现有 .lightink-context-menu（theme.css z-index:10050）
    expect(progress).toBe('10100'); // 取高于菜单的 10100，不可打断进度须压过弹窗与菜单
    expect(Number(dialog)).toBeLessThan(Number(menu));
    expect(Number(menu)).toBeLessThan(Number(progress));
  });

  it.each(BUILTIN_THEMES)('%s 主题块不重复定义 motion/z 令牌', (id) => {
    const block = themeBlock(id);
    for (const token of [
      '--lightink-duration-fast',
      '--lightink-duration-base',
      '--lightink-easing-standard',
      '--lightink-z-menu',
      '--lightink-z-dialog',
      '--lightink-z-progress',
    ]) {
      expect(new RegExp(`${token}\\s*:`).test(block), `${id} 不应在主题块内定义 ${token}`).toBe(
        false,
      );
    }
  });
});

describe('tokens.css 纸墨工作室加法层（2026-10 改版 §2.1）', () => {
  /** 与 T1 describe 同法：提取文件级独立 :root 共享块。 */
  function sharedRoot(): string {
    const single = /(^|\n)\s*:root\s*\{([\s\S]*?)\}/.exec(css);
    if (single === null) {
      throw new Error('tokens.css 缺少独立 :root 共享块');
    }
    return single[2];
  }

  it('共享 :root 定义字号阶梯（xs 11px … 2xl 28px）', () => {
    const block = sharedRoot();
    for (const [name, value] of [
      ['--lightink-text-xs', '11px'],
      ['--lightink-text-sm', '12px'],
      ['--lightink-text-md', '14px'],
      ['--lightink-text-lg', '18px'],
      ['--lightink-text-xl', '22px'],
      ['--lightink-text-2xl', '28px'],
    ] as const) {
      expect(tokenValue(block, name)).toBe(value);
    }
  });

  it('共享 :root 定义 4px 基网格间距 space-1…7', () => {
    const block = sharedRoot();
    for (const [name, value] of [
      ['--lightink-space-1', '4px'],
      ['--lightink-space-2', '8px'],
      ['--lightink-space-3', '12px'],
      ['--lightink-space-4', '16px'],
      ['--lightink-space-5', '24px'],
      ['--lightink-space-6', '32px'],
      ['--lightink-space-7', '48px'],
    ] as const) {
      expect(tokenValue(block, name)).toBe(value);
    }
  });

  it('共享 :root 定义控件高度/触达与动效补充令牌', () => {
    const block = sharedRoot();
    for (const [name, value] of [
      ['--lightink-control-h-sm', '28px'],
      ['--lightink-control-h', '32px'],
      ['--lightink-control-h-lg', '40px'],
      ['--lightink-touch-h', '48px'],
      ['--lightink-density-nav', '26px'],
      ['--lightink-duration-slow', '280ms'],
      ['--lightink-easing-leave', 'cubic-bezier(0.4, 0, 1, 1)'],
    ] as const) {
      expect(tokenValue(block, name)).toBe(value);
    }
  });

  it('不新增衬线阅读栈（§1.2 v3：衬线唯一来源是 READER_FONT_FAMILY_PRESETS.serif）', () => {
    expect(css).not.toMatch(/--lightink-font-reading/);
  });

  it.each(BUILTIN_THEMES)('%s 定义现代纸墨四层表面令牌 (R3)', (id) => {
    const block = themeBlock(id);
    for (const token of [
      '--lightink-surface-base',
      '--lightink-surface-canvas',
      '--lightink-surface-paper',
      '--lightink-surface-overlay',
    ]) {
      expect(tokenValue(block, token), `${id} 缺少 ${token}`).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(tokenValue(block, '--lightink-surface-base')).toBe(
      tokenValue(block, '--lightink-bg-sunken'),
    );
    expect(tokenValue(block, '--lightink-surface-canvas')).toBe(
      tokenValue(block, '--lightink-bg'),
    );
    expect(tokenValue(block, '--lightink-surface-paper')).toBe(
      tokenValue(block, '--lightink-bg-elevated'),
    );
  });

  it.each(BUILTIN_THEMES)('%s 定义三层表面与语义色新令牌', (id) => {
    const block = themeBlock(id);
    for (const token of [
      '--lightink-bg-sunken',
      '--lightink-fg-strong',
      '--lightink-accent-contrast',
      '--lightink-border-strong',
      '--lightink-success',
      '--lightink-warning',
      '--lightink-info',
      '--lightink-highlight',
      '--lightink-highlight-ink',
      '--lightink-focus-ring',
      '--lightink-shadow-pop',
    ]) {
      expect(tokenValue(block, token).length, `${id} 缺少 ${token}`).toBeGreaterThan(0);
    }
  });

  it.each(BUILTIN_THEMES)('%s focus-ring 为 accent 60% 洗色（四主题同式）', (id) => {
    expect(tokenValue(themeBlock(id), '--lightink-focus-ring')).toBe(
      'color-mix(in srgb, var(--lightink-accent) 60%, transparent)',
    );
  });

  it.each(BUILTIN_THEMES)('%s 三层表面：sunken 比 bg 更沉', (id) => {
    const block = themeBlock(id);
    const sunken = relativeLuminance(tokenValue(block, '--lightink-bg-sunken'));
    const bg = relativeLuminance(tokenValue(block, '--lightink-bg'));
    expect(sunken, `${id} bg-sunken 应比 bg 更暗`).toBeLessThan(bg);
  });

  it.each(BUILTIN_THEMES)('%s accent-contrast 在 accent 实底上 ≥ 4.5:1', (id) => {
    const block = themeBlock(id);
    expect(
      contrastRatio(
        tokenValue(block, '--lightink-accent-contrast'),
        tokenValue(block, '--lightink-accent'),
      ),
      `${id} accent-contrast vs accent`,
    ).toBeGreaterThanOrEqual(4.5);
  });

  it.each(BUILTIN_THEMES)('%s 语义色 success/warning/info 互不相同且异于 danger', (id) => {
    const block = themeBlock(id);
    const values = [
      tokenValue(block, '--lightink-success'),
      tokenValue(block, '--lightink-warning'),
      tokenValue(block, '--lightink-info'),
      tokenValue(block, '--lightink-danger'),
    ];
    for (const value of values) {
      expect(value).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(new Set(values).size).toBe(values.length);
  });
});

describe('tokens.css hljs 类映射', () => {
  it('主要 hljs 类选择器均映射到语法令牌', () => {
    for (const cls of [
      '.hljs-keyword',
      '.hljs-comment',
      '.hljs-string',
      '.hljs-number',
      '.hljs-function',
      '.hljs-title',
      '.hljs-attr',
      '.hljs-attribute',
      '.hljs-variable',
      '.hljs-template-variable',
      '.hljs-built_in',
      '.hljs-literal',
      '.hljs-punctuation',
      '.hljs-meta',
      '.hljs-addition',
      '.hljs-deletion',
    ]) {
      expect(css).toContain(cls);
    }
    // 映射必须落到 var(--lightink-syntax-*)，保证随主题/自定义主题切换。
    expect(css).toMatch(/\.hljs-keyword[^{]*\{[^}]*var\(--lightink-syntax-keyword\)/);
    expect(css).toMatch(/\.hljs-comment[^{]*\{[^}]*var\(--lightink-syntax-comment\)/);
    expect(css).toMatch(/\.hljs-string[^{]*\{[^}]*var\(--lightink-syntax-string\)/);
    expect(css).toMatch(/\.hljs-number[^{]*\{[^}]*var\(--lightink-syntax-number\)/);
    expect(css).toMatch(/\.hljs-title\.function_[^{]*\{[^}]*var\(--lightink-syntax-function\)/);
    expect(css).toMatch(/\.hljs-title\.class_[^{]*\{[^}]*var\(--lightink-syntax-title\)/);
    expect(css).toMatch(/\.hljs-attr[^{]*\{[^}]*var\(--lightink-syntax-attr\)/);
    expect(css).toMatch(/\.hljs-attribute[^{]*\{[^}]*var\(--lightink-syntax-attr\)/);
    expect(css).toMatch(/\.hljs-variable[^{]*\{[^}]*var\(--lightink-syntax-variable\)/);
    expect(css).toMatch(/\.hljs-template-variable[^{]*\{[^}]*var\(--lightink-syntax-variable\)/);
    expect(css).toMatch(/\.hljs-built_in[^{]*\{[^}]*var\(--lightink-syntax-builtin\)/);
    expect(css).toMatch(/\.hljs-punctuation[^{]*\{[^}]*var\(--lightink-syntax-punctuation\)/);
    expect(css).toMatch(/\.hljs-meta\s*\{[^}]*var\(--lightink-syntax-comment\)/);
    expect(css).toMatch(/\.hljs-addition[^{]*\{[^}]*var\(--lightink-syntax-string\)/);
    expect(css).toMatch(/\.hljs-deletion[^{]*\{[^}]*var\(--lightink-danger\)/);
  });
});

describe('library shelf preset tokens', () => {
  const libraryCss = readFileSync(new URL('../../library/library.css', import.meta.url), 'utf-8');

  it('publishes each preset on [data-library-theme] so a later sheet can override it', () => {
    for (const theme of LIBRARY_THEMES) {
      const match = new RegExp(
        `\\[data-library-theme=['"]${theme.id}['"]\\]\\s*\\{([^}]*)\\}`,
      ).exec(libraryCss);
      expect(match, theme.id).not.toBeNull();
      const block = match?.[1] ?? '';
      expect(block).toContain(`--lightink-bg: ${theme.page}`);
      expect(block).toContain(`--lightink-bg-elevated: ${theme.elevated}`);
      expect(block).toContain(`--lightink-fg: ${theme.ink}`);
      expect(block).toContain(`--lightink-accent-ink: ${theme.accentInk}`);
      expect(block).toContain(`--lightink-muted: ${theme.muted}`);
      expect(block).toContain(`--lightink-border: ${theme.border}`);
      expect(block).toContain(`--lightink-border-strong: ${theme.borderStrong}`);
      expect(block).toContain(`--lightink-accent: ${theme.accent}`);
      expect(block).toContain(`--lightink-accent-soft: ${theme.accentSoft}`);
      expect(block).toContain(`--lightink-shadow-strong: ${theme.shadowStrong}`);
      expect(block).toContain(`--lightink-danger: ${theme.danger}`);
      expect(block).toContain(`color-scheme: ${theme.colorScheme}`);
      expect(block).not.toMatch(/--lightink-[\w-]+\s*:[^;]*!important/);
    }
  });
});

describe('chrome-shell radius token consumers', () => {
  const libraryCss = readFileSync(new URL('../../library/library.css', import.meta.url), 'utf-8');
  const assistantCss = readFileSync(
    new URL('../../assistant/assistant-panel.css', import.meta.url),
    'utf-8',
  );
  const annotationCss = readFileSync(
    new URL('../../reader/annotation-panel.css', import.meta.url),
    'utf-8',
  );
  const lookupCss = readFileSync(new URL('../../reader/lookup-panel.css', import.meta.url), 'utf-8');
  const chromePanelsCss = readFileSync(
    new URL('../../reader/reader-chrome-panels.css', import.meta.url),
    'utf-8',
  );
  const readerCss = readFileSync(new URL('../../reader/reader.css', import.meta.url), 'utf-8');
  const themeCss = readFileSync(new URL('../../ui/theme.css', import.meta.url), 'utf-8');

  it('consumes control/panel/dialog tokens on shelf chrome and reader overlays', () => {
    expect(libraryCss).toMatch(
      /\.lightink-library button,\s*\.lightink-library input,\s*\.lightink-library select\s*\{[^}]*border-radius:\s*var\(--lightink-radius-control\)/,
    );
    expect(libraryCss).toMatch(
      /\.lightink-library-group-modal \.lightink-modal-dialog\s*\{[^}]*border-radius:\s*var\(--lightink-radius-dialog\)/,
    );
    expect(libraryCss).toMatch(
      /\.lightink-library-source-modal \.lightink-modal-dialog\s*\{[^}]*border-radius:\s*var\(--lightink-radius-dialog\)/,
    );
    expect(libraryCss).toMatch(
      /\.lightink-library-cache-limit-modal \.lightink-modal-dialog\s*\{[^}]*border-radius:\s*var\(--lightink-radius-dialog\)/,
    );
    expect(libraryCss).toMatch(
      /\.lightink-library-membership-dialog\s*\{[^}]*border-radius:\s*var\(--lightink-radius-dialog\)/,
    );
    expect(assistantCss).toMatch(
      /\.lightink-reader-assistant-panel\s*\{[^}]*border-radius:\s*var\(--lightink-radius-dialog\)/,
    );
    expect(annotationCss).toMatch(
      /\.lightink-reader-sidebar\s*\{[^}]*border-radius:\s*var\(--lightink-radius-panel\)/,
    );
    expect(lookupCss).toMatch(
      /\.lightink-reader-lookup-panel\s*\{[^}]*border-radius:\s*var\(--lightink-radius-panel\)/,
    );
    expect(chromePanelsCss).toMatch(
      /\.lightink-reader-chrome-panel\s*\{[^}]*border-radius:\s*var\(--lightink-radius-panel\)/,
    );
    expect(readerCss).toMatch(
      /\.lightink-reader-comic-jump-panel\s*\{[^}]*border-radius:\s*var\(--lightink-radius-panel\)/,
    );
  });

  it('keeps desktop cover book-shape and touch 16px overlay language', () => {
    expect(libraryCss).toMatch(
      /\.lightink-library-cover\s*\{[^}]*border-radius:\s*3px 6px 6px 3px/,
    );
    expect(themeCss).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-confirm-dialog\s*\{[^}]*border-radius:\s*16px/,
    );
    expect(themeCss).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-context-menu\s*\{[^}]*border-radius:\s*16px/,
    );
    expect(libraryCss).toMatch(/border-radius:\s*16px 16px 0 0/);
    expect(assistantCss).toMatch(
      /\.lightink-reader-assistant-panel\.is-touch-sheet\s*\{[^}]*border-radius:\s*16px 16px 0 0/,
    );
    expect(lookupCss).toMatch(
      /\.lightink-reader-lookup-panel\.is-touch-sheet\s*\{[^}]*border-radius:\s*16px 16px 0 0/,
    );
    expect(annotationCss).toMatch(
      /\.lightink-reader-sidebar\.is-touch-sheet\s*\{[^}]*border-radius:\s*0/,
    );
    expect(chromePanelsCss).toMatch(
      /\.lightink-reader-chrome-panel\.is-touch-sheet\s*\{[^}]*border-radius:\s*16px 16px 0 0/,
    );
  });
});
