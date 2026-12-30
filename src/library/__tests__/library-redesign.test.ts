import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { LIBRARY_THEMES } from '../library-theme.js';

const css = readFileSync(new URL('../library.css', import.meta.url), 'utf-8');

function ruleBody(source: string, selector: RegExp): string {
  return source.match(new RegExp(`${selector.source}\\s*\\{([^}]*)\\}`, selector.flags))?.[1] ?? '';
}

/*
 * 纸墨工作室书库改造（docs/design/ui-redesign-2026-10.md §3.2–§3.4，B 包）：
 * 把本包的关键视觉决策钉进测试，防止回归。
 */
describe('library shelf ink-studio refresh', () => {
  it('double-writes every preset token between LIBRARY_THEMES and the CSS presets', () => {
    // TS 字段名 → CSS 变量名（同名异写处显式映射）。
    const cssVarName: Record<string, string> = {
      page: 'bg',
      elevated: 'bg-elevated',
      sunken: 'bg-sunken',
      ink: 'fg',
      inkStrong: 'fg-strong',
      accentInk: 'accent-ink',
      accentSoft: 'accent-soft',
      accentContrast: 'accent-contrast',
      shadowPop: 'shadow-pop',
    };
    for (const theme of LIBRARY_THEMES) {
      const block = ruleBody(css, new RegExp(`\\[data-library-theme='${theme.id}'\\]`));
      expect(block, theme.id).not.toBe('');
      const pairs: Array<[string, string]> = [
        ['page', theme.page],
        ['elevated', theme.elevated],
        ['sunken', theme.sunken],
        ['ink', theme.ink],
        ['inkStrong', theme.inkStrong],
        ['accentInk', theme.accentInk],
        ['muted', theme.muted],
        ['border', theme.border],
        ['accent', theme.accent],
        ['accentSoft', theme.accentSoft],
        ['accentContrast', theme.accentContrast],
        ['overlay', theme.overlay],
        ['shadow', theme.shadow],
        ['shadowPop', theme.shadowPop],
        ['danger', theme.danger],
        ['success', theme.success],
        ['warning', theme.warning],
        ['info', theme.info],
      ];
      for (const [token, value] of pairs) {
        const varName = cssVarName[token] ?? token;
        expect(block, `${theme.id} ${token}`).toContain(`--lightink-${varName}: ${value}`);
      }
      expect(block, theme.id).toContain(`color-scheme: ${theme.colorScheme}`);
    }
  });

  it('keeps the sunken nav surface distinct from the page and the 26px nav density', () => {
    const nav = ruleBody(css, /\.lightink-library-nav(?![\w-])/);
    expect(nav).toMatch(/background:\s*var\(--lightink-bg-sunken/);
    // 密度锁（app-shell.test.ts 正/负向断言的镜像）：导航行维持 26px，不挑战。
    const navRows = ruleBody(
      css,
      /\.lightink-library-nav-item,\s*\.lightink-library-source,\s*\.lightink-library-group,\s*\.lightink-library-smart-group/,
    );
    expect(navRows).toMatch(/min-height:\s*26px/);
    expect(ruleBody(css, /\.lightink-library-pane-heading(?![\w-])/)).toMatch(/min-height:\s*26px/);
  });

  it('shows pane actions at rest with 28px targets and keeps the hover path', () => {
    const action = ruleBody(css, /\.lightink-library-pane-action(?![\w-])/);
    expect(action).toMatch(/opacity:\s*0\.65/);
    expect(action).toMatch(/width:\s*28px/);
    expect(action).not.toMatch(/pointer-events:\s*none/);
    const actionButtons = ruleBody(
      css,
      /\.lightink-library-pane-actions \.lightink-library-icon-button/,
    );
    expect(actionButtons).toMatch(/width:\s*28px/);
    expect(actionButtons).toMatch(/min-height:\s*28px/);
    // capture 依赖「悬停标题 → 点击操作」路径：hover/focus-within 仍把透明度提到 1。
    expect(css).toMatch(
      /\.lightink-library-pane-heading:hover \.lightink-library-pane-action,[\s\S]*?\.lightink-library-pane-heading:focus-within \.lightink-library-pane-action,[\s\S]*?opacity:\s*1/,
    );
  });

  it('lets the search field shrink before toolbar and caption controls', () => {
    const desktopMain = ruleBody(css, /\.lightink-library-header-main/);
    expect(desktopMain).toMatch(/display:\s*flex/);
    expect(desktopMain).toMatch(/min-width:\s*0/);
    const desktopSearch = ruleBody(css, /\.lightink-library-header \.lightink-library-search/);
    expect(desktopSearch).toMatch(/flex:\s*1 1/);
    expect(desktopSearch).toMatch(/min-width:\s*0/);
    expect(ruleBody(css, /\.lightink-library-header-actions/)).toMatch(/margin-left:\s*auto/);
    expect(css).toMatch(
      /\.lightink-library-header\s*\{[^}]*padding-right:\s*calc\(var\(--lightink-titlebar-caption, 36px\) \* 3 \+ var\(--lightink-space-5, 24px\)\)/,
    );
  });

  it('sets the continue hero title to text-xl fg-strong 650 with the only accent-solid CTA', () => {
    const heroTitle = ruleBody(
      css,
      /\.lightink-library\[data-library-nav='shelf'\] \.lightink-library-continue \.lightink-library-item-text strong/,
    );
    expect(heroTitle).toMatch(/font-size:\s*var\(--lightink-text-xl, 22px\)/);
    expect(heroTitle).toMatch(/color:\s*var\(--lightink-fg-strong/);
    expect(heroTitle).toMatch(/font-weight:\s*650/);
    const cue = ruleBody(css, /\.lightink-library-continue-cue(?![\w-])/);
    expect(cue).toMatch(/background:\s*var\(--lightink-accent\)/);
    expect(cue).toMatch(/color:\s*var\(--lightink-accent-contrast/);
    expect(cue).toMatch(/min-height:\s*var\(--lightink-control-h/);
  });

  it('keeps book details readable in a reserved column or a bounded foreground drawer', () => {
    const pane = ruleBody(css, /\.lightink-library-detail(?![\w-])/);
    expect(pane).toMatch(/position:\s*static/);
    expect(pane).toMatch(/overflow-y:\s*auto/);
    expect(pane).toMatch(/background:\s*var\(--lightink-bg-elevated\)/);
    const drawer = ruleBody(css, /\.lightink-library-detail\[aria-modal='true'\]/);
    expect(drawer).toMatch(/position:\s*fixed/);
    expect(drawer).toMatch(/width:\s*min\(380px, 100%\)/);
    const backdrop = ruleBody(css, /\.lightink-library-detail-backdrop:not\(\[hidden\]\)/);
    expect(backdrop).toMatch(/background:\s*var\(--lightink-overlay\)/);
    expect(css).toMatch(
      /workarea:has\(\.lightink-library-detail:not\(\[hidden\], \[aria-modal='true'\]\)\)\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) clamp\(320px, 33%, 382px\)/,
    );
    expect(css).toMatch(/\.lightink-library-detail-hero\s*\{[^}]*82px minmax\(0, 1fr\)/);
    expect(css).toMatch(/\.lightink-library-detail-header\s*\{[^}]*position:\s*sticky/);
    expect(css).toMatch(/\.lightink-library-detail-close/);
  });

  it('lifts cover cards on hover with shadow-pop and rings the selection with accent-soft', () => {
    const hover = ruleBody(
      css,
      /\.lightink-library-item:hover \.lightink-library-cover,\s*\.lightink-library-item:focus-visible \.lightink-library-cover/,
    );
    expect(hover).toMatch(/transform:\s*translateY\(-2px\)/);
    expect(hover).toMatch(/var\(--lightink-shadow-pop\)/);
    const selected = ruleBody(css, /\.lightink-library-item\.is-selected \.lightink-library-cover/);
    expect(selected).toMatch(/0 0 0 3px var\(--lightink-accent-soft\)/);
  });

  it('keeps the settings pane independently scrollable with one icon per category and mono cache stats', () => {
    const pane = ruleBody(css, /\.lightink-settings-stage(?![\w-])/);
    expect(pane).toMatch(/min-height:\s*0/);
    expect(pane).toMatch(/overflow:\s*auto/);
    expect(css).toMatch(
      /\.lightink-library-manage-anchor::before\s*\{[^}]*mask:\s*var\(--settings-anchor-icon\)/,
    );
    for (const group of ['general', 'appearance', 'reading', 'editor', 'ai', 'storage', 'sync', 'conceal', 'updates']) {
      expect(css).toContain("[data-manage-anchor='" + group + "']");
    }
    const cacheStats = ruleBody(css, /\.lightink-library-cache-summary > span/);
    expect(cacheStats).toMatch(/font-family:\s*var\(--lightink-font-mono/);
    expect(cacheStats).toMatch(/font-size:\s*var\(--lightink-text-lg/);
  });

  it('keeps download progress on the accent thin track with a danger ghost cancel', () => {
    const track = ruleBody(css, /\.lightink-library-book-source-download-progress(?![\w-])/);
    expect(track).toMatch(/height:\s*4px/);
    const cancel = ruleBody(
      css,
      /\.lightink-library-book-sources\s*button\.lightink-library-book-source-download-cancel/,
    );
    expect(cancel).toMatch(/color:\s*var\(--lightink-danger\)/);
    expect(cancel).toMatch(/background:\s*transparent/);
  });

  it('publishes walnut dark sort arrow, 4-layer surface tokens, settings two-column mode, and 480px safeguards (R2/R3/R11)', () => {
    expect(css).toMatch(
      /\.lightink-library\[data-library-theme='walnut'\]\s+select\.lightink-library-sort-select/,
    );
    expect(css).not.toMatch(
      /\.lightink-library\[data-library-theme='midnight'\]\s+select\.lightink-library-sort-select/,
    );
    for (const theme of LIBRARY_THEMES) {
      const block = ruleBody(css, new RegExp(`\\[data-library-theme='${theme.id}'\\]`));
      expect(block).toContain('--lightink-surface-base:');
      expect(block).toContain('--lightink-surface-canvas:');
      expect(block).toContain('--lightink-surface-paper:');
      expect(block).toContain('--lightink-surface-overlay:');
    }
    expect(css).toMatch(/\.lightink-library\.is-settings-mode\s+\.lightink-library-nav/);
    expect(css).toMatch(/\.lightink-library-manage-home\.lightink-settings-shell\s*\{[^}]*grid-template-columns:\s*var\(--settings-sidebar-width\) minmax\(0, 1fr\)/);
    expect(css).toMatch(
      /\.lightink-settings-sidebar\.lightink-library-manage-nav-bar\s*\{[^}]*grid-column:\s*1\b/,
    );
    expect(css).toMatch(/\.lightink-settings-stage\s*\{[^}]*grid-column:\s*2\b/);
    const narrowSettings = css.slice(css.indexOf('@media (max-width: 760px) {', css.indexOf('--settings-sidebar-width:')));
    expect(narrowSettings).toMatch(/\.lightink-settings-sidebar\.lightink-library-manage-nav-bar\s*\{[^}]*grid-column:\s*auto/);
    expect(narrowSettings).toMatch(/\.lightink-settings-stage\s*\{[^}]*grid-column:\s*auto/);
    expect(narrowSettings).toMatch(/\.lightink-settings-sidebar \.lightink-library-manage-anchors\s*\{[^}]*display:\s*none/);
    expect(narrowSettings).toMatch(/\.is-choosing-section \.lightink-library-manage-anchors\s*\{[^}]*display:\s*flex/);
    expect(css).toMatch(/:is\(html\[data-android\], html\[data-touch-primary\]\)\s+\.lightink-library\.is-settings-mode\s*\{[^}]*--settings-control-height:\s*44px/);
    // P1 回归锁：禁用不存在的 .is-nav-collapsed / .lightink-library-nav-resizer，改用真实属性与类名；
    // 常规态 .lightink-library-nav 保持 position: relative，≤720px 展开态脱离网格流为 position: absolute 抽屉
    expect(ruleBody(css, /\.lightink-library-nav(?![\w-])/)).toMatch(/position:\s*relative/);
    expect(css).not.toMatch(/\.is-nav-collapsed\b/);
    expect(css).not.toMatch(/\.lightink-library-nav-resizer\b/);
    expect(css).toMatch(
      /@media \(max-width:\s*720px\)[\s\S]*?\[data-library-nav-collapsed='true'\]\s+\.lightink-library-nav/,
    );
    expect(css).toMatch(
      /@media \(max-width:\s*720px\)[\s\S]*?:not\(\[data-library-nav-collapsed='true'\]\):not\(\.is-settings-mode\)\s+\.lightink-library-nav\s*\{[^}]*position:\s*absolute/,
    );
    expect(css).toMatch(
      /@media \(max-width:\s*720px\)[\s\S]*?\.lightink-library-header\s*\{[^}]*display:\s*flex/,
    );
    expect(css).toMatch(
      /@media \(max-width:\s*720px\)[\s\S]*?\.lightink-library-brand-label,[^{}]*\{[^}]*display:\s*none/,
    );
    expect(css).toMatch(/@media \(max-width:\s*860px\)[\s\S]*?\.lightink-library-header-action-label\s*\{[^}]*display:\s*none/);
    // Section names are plain headings. Only the corresponding navigation row carries an icon.
    expect(css).toMatch(
      /\.lightink-settings-stage\s*>\s*\.lightink-library-manage-group\s*>\s*h2\s*\{[^}]*font-size:\s*25px/,
    );
    expect(css).toMatch(
      /\.lightink-settings-sidebar button\.lightink-library-manage-anchor[^{]*\{[^}]*box-shadow:\s*none/,
    );
  });

  it('uses eight jackets, full-width progress, paired statistics and organized actions', () => {
    for (let i = 0; i < 8; i += 1) {
      expect(css).toMatch(new RegExp(`\\.lightink-library-cover--jacket\\[data-jacket-palette='${i}'\\]`));
    }
    expect(css).toMatch(
      /\.lightink-library-detail-stats\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/,
    );
    expect(css).toMatch(
      /\.lightink-library-detail-stat\[data-detail-stat='progress'\]\s*\{[^}]*grid-column:\s*1 \/ -1/,
    );
    expect(css).toMatch(
      /\.lightink-library-detail-actions-organize\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/,
    );
    expect(css).toMatch(
      /\.lightink-library\.is-settings-mode \.lightink-library-header-main > h1[\s\S]*?display:\s*none/,
    );
    expect(css).toMatch(
      /\.lightink-library-manage-panel input\[type='checkbox'\]\s*\{[^}]*width:\s*38px[^}]*height:\s*22px[^}]*border-radius:\s*999px/,
    );
    expect(css).toMatch(
      /\.lightink-library-manage-panel select\s*\{[^}]*appearance:\s*none[^}]*height:\s*var\(--settings-control-height\)/,
    );
  });
});
