/**
 * 漫画 chrome：DOM 构建、顶栏/底栏状态同步（updateToolbar）、显隐状态机
 * 与 Android 系统栏桥。行为逐字保留自拆分前 cbz.ts 的对应闭包。
 */

import type { ComicMetadata } from '../comic-model.js';
import {
  advanceComicPage,
  comicSpreadIndex,
  comicSpreadList,
  type ComicFit,
} from '../comic-preferences.js';
import type { CbzRenderOptions, ComicToolbarLabels } from '../formats/cbz.js';
import { syncSystemBarsVisible } from '../system-bars.js';
import { createIcon } from '../../ui/icons.js';
import { bindToolbarNavigation } from '../../ui/toolbar-navigation.js';
import { comicLayoutSpreadPrefs, type ComicSession } from './comic-session.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const COMIC_CHIP_ICONS: Readonly<Record<string, string>> = {
  paged:
    '<rect x="3" y="5" width="8" height="14" rx="1.2" /><rect x="13" y="5" width="8" height="14" rx="1.2" />',
  strip:
    '<rect x="6" y="3" width="12" height="5" rx="1" /><rect x="6" y="10" width="12" height="5" rx="1" /><rect x="6" y="17" width="12" height="4" rx="1" />',
  ltr: '<path d="M5 12h14m-5-5 5 5-5 5" />',
  rtl: '<path d="M19 12H5m5-5-5 5 5 5" />',
  single: '<rect x="6" y="4" width="12" height="16" rx="1.5" />',
  double: '<rect x="3" y="5" width="8" height="14" rx="1.2" /><rect x="13" y="5" width="8" height="14" rx="1.2" />',
  auto: '<rect x="3" y="6" width="10" height="12" rx="1.2" /><path d="M16 9h5M16 12h5M16 15h3" />',
  offset: '<rect x="4" y="6" width="7" height="12" rx="1" /><rect x="13" y="4" width="7" height="12" rx="1" />',
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />',
  crop: '<path d="M6 3v12a3 3 0 0 0 3 3h12M3 6h12a3 3 0 0 1 3 3v12" />',
};

function toolbarButton(
  symbol: string,
  label: string,
  className = '',
  iconKey?: keyof typeof COMIC_CHIP_ICONS,
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `lightink-reader-comic-tool ${className}`.trim();
  if (iconKey !== undefined && COMIC_CHIP_ICONS[iconKey] !== undefined) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.classList.add('lightink-reader-comic-chip-icon');
    svg.innerHTML = COMIC_CHIP_ICONS[iconKey]!;
    const text = document.createElement('span');
    text.className = 'lightink-reader-comic-chip-label';
    text.textContent = symbol;
    button.append(svg, text);
  } else {
    button.textContent = symbol;
  }
  button.title = label;
  button.setAttribute('aria-label', label);
  return button;
}

function setChipButtonText(button: HTMLButtonElement, text: string): void {
  const label = button.querySelector<HTMLElement>('.lightink-reader-comic-chip-label');
  if (label !== null) {
    label.textContent = text;
  } else {
    button.textContent = text;
  }
}

function comicTitle(metadata: ComicMetadata, fallback: string): string {
  const title = metadata.title?.trim();
  if (title !== undefined && title !== '') return title;
  const series = metadata.series?.trim();
  if (series === undefined || series === '') return fallback;
  const volume = metadata.volume?.trim();
  return volume === undefined || volume === '' ? series : `${series} ${volume}`;
}

let comicToolsId = 0;

/** Extra tools remain inline when the canvas has room. Compact layouts use a disclosure. */
function mountComicTools(chrome: HTMLElement, bar: HTMLElement, buttons: HTMLButtonElement[], chinese: boolean): void {
  const label = chinese ? '更多阅读工具' : 'More reading tools';
  const more = toolbarButton('', label, 'lightink-reader-comic-more');
  more.append(createIcon(document, 'more'));
  const group = document.createElement('div');
  group.className = 'lightink-reader-comic-extra';
  group.id = 'lightink-comic-tools-' + ++comicToolsId;
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  group.append(...buttons);
  more.setAttribute('aria-controls', group.id);
  more.setAttribute('aria-expanded', 'false');
  bar.append(more, group);
  const dismiss = document.createElement('div');
  dismiss.className = 'lightink-reader-comic-dismiss';
  dismiss.setAttribute('aria-hidden', 'true');
  chrome.append(dismiss);
  const expanded = (): boolean => more.getAttribute('aria-expanded') === 'true';
  const change = (open: boolean, focus?: 'first' | 'last' | 'trigger'): void => {
    more.setAttribute('aria-expanded', String(open));
    if (focus === 'trigger') more.focus({ preventScroll: true });
    if (focus === 'first') buttons[0]?.focus();
    if (focus === 'last') buttons[buttons.length - 1]?.focus();
  };
  more.addEventListener('click', (event) => {
    const next = !expanded();
    change(next, next && event.detail === 0 ? 'first' : undefined);
  });
  dismiss.addEventListener('pointerdown', (event) => event.preventDefault());
  dismiss.addEventListener('click', () => change(false, 'trigger'));
  bar.addEventListener('click', (event) => {
    if (expanded() && !more.contains(event.target as Node)) change(false);
  }, true);
  bar.addEventListener('focusout', (event) => {
    if (expanded() && !bar.contains(event.relatedTarget as Node | null)) change(false);
  });
  bar.addEventListener('keydown', (event) => {
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (expanded() && event.key === 'Escape') {
      change(false, 'trigger');
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const down = event.key === 'ArrowDown';
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (event.target === more) change(true, down ? 'first' : 'last');
      else if (expanded() && index !== -1) {
        buttons[(index + (down ? 1 : -1) + buttons.length) % buttons.length]?.focus();
      } else return;
    } else return;
    event.preventDefault();
    event.stopPropagation();
  });
  bindToolbarNavigation(bar);
}

/** 将 0 基页序号列表（单页或双页跨页）格式化为 `1 / 10` 或 `2–3 / 10`。 */
export function formatComicSpreadProgress(
  pages: readonly number[],
  totalPages: number,
): string {
  const safeTotal = Math.max(1, totalPages);
  const first = (pages[0] ?? 0) + 1;
  const last = (pages[pages.length - 1] ?? pages[0] ?? 0) + 1;
  const range = last > first ? `${first}–${last}` : `${first}`;
  return `${range} / ${safeTotal}`;
}

/** buildComicChrome 创建并返回的全部 chrome/页面 DOM 引用。 */
export interface ComicChromeDom {
  readonly chrome: HTMLElement;
  readonly topbar: HTMLElement;
  readonly bottombar: HTMLElement;
  readonly pageButton: HTMLButtonElement;
  /** T4（ADR-5）：顶栏书签开关（当前页添加/移除，走标注系统）。 */
  readonly bookmarkButton: HTMLButtonElement;
  /** 顶栏书签列表入口（打开统一标注面板，B 键同族约定）。 */
  readonly bookmarksButton: HTMLButtonElement;
  /** 顶栏排版/阅读设置入口（与文字/PDF 阅读器一致，位于书签列表之后）。 */
  readonly typographyButton: HTMLButtonElement;
  /** R9：桌面伴读笔记开关（可选）。 */
  readonly companionButton: HTMLButtonElement | null;
  /** R2：设置中心入口（可选）。 */
  readonly settingsButton: HTMLButtonElement | null;
  /** R8 顶栏显式沉浸模式按钮。 */
  readonly immersiveButton: HTMLButtonElement;
  /** R7 画布内轻量加载/固实解码进度条。 */
  readonly progressBanner: HTMLElement;
  readonly progressLabel: HTMLElement;
  readonly progressFill: HTMLElement;
  /** 标题行内的阅读方向徽标（ui-redesign §3.9）：RTL 才显示，updateToolbar 同步。 */
  readonly directionBadge: HTMLElement;
  readonly pagesRoot: HTMLElement;
  readonly scrubContainer: HTMLElement;
  readonly previousButton: HTMLButtonElement;
  readonly nextButton: HTMLButtonElement;
  readonly pageSlider: HTMLInputElement;
  readonly sliderWrap: HTMLElement;
  readonly verticalButton: HTMLButtonElement;
  readonly pagedButton: HTMLButtonElement;
  readonly ltrButton: HTMLButtonElement;
  readonly rtlButton: HTMLButtonElement;
  readonly singleButton: HTMLButtonElement;
  readonly doubleButton: HTMLButtonElement;
  readonly autoButton: HTMLButtonElement;
  readonly offsetButton: HTMLButtonElement;
  readonly fitButton: HTMLButtonElement;
  readonly cropButton: HTMLButtonElement;
  readonly spreadGroup: HTMLElement;
}

function fitLabelFor(labels: ComicToolbarLabels, fit: ComicFit): string {
  if (fit === 'width') return labels.fitWidth;
  if (fit === 'height') return labels.fitHeight ?? labels.fitWidth;
  if (fit === 'original') return labels.fitOriginal ?? labels.fitWidth;
  return labels.fitScreen ?? labels.fitWidth;
}

function fitChipFor(labels: ComicToolbarLabels, fit: ComicFit): string {
  const chineseChrome = labels.paged === '横向翻页';
  if (chineseChrome) {
    return fit === 'width'
      ? '适宽'
      : fit === 'height'
        ? '适高'
        : fit === 'original'
          ? '原图'
          : '适屏';
  }
  return fit === 'width'
    ? 'Width'
    : fit === 'height'
      ? 'Height'
      : fit === 'original'
        ? '1:1'
        : 'Fit';
}

/** 构建 chrome DOM 与 pagesRoot 并挂载到 container；交互接线由装配入口完成。 */
export function buildComicChrome(
  container: HTMLElement,
  metadata: ComicMetadata,
  preferences: { readonly fit: ComicFit; readonly direction?: 'ltr' | 'rtl' },
  labels: ComicToolbarLabels,
  options: CbzRenderOptions,
): ComicChromeDom {
  container.replaceChildren();
  container.tabIndex = -1;
  container.dataset.comicReader = 'true';
  container.dataset.comicChrome = 'visible';
  container.dataset.comicCanvas = 'near-black';
  container.style.backgroundColor = 'var(--lightink-comic-canvas, #111)';
  const chrome = document.createElement('div');
  chrome.className = 'lightink-reader-comic-chrome lightink-reader-comic-overlay';
  const topbar = document.createElement('div');
  topbar.className = 'lightink-reader-comic-topbar';
  topbar.setAttribute('data-tauri-drag-region', '');
  const title = document.createElement('div');
  title.className = 'lightink-reader-comic-title';
  const titleText = document.createElement('span');
  titleText.className = 'lightink-reader-comic-title-text';
  titleText.textContent = comicTitle(metadata, '');
  title.append(titleText);
  // 阅读方向徽标（ui-redesign §3.9）：RTL 漫画标题旁常显方向箭头，LTR 默认
  // 不占位；两态由 updateToolbar 按 preferences.direction 同步。无 aria-label：
  // 可访问的方向开关仍是底栏「右到左」chip（aria-pressed），徽标只是视觉提示，
  // 不与 chip 的 aria-label 查询争抢。
  const directionBadge = document.createElement('span');
  directionBadge.className = 'lightink-reader-comic-direction';
  directionBadge.hidden = preferences.direction !== 'rtl';
  const chineseChrome = labels.paged === '横向翻页';
  directionBadge.textContent = chineseChrome ? '← 右到左' : '← RTL';
  title.append(directionBadge);
  const pageButton = document.createElement('button');
  pageButton.type = 'button';
  pageButton.className = 'lightink-reader-comic-page';
  pageButton.title = labels.jumpToPage ?? labels.pageSlider;
  // T4（ADR-5）：顶栏书签开关（toolbarButton 惯例，pageButton 旁）。图标经
  // reader.css 丝带 mask 呈现，两态由 aria-pressed 承载；事实源与点击行为
  // 由装配经 CbzRenderOptions 注入（标注系统既有 toggle/查询能力）。
  const bookmarkButton = toolbarButton(
    '',
    labels.bookmark ?? labels.pageSlider,
    'lightink-reader-comic-bookmark',
  );
  bookmarkButton.setAttribute('aria-pressed', 'false');
  // 书签列表入口（T4 followup）：打开统一标注面板并定位书签分类。通用底栏的
  // 书签刻度在漫画模式被 suppressProgressDock 隐藏，漫画 chrome 需自带列表
  // 出口；点击行为经 CbzRenderOptions.onOpenBookmarks 注入（B 键同机械）。
  const bookmarksButton = toolbarButton(
    '',
    labels.bookmarks ?? labels.bookmark ?? labels.pageSlider,
    'lightink-reader-comic-bookmarks',
  );
  // 顶栏排版/阅读设置入口（ADR-5）：紧随 bookmarksButton 之后，保持 bookmarkButton
  // 与 bookmarksButton 相邻契约，点击打开既有漫画排版设置浮层。
  const typographyButton = toolbarButton(
    '',
    labels.typography ?? (chineseChrome ? '排版' : 'Typography'),
    'lightink-reader-comic-typography',
  );
  const companionButton =
    typeof options.onToggleCompanion === 'function'
      ? toolbarButton(
          chineseChrome ? '伴读' : 'Notes',
          labels.companion ?? (chineseChrome ? '伴读笔记' : 'Companion Notes'),
          'lightink-reader-comic-companion',
        )
      : null;
  if (companionButton !== null) {
    companionButton.prepend(createIcon(document, 'sidebar'));
    const initialActive = options.isCompanionOpen?.() === true;
    companionButton.dataset.readerChromeAction = 'companion';
    companionButton.setAttribute('aria-pressed', initialActive ? 'true' : 'false');
    companionButton.classList.toggle('is-active', initialActive);
    companionButton.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      options.onToggleCompanion?.();
      const active = options.isCompanionOpen?.() === true;
      companionButton.setAttribute('aria-pressed', active ? 'true' : 'false');
      companionButton.classList.toggle('is-active', active);
    });
  }
  const settingsButton =
    typeof options.onOpenSettings === 'function'
      ? toolbarButton(
          chineseChrome ? '设置' : 'Settings',
          labels.settings ?? (chineseChrome ? '设置' : 'Settings'),
          'lightink-reader-comic-settings',
        )
      : null;
  if (settingsButton !== null) {
    settingsButton.prepend(createIcon(document, 'settings'));
    settingsButton.dataset.readerChromeAction = 'settings';
    settingsButton.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      options.onOpenSettings?.();
    });
  }
  // R8 显式沉浸开关：桌面不强行自动隐栏，点击进入/退出纯净暗室观图态。
  const immersiveButton = toolbarButton(
    '',
    labels.toggleChrome,
    'lightink-reader-comic-immersive',
  );
  immersiveButton.setAttribute('aria-pressed', 'false');
  const immersiveLabel = document.createElement('span');
  immersiveLabel.textContent = chineseChrome ? '沉浸阅读' : 'Immersive view';
  immersiveButton.append(immersiveLabel);
  // R7 画布内轻量进度条：固实 RAR/7z 解码、内层归档展开或远程慢速加载反馈。
  const progressBanner = document.createElement('div');
  progressBanner.className = 'lightink-reader-comic-progress';
  progressBanner.setAttribute('role', 'status');
  progressBanner.setAttribute('aria-live', 'polite');
  progressBanner.hidden = true;
  const progressLabel = document.createElement('span');
  progressLabel.className = 'lightink-reader-comic-progress-label';
  const progressTrack = document.createElement('div');
  progressTrack.className = 'lightink-reader-comic-progress-track';
  const progressFill = document.createElement('div');
  progressFill.className = 'lightink-reader-comic-progress-fill';
  progressTrack.appendChild(progressFill);
  progressBanner.append(progressLabel, progressTrack);
  const bottombar = document.createElement('div');
  bottombar.className = 'lightink-reader-comic-bottombar';
  bottombar.setAttribute('role', 'toolbar');
  bottombar.setAttribute('aria-label', labels.pageSlider);
  const scrub = document.createElement('div');
  scrub.className = 'lightink-reader-comic-scrub';
  const modes = document.createElement('div');
  modes.className = 'lightink-reader-comic-modes';
  const pagesRoot = document.createElement('div');
  pagesRoot.className = 'lightink-reader-comic-pages';
  const backButton = document.createElement('button');
  backButton.type = 'button';
  backButton.className = 'lightink-reader-comic-back';
  backButton.textContent = labels.backToShelf;
  backButton.setAttribute('aria-label', labels.backToShelf);
  backButton.addEventListener('click', () => options.onReturnToShelf?.());
  topbar.setAttribute('role', 'toolbar');
  topbar.setAttribute('aria-label', chineseChrome ? '漫画工具' : 'Comic tools');
  topbar.append(backButton, title, bookmarkButton, bookmarksButton, typographyButton);
  mountComicTools(chrome, topbar, [
    ...(companionButton !== null ? [companionButton] : []),
    ...(settingsButton !== null ? [settingsButton] : []),
    immersiveButton,
  ], chineseChrome);
  bottombar.append(pageButton, scrub, modes);
  chrome.append(topbar, bottombar);
  container.append(chrome, pagesRoot, progressBanner);

  const previousButton = toolbarButton('‹', labels.previous, 'lightink-reader-comic-nav');
  const nextButton = toolbarButton('›', labels.next, 'lightink-reader-comic-nav');
  const pageSlider = document.createElement('input');
  pageSlider.type = 'range';
  pageSlider.className = 'lightink-reader-comic-slider';
  pageSlider.min = '1';
  pageSlider.step = '1';
  pageSlider.setAttribute('aria-label', labels.pageSlider);
  // 滑杆轨道包裹层：拖动页码气泡（comic-navigation）相对它定位跟随 thumb。
  const sliderWrap = document.createElement('div');
  sliderWrap.className = 'lightink-reader-comic-slider-wrap';
  sliderWrap.appendChild(pageSlider);
  const chip = (
    visible: string,
    label: string,
    iconKey?: keyof typeof COMIC_CHIP_ICONS,
  ): HTMLButtonElement => toolbarButton(visible, label, 'lightink-reader-comic-chip', iconKey);
  const stripLabel = labels.strip ?? labels.vertical;
  const verticalButton = chip(chineseChrome ? '连续' : 'Strip', stripLabel, 'strip');
  const pagedButton = chip(chineseChrome ? '翻页' : 'Pages', labels.paged, 'paged');
  const ltrButton = chip(chineseChrome ? '左到右' : 'LTR', labels.leftToRight, 'ltr');
  const rtlButton = chip(chineseChrome ? '右到左' : 'RTL', labels.rightToLeft, 'rtl');
  const singleButton = chip(chineseChrome ? '单页' : '1', labels.singlePage, 'single');
  const doubleButton = chip(chineseChrome ? '双页' : '2', labels.doublePage, 'double');
  const autoButton = chip(chineseChrome ? '自动' : 'Auto', labels.autoPage ?? labels.doublePage, 'auto');
  const offsetButton = chip(
    chineseChrome ? '偏移' : 'Offset',
    labels.spreadOffset ?? labels.doublePage,
    'offset',
  );
  const fitButton = chip(fitChipFor(labels, preferences.fit), fitLabelFor(labels, preferences.fit), 'fit');
  const cropButton = chip(chineseChrome ? '裁边' : 'Crop', labels.cropMargins, 'crop');
  const group = (...buttons: HTMLButtonElement[]): HTMLDivElement => {
    const element = document.createElement('div');
    element.className = 'lightink-reader-comic-tool-group';
    element.setAttribute('role', 'group');
    element.append(...buttons);
    return element;
  };
  const spreadGroup = group(singleButton, doubleButton, autoButton, offsetButton);
  scrub.append(previousButton, sliderWrap, nextButton);
  modes.append(
    group(pagedButton, verticalButton),
    group(ltrButton, rtlButton),
    spreadGroup,
    group(fitButton),
    group(cropButton),
  );

  return {
    chrome,
    topbar,
    bottombar,
    pageButton,
    bookmarkButton,
    bookmarksButton,
    typographyButton,
    companionButton,
    settingsButton,
    immersiveButton,
    progressBanner,
    progressLabel,
    progressFill,
    directionBadge,
    pagesRoot,
    scrubContainer: scrub,
    previousButton,
    nextButton,
    pageSlider,
    sliderWrap,
    verticalButton,
    pagedButton,
    ltrButton,
    rtlButton,
    singleButton,
    doubleButton,
    autoButton,
    offsetButton,
    fitButton,
    cropButton,
    spreadGroup,
  };
}

export function syncComicCompanionButton(
  session: Pick<ComicSession, 'companionButton' | 'options'>,
  active = session.options.isCompanionOpen?.() === true,
): void {
  if (session.companionButton == null) {
    return;
  }
  session.companionButton.setAttribute('aria-pressed', active ? 'true' : 'false');
  session.companionButton.classList.toggle('is-active', active);
}

export function updateToolbar(session: ComicSession): void {
  const { labels, preferences } = session;
  syncComicBookmarkButton(session); // 翻页/重排版后按当前页刷新书签两态
  syncComicCompanionButton(session);
  session.verticalButton.setAttribute('aria-pressed', String(preferences.mode === 'strip'));
  session.pagedButton.setAttribute('aria-pressed', String(preferences.mode === 'paged'));
  session.ltrButton.setAttribute('aria-pressed', String(preferences.direction === 'ltr'));
  session.rtlButton.setAttribute('aria-pressed', String(preferences.direction === 'rtl'));
  const rtl = preferences.direction === 'rtl';
  // RTL 方向徽标（ui-redesign §3.9）：只在右到左时占位，LTR 是默认不显示。
  if (session.directionBadge !== undefined) {
    session.directionBadge.hidden = !rtl;
  }
  // RTL 进度轨与步进按钮镜像（ADR-5）：右到左漫画进度从右向左增长，左右箭头与方向一致。
  session.scrubContainer.dir = rtl ? 'rtl' : 'ltr';
  session.scrubContainer.dataset.comicDirection = preferences.direction;
  session.pageSlider.dir = rtl ? 'rtl' : 'ltr';
  session.previousButton.textContent = rtl ? '›' : '‹';
  session.nextButton.textContent = rtl ? '‹' : '›';
  session.singleButton.setAttribute('aria-pressed', String(preferences.spread === 'single'));
  session.doubleButton.setAttribute('aria-pressed', String(preferences.spread === 'double'));
  session.autoButton.setAttribute('aria-pressed', String(preferences.spread === 'auto'));
  session.fitButton.removeAttribute('aria-pressed');
  setChipButtonText(session.fitButton, fitChipFor(labels, preferences.fit));
  session.fitButton.title = fitLabelFor(labels, preferences.fit);
  session.fitButton.setAttribute('aria-label', fitLabelFor(labels, preferences.fit));
  session.cropButton.setAttribute('aria-pressed', String(preferences.cropMargins));
  session.spreadGroup.hidden = preferences.mode === 'strip';
  const spreadPrefs = comicLayoutSpreadPrefs(session);
  // 偏移开关仅解析后双页可用；单页/条带下禁用并视为未按下。
  const isDoubleSpread = preferences.mode === 'paged' && spreadPrefs.spread === 'double';
  session.offsetButton.disabled = !isDoubleSpread;
  session.offsetButton.setAttribute(
    'aria-pressed',
    String(isDoubleSpread && preferences.spreadOffset),
  );
  session.previousButton.disabled = session.currentPage <= 1;
  session.nextButton.disabled =
    advanceComicPage(
      session.currentPage - 1,
      session.images.length,
      1,
      spreadPrefs,
      session.landscapePages,
    ) ===
    session.currentPage - 1;
  const spreads = isDoubleSpread
    ? comicSpreadList(session.images.length, spreadPrefs, session.landscapePages)
    : null;
  const currentSpreadIndex = isDoubleSpread
    ? comicSpreadIndex(
        session.currentPage - 1,
        session.images.length,
        spreadPrefs,
        session.landscapePages,
      )
    : session.currentPage - 1;
  const currentPages =
    spreads !== null
      ? (spreads[currentSpreadIndex] ?? [session.currentPage - 1])
      : [session.currentPage - 1];
  const progress = formatComicSpreadProgress(currentPages, session.images.length);
  const sliderMax = isDoubleSpread
    ? Math.max(1, spreads?.length ?? 1)
    : Math.max(1, session.images.length);
  const sliderValue = isDoubleSpread ? currentSpreadIndex + 1 : session.currentPage;
  session.pageSlider.max = String(sliderMax);
  session.pageSlider.value = String(sliderValue);
  session.pageSlider.setAttribute('aria-valuetext', progress);
  session.pageSlider.style.setProperty('--comic-progress', `${100 * (sliderValue - 1) / Math.max(1, sliderMax - 1)}%`);
  session.pageButton.textContent = progress;
  session.pageButton.setAttribute('aria-label', `${labels.pageSlider}: ${progress}`);
}

/**
 * 书签按钮两态同步（T4，ADR-5）：aria-pressed 由装配注入的
 * `options.isPageBookmarked` 事实源按当前页（1 基）裁决；未注入时恒为
 * 未书签。翻页/重排版经 updateToolbar、点击 toggle 与外部（菜单）toggle
 * 经 cbz 装配的 refreshBookmarkState 入口复用同一同步。
 */
export function syncComicBookmarkButton(session: ComicSession): void {
  const bookmarked = session.options.isPageBookmarked?.(session.currentPage) ?? false;
  session.bookmarkButton.setAttribute('aria-pressed', String(bookmarked));
}

/** 成对显隐系统栏：优先注入桥，缺省走 MainActivity 桥 / Tauri invoke。 */
export function notifyComicSystemBars(session: ComicSession, visible: boolean): void {
  try {
    if (session.options.setSystemBarsVisible !== undefined) {
      void Promise.resolve(session.options.setSystemBarsVisible(visible)).catch(() => undefined);
      return;
    }
    syncSystemBarsVisible(visible);
  } catch {
    // invoke 失败仍只藏应用 chrome，阅读不中断。
  }
}

export function isComicChromeHideSuspended(session: ComicSession): boolean {
  return (
    session.chromeHovered ||
    session.scrubbing ||
    session.pageJumpOpen ||
    session.isExternalOverlayOpen?.() === true
  );
}

/** R7：更新或隐藏漫画画布内的轻量加载/固实解码进度条。 */
export function setComicProgressBanner(
  session: ComicSession,
  state: { readonly label: string; readonly percent?: number | null } | null,
): void {
  if (session.destroyed) return;
  if (session.loadingBannerTimer !== null) {
    clearTimeout(session.loadingBannerTimer);
    session.loadingBannerTimer = null;
  }
  if (state === null) {
    session.progressBanner.hidden = true;
    session.progressBanner.removeAttribute('data-indeterminate');
    session.progressLabel.textContent = '';
    session.progressFill.style.width = '0%';
    return;
  }
  session.progressBanner.hidden = false;
  session.progressLabel.textContent = state.label;
  if (typeof state.percent === 'number' && Number.isFinite(state.percent)) {
    const clamped = Math.min(100, Math.max(0, Math.round(state.percent)));
    session.progressBanner.removeAttribute('data-indeterminate');
    session.progressFill.style.width = `${clamped}%`;
  } else {
    session.progressBanner.dataset.indeterminate = 'true';
    session.progressFill.style.width = '40%';
  }
}

export function setChromeVisible(session: ComicSession, visible: boolean): void {
  const changed = session.chromeVisible !== visible;
  session.chromeVisible = visible;
  if (!visible && session.chromeTimer !== null) {
    clearTimeout(session.chromeTimer);
    session.chromeTimer = null;
  }
  // data-comic-chrome 被 reader-view 的 MutationObserver 监听；等值重写
  // 也会触发回调，只在变化时写。
  const state = visible ? 'visible' : 'hidden';
  if (session.container.dataset.comicChrome !== state) {
    session.container.dataset.comicChrome = state;
  }
  session.chrome.setAttribute('aria-hidden', String(!visible));
  session.chrome.inert = !visible;
  session.immersiveButton?.setAttribute('aria-pressed', String(!visible));
  if (visible) {
    session.topbar.setAttribute('data-tauri-drag-region', '');
  } else {
    session.topbar.querySelector('.lightink-reader-comic-more')?.setAttribute('aria-expanded', 'false');
    session.topbar.removeAttribute('data-tauri-drag-region');
  }
  if (changed) notifyComicSystemBars(session, visible);
}

/** R8：取消强制自动隐栏；由顶栏沉浸按钮、F 键或画布中央单击显式切换。 */
export function armComicChromeIdle(_session: ComicSession): void {
  // No-op: chrome stays visible until explicitly toggled into immersive mode.
}

export function scheduleChromeHide(session: ComicSession): void {
  if (session.chromeTimer !== null) {
    clearTimeout(session.chromeTimer);
    session.chromeTimer = null;
  }
}

export function revealChrome(session: ComicSession): void {
  setChromeVisible(session, true);
}
