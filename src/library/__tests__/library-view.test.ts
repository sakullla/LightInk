// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';

// 书库链路只 import invoke（无 Channel）：按命令名脚本化 ai_get_config，
// 其余调用维持“无后端即拒绝”的旧行为。
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
}));

const invokeMock = vi.mocked(invoke);

import {
  bindLibraryProgress,
  saveLibraryProgressAlias,
  type LibraryProgressQuery,
} from '../library-progress.js';
import { classifyLibraryKind } from '../library-kind.js';
import {
  CONTINUE_DISMISS_KEY,
  CONTINUE_LAST_OPENED_KEY,
  createLibraryView,
  extractCoverInitial,
  jacketHue,
  jacketMotif,
  jacketPaletteIndex,
  placeJacketFaces,
  type LibraryViewDependencies,
} from '../library-view.js';
import { ONBOARDING_DONE_KEY } from '../onboarding-guide.js';
import type { BookTranslationController } from '../book-translation/controller.js';
import {
  type LibraryGroup,
  type LibraryGroupMembership,
  type LibraryItem,
  type LibraryTag,
  type LibraryTagMembership,
} from '../library-client.js';
import type { OpdsEntry, OpdsFeed, OpdsSource } from '../opds-client.js';
import type { WebDavSource } from '../webdav-source-client.js';
import type { BookSource } from '../book-source-client.js';
import {
  adoptLibraryOverlayTheme,
  applyLibraryTheme,
  LIBRARY_THEMES,
} from '../library-theme.js';
import {
  loadReadingProgress,
  readingProgressKey,
  saveReadingProgress,
  type ProgressStorage,
} from '../../reader/reading-progress.js';
import { createSyncableStorage } from '../../storage/syncable-storage.js';
import { applyKeyboardInset } from '../../ui/safe-area.js';
import '../library.css';

type GroupLibrary = NonNullable<LibraryViewDependencies['library']>;

const source: OpdsSource = {
  id: 'source-1',
  title: '测试书库',
  url: 'https://books.example/opds',
  allowHttp: false,
  createdAt: 1,
  updatedAt: 1,
};

function webDavSource(overrides: Partial<WebDavSource> = {}): WebDavSource {
  return {
    id: 'webdav-1',
    title: '漫画柜',
    url: 'https://dav.example/remote.php/dav',
    allowHttp: false,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

const webdav: OpdsSource = {
  id: 'webdav-1',
  title: 'Nextcloud',
  url: 'https://dav.example/remote.php/dav',
  allowHttp: false,
  createdAt: 1,
  updatedAt: 1,
};

function webdavSourceClient(
  overrides: Partial<NonNullable<LibraryViewDependencies['webdavSource']>> = {},
): NonNullable<LibraryViewDependencies['webdavSource']> {
  return {
    addSource: vi.fn(async () => webdav),
    listSources: vi.fn(async () => [webdav]),
    removeSource: vi.fn(async () => undefined),
    browse: vi.fn(async () => feed({ title: webdav.title, sourceUrl: webdav.url })),
    test: vi.fn(async () => ({ ok: true, finalUrl: webdav.url })),
    ...overrides,
  };
}

function bookSourceFixture(overrides: Partial<BookSource> = {}): BookSource {
  return {
    id: 'book-source-1',
    title: '公版示例',
    rule: {
      version: 1,
      baseUrl: 'https://www.gutenberg.org',
      search: {
        url: '/ebooks/search/?query={{key}}',
        item: '<li class="booklink">(?s)(.*?)</li>',
        title: '<span class="title">(?s)(.*?)</span>',
        link: '<a class="link" href="([^"]+)"',
      },
    },
    enabled: true,
    allowHttp: false,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function bookSourceClient(
  overrides: Partial<NonNullable<LibraryViewDependencies['bookSources']>> = {},
): NonNullable<LibraryViewDependencies['bookSources']> {
  return {
    listSources: vi.fn(async () => [bookSourceFixture()]),
    upsertSource: vi.fn(async () => bookSourceFixture()),
    removeSource: vi.fn(async () => undefined),
    setSourceEnabled: vi.fn(async (_sourceId: string, enabled: boolean) =>
      bookSourceFixture({ enabled }),
    ),
    importSources: vi.fn(async () => [bookSourceFixture()]),
    exportSources: vi.fn(async () => '{"sources":[]}'),
    selfCheck: vi.fn(async () => ({ ok: true, issues: [] as const })),
    builtins: vi.fn(async () => []),
    search: vi.fn(async () => []),
    ...overrides,
  };
}

const entry: OpdsEntry = {
  id: 'entry-1',
  itemId: 'item-1',
  title: '远程漫画',
  authors: ['作者'],
  links: [
    {
      href: 'https://books.example/book.cbz',
      rel: 'http://opds-spec.org/acquisition',
      mediaType: 'application/vnd.comicbook+zip',
      extension: 'cbz',
      acquisition: true,
    },
  ],
};

function feed(overrides: Partial<OpdsFeed> = {}): OpdsFeed {
  return {
    title: '目录',
    entries: [entry],
    links: [],
    sourceUrl: 'https://books.example/opds',
    ...overrides,
  };
}

function localItem(overrides: Partial<LibraryItem> = {}): LibraryItem {
  return {
    id: 'local:/books/a.epub',
    sourceKind: 'local',
    title: '本地小说',
    authors: [],
    localPath: '/books/a.epub',
    extension: 'epub',
    updatedAt: 1,
    ...overrides,
  };
}

function comicItem(overrides: Partial<LibraryItem> = {}): LibraryItem {
  return localItem({
    id: 'local:/books/b.cbz',
    title: '本地漫画',
    extension: 'cbz',
    localPath: '/books/b.cbz',
    coverUrl: 'https://covers.example/comic.jpg',
    ...overrides,
  });
}

function dependencies(overrides: Partial<LibraryViewDependencies> = {}): LibraryViewDependencies {
  return {
    opds: {
      addSource: vi.fn(async () => source),
      listSources: vi.fn(async () => [source]),
      removeSource: vi.fn(async () => undefined),
      browse: vi.fn(async () => feed({ nextUrl: 'https://books.example/opds?page=2' })),
      search: vi.fn(async () => feed({ title: '搜索结果' })),
    },
    library: {
      listItems: vi.fn(async () => [localItem()]),
      listAcquisitionLinks: vi.fn(async () => []),
      removeItem: vi.fn(async () => undefined),
      clearCache: vi.fn(async () => undefined),
      setCacheLimit: vi.fn(async () => undefined),
      cacheStats: vi.fn(async () => ({ bytesCached: 0, limitBytes: 2 * 1024 ** 3 })),
    },
    webdavSource: {
      addSource: vi.fn(async (input) =>
        webDavSource({
          title: input.title,
          url: input.url,
          allowHttp: input.allowHttp ?? false,
          credentialRef: input.credential !== undefined ? 'webdav-source-webdav-1' : undefined,
        }),
      ),
      listSources: vi.fn(async () => []),
      removeSource: vi.fn(async () => undefined),
      browse: vi.fn(async () => feed()),
      test: vi.fn(async () => ({ ok: true, finalUrl: 'https://dav.example/remote.php/dav' })),
    },
    getLocale: () => 'zh-CN',
    onOpen: vi.fn(async () => undefined),
    onCache: vi.fn(async () => undefined),
    onImportLocal: vi.fn(async () => null),
    notify: vi.fn(),
    ...overrides,
  };
}

async function settle(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

async function waitForShown(predicate: () => boolean, message: string): Promise<void> {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (predicate()) return;
    await settle();
  }
  throw new Error(message);
}

function libraryRoot(host: ParentNode): HTMLElement {
  const root = host.querySelector<HTMLElement>('.lightink-library');
  if (!root) throw new Error('library root not found');
  return root;
}

function libraryNav(host: ParentNode): HTMLElement {
  const root = libraryRoot(host);
  const nav =
    root.querySelector<HTMLElement>('.lightink-library-nav') ??
    root.querySelector<HTMLElement>('.lightink-library-navpane') ??
    root.querySelector<HTMLElement>('.lightink-library-sidebar') ??
    root.querySelector<HTMLElement>('[data-library-nav]') ??
    root.querySelector<HTMLElement>('aside');
  if (!(nav instanceof HTMLElement)) throw new Error('library navigation not found');
  return nav;
}

/** Shelf filters keep the name in `.lightink-library-group-label` and the tally beside it. */
function buttonCaption(button: Element): string {
  const named = button.querySelector(':scope > .lightink-library-group-label');
  if (named instanceof HTMLElement && named.textContent !== null && named.textContent.trim() !== '') {
    return named.textContent.trim();
  }
  return (button.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function navButton(host: ParentNode, label: string): HTMLButtonElement {
  const nav = libraryNav(host);
  const candidate = Array.from(nav.querySelectorAll('button')).find(
    (button) => buttonCaption(button) === label && isShown(button),
  );
  if (!(candidate instanceof HTMLButtonElement)) throw new Error(`nav item not found: ${label}`);
  return candidate;
}

function navItemActive(button: HTMLButtonElement): boolean {
  return button.getAttribute('aria-current') !== null || button.classList.contains('is-active');
}

function catalogCoverWallShown(host: ParentNode): boolean {
  const wall = host.querySelector('.lightink-library-cover-wall');
  return wall instanceof HTMLElement && isShown(wall);
}

function catalogDefaultRowsShown(host: ParentNode): boolean {
  const wall = host.querySelector('.lightink-library-cover-wall');
  const scope = wall instanceof HTMLElement ? wall : host;
  const row = scope.querySelector('.lightink-library-item--row');
  return row instanceof HTMLElement && isShown(row);
}

function shelfFilterShown(host: ParentNode, label: string): boolean {
  const groups = host.querySelector('.lightink-library-groups');
  if (!(groups instanceof HTMLElement) || groups.hidden || groups.closest('[hidden]') !== null) {
    return false;
  }
  return Array.from(groups.querySelectorAll<HTMLButtonElement>('[data-shelf-group]')).some(
    (button) => buttonCaption(button) === label && isShown(button),
  );
}

function backToShelfControl(host: ParentNode): HTMLButtonElement {
  const dedicated = Array.from(
    host.querySelectorAll<HTMLButtonElement>('.lightink-library-back-to-shelf'),
  ).find((button) => isShown(button));
  if (dedicated !== undefined) return dedicated;
  return shownControl(host, '返回书架');
}

function catalogTreeNode(host: ParentNode, title: string): HTMLElement {
  const nav = libraryNav(host);
  const clickable = Array.from(
    nav.querySelectorAll<HTMLElement>('button, [role="treeitem"], [data-catalog-node]'),
  ).find((element) => element.textContent?.trim() === title && isShown(element));
  if (clickable !== undefined) return clickable;
  return navButton(host, title);
}

function navigationEntry(
  overrides: Partial<OpdsEntry> & Pick<OpdsEntry, 'id' | 'itemId' | 'title' | 'navigationUrl'>,
): OpdsEntry {
  return {
    authors: [],
    links: [],
    kind: 'navigation',
    ...overrides,
  };
}

function smartGroupButton(host: ParentNode, name: string): HTMLButtonElement {
  const marked = Array.from(
    host.querySelectorAll<HTMLButtonElement>('.lightink-library-smart-group, [data-smart-group-id]'),
  ).find((button) => button.textContent?.trim() === name && isShown(button));
  if (marked !== undefined) return marked;
  const fallback = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(
    (button) =>
      button.textContent?.trim() === name &&
      isShown(button) &&
      button.dataset.shelfGroup === undefined &&
      button.dataset.libraryGroupId === undefined &&
      button.dataset.groupId === undefined,
  );
  if (!(fallback instanceof HTMLButtonElement)) {
    throw new Error(`smart group nav item not found: ${name}`);
  }
  return fallback;
}

function navSectionToggle(host: ParentNode, section: string): HTMLButtonElement {
  const toggle = host.querySelector(`[data-nav-toggle="${section}"]`);
  if (!(toggle instanceof HTMLButtonElement)) {
    throw new Error(`nav section toggle not found: ${section}`);
  }
  return toggle;
}

function expandNavSection(host: ParentNode, section: string): void {
  const toggle = navSectionToggle(host, section);
  if (toggle.getAttribute('aria-expanded') === 'false') toggle.click();
}

function expandNavSectionIfPresent(host: ParentNode, section: string): void {
  const toggle = host.querySelector(`[data-nav-toggle="${section}"]`);
  if (!(toggle instanceof HTMLButtonElement)) return;
  if (toggle.getAttribute('aria-expanded') === 'false') toggle.click();
}

function expandSmartGroupTypes(host: ParentNode): void {
  expandNavSection(host, 'smart-groups');
  for (const section of ['fixed', 'format', 'author', 'series']) {
    expandNavSectionIfPresent(host, `smart-type-${section}`);
  }
}


function wallHeading(host: ParentNode): HTMLElement {
  const heading = host.querySelector('.lightink-library-wall-heading');
  if (!(heading instanceof HTMLElement)) throw new Error('wall heading missing');
  return heading;
}

function isShown(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.hidden || el.closest('[hidden]')) return false;
  const style = getComputedStyle(el);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

/** In-tree phone chrome is gated by [hidden] + the 760px CSS rule, not computed display. */
function isMountedChrome(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  return !el.hidden && el.closest('[hidden]') === null;
}

function shownButtonWithText(root: ParentNode, text: string): HTMLButtonElement {
  const candidate = Array.from(root.querySelectorAll('button')).find(
    (button) => button.textContent === text && isShown(button),
  );
  if (!(candidate instanceof HTMLButtonElement)) throw new Error(`visible button not found: ${text}`);
  return candidate;
}

function groupButton(host: ParentNode, label: string): HTMLButtonElement {
  const groups = host.querySelector('.lightink-library-groups') ?? host;
  const shelf = Array.from(groups.querySelectorAll<HTMLButtonElement>('[data-shelf-group]')).find(
    (button) => buttonCaption(button) === label && isShown(button),
  );
  if (shelf) return shelf;
  const within = Array.from(groups.querySelectorAll('button')).find(
    (button) => buttonCaption(button) === label && isShown(button),
  );
  if (within instanceof HTMLButtonElement) return within;
  return shownButtonWithText(host, label);
}

function collectionButton(host: ParentNode, name: string): HTMLButtonElement {
  expandNavSectionIfPresent(host, 'groups');
  const groups = host.querySelector('.lightink-library-groups') ?? host;
  const candidate = Array.from(
    groups.querySelectorAll<HTMLButtonElement>('[data-library-group-id], [data-group-id]'),
  ).find((button) => button.textContent?.trim() === name && isShown(button));
  if (!(candidate instanceof HTMLButtonElement)) {
    throw new Error(`collection button not found: ${name}`);
  }
  return candidate;
}

function collectionRow(host: ParentNode, name: string): HTMLElement {
  const choose = collectionButton(host, name);
  const row =
    choose.closest('.lightink-library-custom-group') ??
    choose.closest('.lightink-library-custom-group-row') ??
    choose.closest('.lightink-library-group-row');
  return row instanceof HTMLElement ? row : choose;
}

function shownControl(host: ParentNode, label: string): HTMLButtonElement {
  const labeled = host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
  if (labeled instanceof HTMLButtonElement && isShown(labeled)) return labeled;
  return shownButtonWithText(host, label);
}

function sourceFormOf(host: ParentNode = document): HTMLFormElement {
  const form =
    host.querySelector<HTMLFormElement>('.lightink-library-source-modal .lightink-library-source-form') ??
    document.querySelector<HTMLFormElement>(
      '.lightink-library-source-modal .lightink-library-source-form',
    ) ??
    host.querySelector<HTMLFormElement>('.lightink-library-source-form') ??
    document.querySelector<HTMLFormElement>('.lightink-library-source-form');
  if (!form) throw new Error('source form not found');
  return form;
}

function groupFormOf(host: ParentNode = document): HTMLFormElement {
  const form =
    host.querySelector<HTMLFormElement>('.lightink-library-group-modal .lightink-library-group-form') ??
    document.querySelector<HTMLFormElement>(
      '.lightink-library-group-modal .lightink-library-group-form',
    );
  if (!form) throw new Error('group form not found');
  return form;
}

async function startCreateGroup(host: HTMLElement): Promise<void> {
  const groups = host.querySelector('.lightink-library-groups') ?? host;
  shownControl(groups, '新建分组').click();
  await settle();
}

async function submitGroupForm(
  host: HTMLElement,
  values: { name?: string; parentId?: string; groupId?: string },
): Promise<void> {
  const form = groupFormOf(host);
  if (values.name !== undefined) {
    const name = form.elements.namedItem('groupName') ?? form.elements.namedItem('name');
    if (!(name instanceof HTMLInputElement)) throw new Error('group name field not found');
    name.value = values.name;
  }
  if (values.parentId !== undefined) {
    const parent = form.elements.namedItem('groupParent') ?? form.elements.namedItem('parentId');
    if (!(parent instanceof HTMLSelectElement) && !(parent instanceof HTMLInputElement)) {
      throw new Error('group parent field not found');
    }
    parent.value = values.parentId;
  }
  if (values.groupId !== undefined) {
    const group = form.elements.namedItem('groupId');
    if (!(group instanceof HTMLSelectElement) && !(group instanceof HTMLInputElement)) {
      throw new Error('group picker field not found');
    }
    group.value = values.groupId;
  }
  form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
  await settle();
}

async function organizeShelf(_host: HTMLElement): Promise<void> {
  await settle();
}

function contextMenuOrder(): string[] {
  const menu = document.querySelector('.lightink-context-menu');
  if (!(menu instanceof HTMLElement)) throw new Error('context menu not found');
  return Array.from(menu.children).map((node) => {
    if (node.tagName === 'HR') return '---';
    const disabled = node instanceof HTMLButtonElement && node.disabled ? ':disabled' : '';
    return `${node.textContent ?? ''}${disabled}`;
  });
}

function contextMenuItem(label: string): HTMLButtonElement {
  const menu = document.querySelector('.lightink-context-menu');
  if (!(menu instanceof HTMLElement)) throw new Error('context menu not found');
  const item = Array.from(menu.querySelectorAll('button')).find((button) =>
    (button.textContent ?? '').includes(label),
  );
  if (!(item instanceof HTMLButtonElement)) throw new Error(`menu item not found: ${label}`);
  return item;
}

async function openItemMenu(host: HTMLElement, itemId: string): Promise<HTMLElement> {
  const card = itemCard(host, itemId);
  card.dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 8, clientY: 8 }),
  );
  await settle();
  const menu = document.querySelector('.lightink-context-menu');
  if (!(menu instanceof HTMLElement)) throw new Error('context menu not found');
  return menu;
}

function touchAt(type: string, point: { clientX: number; clientY: number } | null): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const points = point === null ? [] : [point];
  Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : points });
  Object.defineProperty(event, 'changedTouches', { value: points });
  return event;
}

async function waitLongPress(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 550));
}

async function tryOpenItemMenu(host: HTMLElement, itemId: string): Promise<HTMLElement | null> {
  const card = itemCard(host, itemId);
  card.dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 8, clientY: 8 }),
  );
  await settle();
  const afterClick = document.querySelector('.lightink-context-menu');
  if (afterClick instanceof HTMLElement) return afterClick;
  card.dispatchEvent(touchAt('touchstart', { clientX: 20, clientY: 20 }));
  await waitLongPress();
  card.dispatchEvent(touchAt('touchend', null));
  await settle();
  const afterPress = document.querySelector('.lightink-context-menu');
  return afterPress instanceof HTMLElement ? afterPress : null;
}

async function confirmRemoveDialog(): Promise<void> {
  const dialog = document.querySelector('.lightink-confirm-dialog');
  if (!(dialog instanceof HTMLElement)) throw new Error('remove confirm not found');
  const remove = dialog.querySelector<HTMLButtonElement>('.lightink-modal-btn--danger');
  if (!(remove instanceof HTMLButtonElement)) throw new Error('remove confirm button not found');
  remove.click();
  await settle();
}

async function cancelRemoveDialog(): Promise<void> {
  const dialog = document.querySelector('.lightink-confirm-dialog');
  if (!(dialog instanceof HTMLElement)) throw new Error('remove confirm not found');
  const cancel = Array.from(dialog.querySelectorAll('button')).find(
    (button) => button.textContent === '取消',
  );
  if (!(cancel instanceof HTMLButtonElement)) throw new Error('remove cancel button not found');
  cancel.click();
  await settle();
}

function detailShowsRemove(host: ParentNode): boolean {
  const pane = host.querySelector('.lightink-library-detail');
  if (!(pane instanceof HTMLElement) || !isShown(pane)) return false;
  return Array.from(pane.querySelectorAll('button')).some(
    (button) => (button.textContent ?? '').includes('移出书库') && isShown(button),
  );
}

function navWidthToken(host: ParentNode): string {
  return libraryRoot(host).style.getPropertyValue('--lightink-library-nav-width').trim();
}

function persistedNavWidth(store: Record<string, string>): string {
  const preferred = store['lightink.library.navWidth'];
  if (preferred !== undefined && preferred !== '') return preferred;
  const fallback = Object.entries(store).find(
    ([key, value]) => /navWidth|nav-width|sidebarWidth|navSize/i.test(key) && value !== '',
  );
  if (fallback === undefined) {
    throw new Error('themeStorage did not record a nav width (expected lightink.library.navWidth)');
  }
  return fallback[1];
}

function resizeHandle(host: ParentNode): HTMLElement {
  const handle = host.querySelector<HTMLElement>('.lightink-library-nav-resize');
  if (!(handle instanceof HTMLElement)) throw new Error('nav resize handle not found');
  return handle;
}

function pointerAt(type: string, clientX: number): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
    clientX,
    clientY: 40,
    pointerId: 1,
    pointerType: 'mouse',
  });
}

function stubPointerCapture(handle: HTMLElement): void {
  if (typeof handle.setPointerCapture !== 'function') {
    Object.defineProperty(handle, 'setPointerCapture', { value: () => undefined, configurable: true });
  } else {
    handle.setPointerCapture = () => undefined;
  }
  if (typeof handle.releasePointerCapture !== 'function') {
    Object.defineProperty(handle, 'releasePointerCapture', {
      value: () => undefined,
      configurable: true,
    });
  } else {
    handle.releasePointerCapture = () => undefined;
  }
}

function dragNavResize(handle: HTMLElement, fromX: number, toX: number): void {
  stubPointerCapture(handle);
  handle.dispatchEvent(pointerAt('pointerdown', fromX));
  handle.dispatchEvent(pointerAt('pointermove', toX));
  handle.dispatchEvent(pointerAt('pointerup', toX));
}

async function addItemToCollection(
  host: HTMLElement,
  itemId: string,
  groupName: string,
): Promise<void> {
  await openItemMenu(host, itemId);
  contextMenuItem('加入分组').click();
  await settle();
  const overlay = document.querySelector('.lightink-library-membership-overlay:not([hidden])');
  if (!(overlay instanceof HTMLElement)) throw new Error('membership overlay not found');
  const checkbox = Array.from(
    overlay.querySelectorAll<HTMLInputElement>('input[name="membership"]'),
  ).find((input) => (input.parentElement?.textContent ?? '').includes(groupName));
  if (!(checkbox instanceof HTMLInputElement)) {
    throw new Error(`membership checkbox not found: ${groupName}`);
  }
  checkbox.checked = true;
  overlay
    .querySelector('form')
    ?.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
  await settle();
}

interface MutableGroup {
  id: string;
  parentId?: string;
  name: string;
  kind: LibraryGroup['kind'];
  sortOrder: number;
  itemIds: string[];
}

function toLibraryGroup(group: MutableGroup): LibraryGroup {
  return {
    id: group.id,
    parentId: group.parentId,
    name: group.name,
    kind: group.kind,
    sortOrder: group.sortOrder,
  };
}

function createGroupStore() {
  const state: MutableGroup[] = [];
  const memberships: LibraryGroupMembership[] = [];
  let seq = 0;

  const findIndex = (groupId: string): number => {
    const index = state.findIndex((group) => group.id === groupId);
    if (index < 0) throw new Error(`group not found: ${groupId}`);
    return index;
  };

  return {
    async listGroups(): Promise<LibraryGroup[]> {
      return state.map(toLibraryGroup);
    },
    async listGroupMemberships(): Promise<LibraryGroupMembership[]> {
      return [...memberships];
    },
    async createGroup(name: string, parentId?: string): Promise<LibraryGroup> {
      seq += 1;
      const group: MutableGroup = {
        id: `group-${seq}`,
        parentId,
        name,
        kind: 'custom',
        sortOrder: state.length,
        itemIds: [],
      };
      state.push(group);
      return toLibraryGroup(group);
    },
    async updateGroup(groupId: string, name: string): Promise<LibraryGroup> {
      const group = state[findIndex(groupId)]!;
      group.name = name;
      return toLibraryGroup(group);
    },
    async moveGroup(
      groupId: string,
      parentId: string | undefined,
      sortOrder: number,
    ): Promise<LibraryGroup> {
      const group = state[findIndex(groupId)]!;
      group.parentId = parentId;
      group.sortOrder = sortOrder;
      return toLibraryGroup(group);
    },
    async deleteGroup(groupId: string): Promise<void> {
      state.splice(findIndex(groupId), 1);
      for (let index = memberships.length - 1; index >= 0; index -= 1) {
        if (memberships[index]?.groupId === groupId) memberships.splice(index, 1);
      }
    },
    async setGroupMember(groupId: string, itemId: string, present: boolean): Promise<void> {
      const existing = memberships.findIndex(
        (entry) => entry.groupId === groupId && entry.itemId === itemId,
      );
      if (present && existing < 0) memberships.push({ groupId, itemId });
      if (!present && existing >= 0) memberships.splice(existing, 1);
    },
    async setItemGroups(itemId: string, groupIds: readonly string[]): Promise<void> {
      for (let index = memberships.length - 1; index >= 0; index -= 1) {
        if (memberships[index]?.itemId === itemId) memberships.splice(index, 1);
      }
      for (const groupId of groupIds) {
        memberships.push({ groupId, itemId });
      }
    },
  };
}

interface MutableTag {
  id: string;
  name: string;
}

function toLibraryTag(tag: MutableTag): LibraryTag {
  return { id: tag.id, name: tag.name, createdAt: 1, updatedAt: 1 };
}

function createTagStore() {
  const state: MutableTag[] = [];
  const memberships: LibraryTagMembership[] = [];
  let seq = 0;

  const findIndex = (tagId: string): number => {
    const index = state.findIndex((tag) => tag.id === tagId);
    if (index < 0) throw new Error(`tag not found: ${tagId}`);
    return index;
  };

  return {
    async listTags(): Promise<LibraryTag[]> {
      return state.map(toLibraryTag);
    },
    async listTagMemberships(): Promise<LibraryTagMembership[]> {
      return memberships.map((entry) => ({ ...entry }));
    },
    async createTag(name: string): Promise<LibraryTag> {
      const trimmed = name.trim();
      const existing = state.find((tag) => tag.name === trimmed);
      if (existing !== undefined) return toLibraryTag(existing);
      seq += 1;
      const tag: MutableTag = { id: `tag-${seq}`, name: trimmed };
      state.push(tag);
      return toLibraryTag(tag);
    },
    async renameTag(tagId: string, name: string): Promise<LibraryTag> {
      const tag = state[findIndex(tagId)]!;
      tag.name = name.trim();
      return toLibraryTag(tag);
    },
    async deleteTag(tagId: string): Promise<void> {
      state.splice(findIndex(tagId), 1);
      for (let index = memberships.length - 1; index >= 0; index -= 1) {
        if (memberships[index]?.tagId === tagId) memberships.splice(index, 1);
      }
    },
    async setItemTags(itemId: string, tagIds: readonly string[]): Promise<void> {
      for (let index = memberships.length - 1; index >= 0; index -= 1) {
        if (memberships[index]?.itemId === itemId) memberships.splice(index, 1);
      }
      for (const tagId of tagIds) {
        memberships.push({ tagId, itemId });
      }
    },
  };
}

function tagDependencies(options: { items: LibraryItem[] }): {
  deps: LibraryViewDependencies;
  library: GroupLibrary;
  tagStore: ReturnType<typeof createTagStore>;
} {
  const items = [...options.items];
  const store = createTagStore();
  const tag = {
    listTags: vi.fn(() => store.listTags()),
    listTagMemberships: vi.fn(() => store.listTagMemberships()),
    createTag: vi.fn((name: string) => store.createTag(name)),
    renameTag: vi.fn((tagId: string, name: string) => store.renameTag(tagId, name)),
    deleteTag: vi.fn((tagId: string) => store.deleteTag(tagId)),
    setItemTags: vi.fn((itemId: string, tagIds: readonly string[]) =>
      store.setItemTags(itemId, tagIds),
    ),
  };
  const base = dependencies({
    library: {
      ...dependencies().library,
      listItems: vi.fn(async () => items),
      ...tag,
    },
  });
  return { deps: base, library: base.library, tagStore: store };
}

function tagNavButton(host: HTMLElement, name: string): HTMLButtonElement {
  expandNavSectionIfPresent(host, 'tags');
  const candidate = Array.from(
    host.querySelectorAll<HTMLButtonElement>('.lightink-library-tag'),
  ).find((button) => {
    const label = button.querySelector('.lightink-library-tag-name')?.textContent?.trim();
    return (label ?? button.textContent?.trim()) === name && isShown(button);
  });
  if (!(candidate instanceof HTMLButtonElement)) {
    throw new Error(`tag nav item not found: ${name}`);
  }
  return candidate;
}

function tagDialogOf(): HTMLElement {
  const dialog = document.querySelector<HTMLElement>('.lightink-library-tag-editor:not([hidden])');
  if (!(dialog instanceof HTMLElement)) throw new Error('tag dialog not found');
  expect(dialog.dataset.tagEditor).toBe('page');
  expect(document.querySelector('.lightink-library-tag-modal')).toBeNull();
  return dialog;
}

function collectionDependencies(options: {
  items: LibraryItem[];
  seriesStemByItemId?: Readonly<Record<string, string>>;
  getProgress?: LibraryViewDependencies['getProgress'];
}): { deps: LibraryViewDependencies; library: GroupLibrary } {
  const items = [...options.items];
  const store = createGroupStore();
  const groups = {
    listGroups: vi.fn(() => store.listGroups()),
    listGroupMemberships: vi.fn(() => store.listGroupMemberships()),
    createGroup: vi.fn((name: string, parentId?: string) => store.createGroup(name, parentId)),
    updateGroup: vi.fn((groupId: string, name: string) => store.updateGroup(groupId, name)),
    moveGroup: vi.fn((groupId: string, parentId: string | undefined, sortOrder: number) =>
      store.moveGroup(groupId, parentId, sortOrder),
    ),
    deleteGroup: vi.fn((groupId: string) => store.deleteGroup(groupId)),
    setGroupMember: vi.fn((groupId: string, itemId: string, present: boolean) =>
      store.setGroupMember(groupId, itemId, present),
    ),
    setItemGroups: vi.fn((itemId: string, groupIds: readonly string[]) =>
      store.setItemGroups(itemId, groupIds),
    ),
  };
  const base = dependencies({
    getProgress: options.getProgress,
    library: {
      ...dependencies().library,
      listItems: vi.fn(async () => items),
      ...groups,
    },
  });
  return { library: base.library, deps: base };
}

async function openManage(host: HTMLElement): Promise<void> {
  const entry =
    host.querySelector<HTMLButtonElement>('.lightink-library-manage-entry') ??
    host.querySelector<HTMLButtonElement>('.lightink-library-cache-entry') ??
    host.querySelector<HTMLButtonElement>('[data-library-nav-item="cache"]') ??
    Array.from(host.querySelectorAll('button')).find(
      (button) =>
        (button.textContent?.trim() === '管理' || button.textContent?.trim() === '缓存') &&
        isShown(button),
    );
  if (!(entry instanceof HTMLButtonElement) || !isShown(entry)) {
    throw new Error('manage entry is not reachable from the navigation');
  }
  entry.click();
  await settle();
}

async function openMyBooks(host: HTMLElement): Promise<void> {
  // 「全部」快捷过滤即书库主页（原独立「我的书」导航项已与其合并）
  const navEntry = Array.from(host.querySelectorAll('button')).find(
    (button) => buttonCaption(button) === '全部' && isShown(button),
  );
  const target = navEntry instanceof HTMLButtonElement ? navEntry : undefined;
  if (target === undefined) {
    // 已停留在封面墙时无需再导航
    if (host.querySelector('.lightink-library-item--cover') !== null) return;
    throw new Error('my-books entry not found');
  }
  target.click();
  await settle();
}

async function openSources(host: HTMLElement): Promise<void> {
  expandNavSection(host, 'sources');
  const entry = Array.from(host.querySelectorAll('button')).find(
    (button) =>
      (button.textContent?.trim() === '书源' || button.textContent?.trim() === '书库源') &&
      isShown(button),
  );
  if (entry instanceof HTMLButtonElement) {
    entry.click();
    await settle();
  }
}

async function openCatalog(host: HTMLElement, sourceTitle = '测试书库'): Promise<void> {
  const listed = Array.from(host.querySelectorAll('button')).some(
    (button) => button.textContent?.trim() === sourceTitle && isShown(button),
  );
  if (!listed) await openSources(host);
  shownButtonWithText(host, sourceTitle).click();
  await settle();
}

function itemRow(host: ParentNode, itemId: string): HTMLButtonElement {
  const row =
    host.querySelector<HTMLButtonElement>(`.lightink-library-item[data-item-id="${itemId}"]`) ??
    host.querySelector<HTMLButtonElement>(`[data-item-id="${itemId}"]`);
  if (!(row instanceof HTMLButtonElement)) throw new Error(`item not found: ${itemId}`);
  return row;
}

function itemCard(host: ParentNode, itemId: string): HTMLElement {
  const shell = host.querySelector<HTMLElement>(
    `.lightink-library-item-shell[data-item-id="${itemId}"]`,
  );
  return shell ?? itemRow(host, itemId);
}

// R1：默认种「已引导」标记稳定既有用例（书架首渲不再弹引导）；
// 引导专属用例在自身内显式清除。
beforeEach(() => {
  window.localStorage.setItem(ONBOARDING_DONE_KEY, '1');
  window.localStorage.removeItem('lightink.settings.lastSection');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-android');
  document.documentElement.removeAttribute('data-touch-primary');
  document.documentElement.removeAttribute('data-keyboard');
  document.documentElement.style.removeProperty('--lightink-keyboard-inset');
  delete document.documentElement.dataset.readerProgressBar;
  window.localStorage.removeItem(CONTINUE_LAST_OPENED_KEY);
  window.localStorage.removeItem(CONTINUE_DISMISS_KEY);
  window.localStorage.removeItem(ONBOARDING_DONE_KEY);
});

describe('LibraryView my-books home', () => {
  it('renders a recognizable cover wall that distinguishes unread and in-progress books', async () => {
    const unread = localItem({
      coverUrl: 'https://covers.example/novel.jpg',
    });
    const comic = comicItem();
    const getProgress = vi.fn((item: LibraryProgressQuery) =>
      item.id === comic.id
        ? { status: 'in-progress' as const, unit: 'page' as const, index: 12, ratio: 0, percent: 37 }
        : { status: 'not-started' as const },
    );
    const base = dependencies();
    const deps = dependencies({
      getProgress,
      library: { ...base.library, listItems: vi.fn(async () => [unread, comic]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(navItemActive(navButton(host, '全部'))).toBe(true);
    const unreadRow = itemRow(host, unread.id);
    const comicRow = itemRow(host, comic.id);
    expect(unreadRow.textContent).toContain('本地小说');
    expect(comicRow.textContent).toContain('本地漫画');
    expect(unreadRow.querySelector<HTMLImageElement>('.lightink-library-cover img')?.src).toContain(
      'covers.example/novel.jpg',
    );
    expect(comicRow.querySelector<HTMLImageElement>('.lightink-library-cover img')?.src).toContain(
      'covers.example/comic.jpg',
    );
    expect(unreadRow.dataset.progressStatus).toBe('not-started');
    expect(unreadRow.textContent).toContain('未开始');
    expect(unreadRow.textContent).not.toContain('0%');
    expect(comicRow.dataset.progressStatus).toBe('in-progress');
    expect(comicRow.dataset.progressFill).toBe('37');
    expect(comicRow.style.getPropertyValue('--lightink-library-progress-fill')).toBe('37%');
    expect(unreadRow.dataset.progressFill).toBeUndefined();
    expect(comicRow.textContent).toContain('第 12 页');
    expect(comicRow.textContent).not.toContain('已读 37%');
    expect(isShown(host.querySelector('.lightink-library-detail'))).toBe(false);
    view.destroy();
  });

  it('typesets a title-keyed jacket for books without artwork instead of one grey letter', async () => {
    const bare = localItem({ id: 'local:/books/bare.epub', title: '围城', authors: ['钱钟书'] });
    const nameless = localItem({ id: 'local:/books/nameless.txt', title: '', authors: [] });
    const base = dependencies();
    const deps = dependencies({
      library: { ...base.library, listItems: vi.fn(async () => [bare, nameless]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const cover = itemRow(host, bare.id).querySelector<HTMLElement>('.lightink-library-cover')!;
    expect(cover.classList.contains('lightink-library-cover--jacket')).toBe(true);
    expect(cover.querySelector('img')).toBeNull();
    const hue = Number(cover.style.getPropertyValue('--lightink-library-jacket-hue'));
    expect(hue).toBe(jacketHue('围城'));
    expect(hue).toBeGreaterThanOrEqual(0);
    expect(hue).toBeLessThan(360);
    expect(cover.dataset.jacketMotif).toBe(jacketMotif('围城'));
    expect(cover.querySelector('.lightink-library-cover-jacket-title')?.textContent).toBe('围城');
    expect(cover.querySelector('.lightink-library-cover-jacket-author')?.textContent).toBe('钱钟书');
    expect(itemRow(host, bare.id).textContent).toContain('围城');
    expect(itemRow(host, bare.id).querySelector('.lightink-library-item-text')?.textContent).not.toContain(
      '钱钟书',
    );

    const blank = itemRow(host, nameless.id).querySelector<HTMLElement>('.lightink-library-cover')!;
    expect(blank.querySelector('.lightink-library-cover-jacket-title')?.textContent).toBe('?');
    expect(blank.querySelector('.lightink-library-cover-jacket-author')).toBeNull();

    // Same title, same hue; different titles spread out rather than clustering.
    expect(jacketHue('围城')).toBe(jacketHue('围城'));
    expect(jacketHue('围城')).not.toBe(jacketHue('围城2'));

    // All eight palettes have offline art, legible ink and a paper fallback.
    const css = readFileSync(resolve(process.cwd(), 'src/library/library.css'), 'utf-8');
    const jackets = Array.from(css.matchAll(
      /data-jacket-palette='([0-7])'\]\s*\{[^}]*?--jacket-art: url\('\.\/art\/(jacket-[a-z]+\.webp)'\);[^}]*?--jacket-paper: #[a-f0-9]+;[^}]*?--jacket-ink: #[a-f0-9]+;/g,
    ));
    expect(new Set(jackets.map((entry) => entry[1])).size).toBe(8);
    expect(new Set(jackets.map((entry) => entry[2])).size).toBe(8);
    for (const jacket of jackets) {
      const art = readFileSync(resolve(process.cwd(), 'src/library/art', jacket[2]!));
      expect(art.toString('ascii', 8, 12)).toBe('WEBP');
    }
    expect(css).toContain('content: attr(data-cover-label)');
    expect(css).toMatch(/@container jacket \(max-width: 100px\)/);
    // Continue-strip thumbnail must not inherit the wall's min-width (it used to stretch to 160px).
    expect(css).toMatch(
      /\.lightink-library-continue \.lightink-library-cover\s*\{[^}]*min-width:\s*0/,
    );
    view.destroy();
  });

  it('uses the saved chapter heading consistently when it differs from the spine index', async () => {
    const book = localItem();
    const getProgress = vi.fn((item: LibraryProgressQuery) =>
      item.id === book.id
        ? {
            status: 'in-progress' as const,
            unit: 'chapter' as const,
            index: 8,
            ratio: 0.5,
            percent: 79,
            title: '第 27 章',
            updatedAt: 100,
          }
        : { status: 'not-started' as const },
    );
    const base = dependencies();
    const deps = dependencies({
      getProgress,
      library: { ...base.library, listItems: vi.fn(async () => [book]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const row = itemRow(host, book.id);
    expect(row.textContent).toContain('第 27 章');
    expect(row.textContent).not.toContain('第 9 章');
    expect(host.querySelector<HTMLElement>('.lightink-library-shelf-head')!.hidden).toBe(true);
    host.querySelector<HTMLButtonElement>('.lightink-library-continue-details')!.click();
    await settle();
    expect(host.querySelector('.lightink-library-detail')!.textContent).toContain('第 27 章');
    host.querySelector<HTMLButtonElement>('.lightink-library-detail-close')!.click();
    expect(document.activeElement).toBe(host.querySelector('.lightink-library-continue-open'));
    host.querySelector<HTMLButtonElement>('.lightink-library-continue-dismiss')!.click();
    expect(itemRow(host, book.id).textContent).toContain('第 27 章');
    expect(document.activeElement).toBe(itemRow(host, book.id));
    view.destroy();
  });

  it('keeps search behind a modal detail sheet until it closes or returns to a side pane', async () => {
    vi.stubGlobal('innerWidth', 1280);
    const book = localItem();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies({
      library: { ...dependencies().library, listItems: async () => [book] },
    }));
    try {
      await view.show();
      await openItemMenu(host, book.id);
      contextMenuItem('作品详情').click();
      await settle();
      expect(view.focusSearch()).toBe(true);
      const home = host.querySelector<HTMLElement>('.lightink-library-home')!;
      const close = host.querySelector<HTMLButtonElement>('.lightink-library-detail-close')!;
      const resize = (width: number): void => {
        vi.stubGlobal('innerWidth', width);
        window.dispatchEvent(new Event('resize'));
      };
      resize(640);
      expect(home.inert).toBe(true);
      expect(view.focusSearch()).toBe(false);
      close.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }));
      expect(document.activeElement).toBe(close);
      resize(1280);
      expect(home.inert).toBe(false);
      expect(view.focusSearch()).toBe(true);
      resize(640);
      close.click();
      expect(home.inert).toBe(false);
      expect(document.activeElement).toBe(itemRow(host, book.id));
      expect(view.focusSearch()).toBe(true);
    } finally {
      view.destroy();
    }
  });

  it('prefers a real page over title for a comic and ignores duplicate opens', async () => {
    const book = comicItem();
    const deps = dependencies({
      getProgress: () => ({
        status: 'in-progress', unit: 'page', index: 12, ratio: 0, updatedAt: 100,
        title: 'Chapter 6',
      }),
      library: { ...dependencies().library, listItems: async () => [book] },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    try {
      await view.show();
      host.querySelector<HTMLButtonElement>('.lightink-library-continue-details')!.click();
      await settle();
      expect(host.querySelector('.lightink-library-detail-progress')?.textContent).toContain('第 12 页');
      expect(host.querySelector('.lightink-library-detail-progress')?.textContent).not.toContain('Chapter 6');
      expect(host.querySelector('.lightink-library-continue-percent')).toBeNull();
      host.querySelector<HTMLButtonElement>('.lightink-library-detail-close')!.click();
      const open = itemRow(host, book.id);
      open.click();
      open.click();
      await settle();
      expect(deps.onOpen).toHaveBeenCalledTimes(1);
    } finally {
      view.destroy();
    }
  });

  it('omits the dashed import tile on a non-empty local cover wall and imports via the header button', async () => {
    const book = localItem();
    const imported = localItem({
      id: 'local:/books/new.epub',
      title: '新导入的书',
      localPath: '/books/new.epub',
    });
    let items = [book];
    const onImportLocal = vi.fn(async () => imported);
    const base = dependencies();
    const deps = dependencies({
      onImportLocal,
      library: {
        ...base.library,
        listItems: vi.fn(async () => items),
      },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const tiles = Array.from(host.querySelectorAll('.lightink-library-item'));
    expect(host.querySelector('.lightink-library-item--import')).toBeNull();
    expect(tiles).toHaveLength(1);
    expect((tiles[0] as HTMLElement | undefined)?.dataset.itemId).toBe(book.id);

    const headerImport = host.querySelector<HTMLButtonElement>('.lightink-library-header-import');
    expect(headerImport).not.toBeNull();
    expect(headerImport?.getAttribute('aria-label')).toBe('导入本地书籍');
    expect(headerImport?.title).toBe('导入本地书籍');

    items = [book, imported];
    headerImport!.click();
    await settle();
    expect(onImportLocal).toHaveBeenCalledTimes(1);
    expect(itemRow(host, imported.id).textContent).toContain('新导入的书');
    expect(host.querySelector('.lightink-library-item--import')).toBeNull();
    view.destroy();
  });

  it('shows only the empty guide on an empty shelf and hides it while searching or browsing a catalog', async () => {
    const onImportLocal = vi.fn(async () => null);
    const base = dependencies();
    const deps = dependencies({
      onImportLocal,
      library: { ...base.library, listItems: vi.fn(async () => []) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(host.querySelector('.lightink-library-item--import')).toBeNull();
    expect(host.querySelector('.lightink-library-empty')).toBeNull();
    expect(isShown(host.querySelector('.lightink-library-home-empty'))).toBe(true);

    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    input.value = '河山';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(host.querySelector('.lightink-library-item--import')).toBeNull();
    expect(host.querySelector('.lightink-library-home-empty')).toBeNull();

    shownControl(host, '清除').click();
    await settle();
    expect(host.querySelector('.lightink-library-item--import')).toBeNull();
    expect(isShown(host.querySelector('.lightink-library-home-empty'))).toBe(true);

    await openCatalog(host);
    expect(host.querySelector('.lightink-library-item--import')).toBeNull();
    expect(host.querySelector('.lightink-library-home-empty')).toBeNull();
    expect(itemRow(host, 'item-1').textContent).toContain('远程漫画');
    view.destroy();
  });

  it('shows a retryable error instead of the empty guide when listing sources or items fails', async () => {
    const base = dependencies();
    const book = localItem();
    let sourceCalls = 0;
    let itemCalls = 0;
    const deps = dependencies({
      opds: {
        ...base.opds,
        listSources: vi.fn(async () => {
          sourceCalls += 1;
          if (sourceCalls === 1) throw new Error('error sending request');
          return [source];
        }),
      },
      library: {
        ...base.library,
        listItems: vi.fn(async () => {
          itemCalls += 1;
          if (itemCalls === 1) throw new Error('IPC plugin not found');
          return [book];
        }),
      },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(host.querySelector('.lightink-library-home-empty')).toBeNull();
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);
    expect(host.textContent).toContain('无法打开书源列表。');
    expect(host.textContent).not.toContain('无法打开书库。');
    expect(host.textContent).not.toContain('无法连接此书库源。');
    expect(host.textContent).not.toContain('书库还是空的');
    shownButtonWithText(host, '重试').click();
    await settle();

    expect(itemCalls).toBe(1);
    expect(host.querySelector('.lightink-library-home-empty')).toBeNull();
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);
    expect(host.textContent).toContain('IPC plugin not found');
    shownButtonWithText(host, '重试').click();
    await settle();

    expect(itemRow(host, book.id)).toBeTruthy();
    expect(host.querySelector('.lightink-library-home-empty')).toBeNull();
    expect(host.textContent).not.toContain('IPC plugin not found');
    view.destroy();
  });

  it('hides continue reading and the empty guide when a later shelf reload fails', async () => {
    const book = localItem({ title: '续读小说' });
    let fail = false;
    const base = dependencies();
    const deps = dependencies({
      getProgress: () => ({
        status: 'in-progress' as const,
        unit: 'chapter' as const,
        index: 1,
        ratio: 0.2,
        updatedAt: 10,
      }),
      library: {
        ...base.library,
        listItems: vi.fn(async () => {
          if (fail) throw new Error('IPC plugin not found');
          return [book];
        }),
      },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(true);
    fail = true;
    await view.refresh();
    expect(host.querySelector('.lightink-library-home-empty')).toBeNull();
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);
    expect(host.textContent).toContain('IPC plugin not found');
    expect(host.querySelector(`[data-item-id="${book.id}"]`)).toBeNull();

    fail = false;
    shownButtonWithText(host, '重试').click();
    await settle();
    expect(itemRow(host, book.id)).toBeTruthy();
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(true);
    expect(host.textContent).not.toContain('IPC plugin not found');
    view.destroy();
  });

  it('keeps the shelf filter, group, tag, and search when show() runs again', async () => {
    const novel = localItem({
      id: 'local:/books/novel.epub',
      title: '续读小说',
      authors: ['甲作者'],
      localPath: '/books/novel.epub',
    });
    const other = localItem({
      id: 'local:/books/other.epub',
      title: '河山记',
      authors: ['乙作者'],
      localPath: '/books/other.epub',
    });
    const getProgress = vi.fn((item: LibraryProgressQuery) =>
      item.id === novel.id
        ? {
            status: 'in-progress' as const,
            unit: 'chapter' as const,
            index: 1,
            ratio: 0.2,
            updatedAt: 50,
          }
        : { status: 'not-started' as const },
    );
    const { deps, library } = collectionDependencies({ items: [novel, other], getProgress });
    const created = await library.createGroup!('夏日书单');
    await library.setGroupMember!(created.id, novel.id, true);
    const tagStore = createTagStore();
    const tag = await tagStore.createTag('长篇');
    await tagStore.setItemTags(novel.id, [tag.id]);
    deps.library.listTags = vi.fn(() => tagStore.listTags());
    deps.library.listTagMemberships = vi.fn(() => tagStore.listTagMemberships());
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(navItemActive(groupButton(host, '全部'))).toBe(true);
    expect(wallHeading(host).hidden).toBe(true);
    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    expect(input.value).toBe('');
    expect(itemRow(host, novel.id)).toBeTruthy();
    expect(itemRow(host, other.id)).toBeTruthy();

    groupButton(host, '在读').click();
    await settle();
    view.hide();
    await view.show();
    expect(groupButton(host, '在读').classList.contains('is-active')).toBe(true);
    expect(input.value).toBe('');
    expect(itemRow(host, novel.id)).toBeTruthy();
    expect(host.querySelector(`[data-item-id="${other.id}"]`)).toBeNull();
    expect(wallHeading(host).textContent).toBe('在读 · 1');
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);

    collectionButton(host, '夏日书单').click();
    await settle();
    tagNavButton(host, '长篇').click();
    await settle();
    input.value = '续读';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(wallHeading(host).textContent).toBe('夏日书单 · 长篇 · 续读 · 1');

    view.hide();
    await view.show();
    expect(input.value).toBe('续读');
    expect(collectionButton(host, '夏日书单').classList.contains('is-active')).toBe(true);
    expect(tagNavButton(host, '长篇').classList.contains('is-active')).toBe(true);
    expect(groupButton(host, '全部').classList.contains('is-active')).toBe(false);
    expect(wallHeading(host).textContent).toBe('夏日书单 · 长篇 · 续读 · 1');
    expect(itemRow(host, novel.id)).toBeTruthy();
    expect(host.querySelector(`[data-item-id="${other.id}"]`)).toBeNull();
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);
    view.destroy();
  });

  it('filters titles and authors, and keeps that intersection after a full reload', async () => {
    const novel = localItem({ title: '续读小说', authors: ['甲作者'] });
    const other = localItem({
      id: 'local:/books/other.epub',
      title: '河山记',
      authors: ['乙作者'],
      localPath: '/books/other.epub',
    });
    const books = [novel, other];
    const base = dependencies();
    const deps = dependencies({
      library: { ...base.library, listItems: vi.fn(async () => books) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    input.value = '乙作者';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(host.querySelector(`[data-item-id="${novel.id}"]`)).toBeNull();
    expect(itemRow(host, other.id)).toBeTruthy();
    expect(wallHeading(host).textContent).toBe('乙作者 · 1');
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);

    books.push(
      localItem({
        id: 'local:/books/third.epub',
        title: '乙作者新作',
        authors: ['丙'],
        localPath: '/books/third.epub',
      }),
    );
    await view.refresh();
    expect(host.querySelector(`[data-item-id="${novel.id}"]`)).toBeNull();
    expect(itemRow(host, other.id)).toBeTruthy();
    expect(itemRow(host, 'local:/books/third.epub')).toBeTruthy();
    expect(wallHeading(host).textContent).toBe('乙作者 · 2');
    expect(input.value).toBe('乙作者');
    view.destroy();
  });

  it('keeps a smart group that still has books when search hits none of them', async () => {
    const epub = localItem({
      id: 'local:/books/novel.epub',
      title: '续读小说',
      extension: 'epub',
      localPath: '/books/novel.epub',
    });
    const otherEpub = localItem({
      id: 'local:/books/other.epub',
      title: '另一本',
      extension: 'epub',
      localPath: '/books/other.epub',
    });
    const pdf = localItem({
      id: 'local:/books/hill.pdf',
      title: '河山记',
      extension: 'pdf',
      localPath: '/books/hill.pdf',
    });
    const base = dependencies();
    const deps = dependencies({
      library: { ...base.library, listItems: vi.fn(async () => [epub, otherEpub, pdf]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expandSmartGroupTypes(host);
    smartGroupButton(host, 'EPUB').click();
    await settle();
    expect(wallHeading(host).textContent).toBe('EPUB · 2');
    expect(host.querySelector(`[data-item-id="${pdf.id}"]`)).toBeNull();

    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    input.value = '河山';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(smartGroupButton(host, 'EPUB').classList.contains('is-active')).toBe(true);
    expect(wallHeading(host).textContent).toBe('EPUB · 河山 · 0');
    const emptyState = host.querySelector('.lightink-library-empty')!;
    expect(emptyState.querySelector('.lightink-empty-title')?.textContent).toBe('没有匹配的作品');
    expect(emptyState.querySelector('.lightink-empty-icon svg')).not.toBeNull();
    expect(emptyState.querySelector('.lightink-empty-action')?.textContent).toBe('清除搜索');
    expect(host.querySelector(`[data-item-id="${pdf.id}"]`)).toBeNull();
    expect(host.querySelector(`[data-item-id="${epub.id}"]`)).toBeNull();
    expect(host.querySelector(`[data-item-id="${otherEpub.id}"]`)).toBeNull();

    await view.refresh();
    expect(input.value).toBe('河山');
    expect(smartGroupButton(host, 'EPUB').classList.contains('is-active')).toBe(true);
    expect(wallHeading(host).textContent).toBe('EPUB · 河山 · 0');
    expect(host.querySelector(`[data-item-id="${pdf.id}"]`)).toBeNull();

    input.value = '另一';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(wallHeading(host).textContent).toBe('EPUB · 另一 · 1');
    expect(itemRow(host, otherEpub.id)).toBeTruthy();
    expect(host.querySelector(`[data-item-id="${pdf.id}"]`)).toBeNull();
    expect(host.querySelector(`[data-item-id="${epub.id}"]`)).toBeNull();
    view.destroy();
  });

  it('keeps a selected smart group when a catalog is opened and the shelf is shown again', async () => {
    const epub = localItem({
      id: 'local:/books/novel.epub',
      title: '续读小说',
      extension: 'epub',
      localPath: '/books/novel.epub',
    });
    const pdf = localItem({
      id: 'local:/books/hill.pdf',
      title: '河山记',
      extension: 'pdf',
      localPath: '/books/hill.pdf',
    });
    const base = dependencies();
    const deps = dependencies({
      library: { ...base.library, listItems: vi.fn(async () => [epub, pdf]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expandSmartGroupTypes(host);
    smartGroupButton(host, 'EPUB').click();
    await settle();
    expect(smartGroupButton(host, 'EPUB').classList.contains('is-active')).toBe(true);
    expect(wallHeading(host).textContent).toBe('EPUB · 1');
    expect(itemRow(host, epub.id)).toBeTruthy();
    expect(host.querySelector(`[data-item-id="${pdf.id}"]`)).toBeNull();

    await openCatalog(host);
    expect(itemRow(host, 'item-1').textContent).toContain('远程漫画');

    backToShelfControl(host).click();
    await waitForShown(
      () => libraryRoot(host).dataset.libraryNav === 'shelf',
      'catalog did not return to the shelf',
    );
    expandSmartGroupTypes(host);
    expect(smartGroupButton(host, 'EPUB').classList.contains('is-active')).toBe(true);
    expect(wallHeading(host).textContent).toBe('EPUB · 1');
    expect(itemRow(host, epub.id)).toBeTruthy();
    expect(host.querySelector(`[data-item-id="${pdf.id}"]`)).toBeNull();
    expect(host.querySelector('[data-item-id="item-1"]')).toBeNull();
    view.destroy();
  });

  it('keeps manage content, close, and detail off the first screen while nav entries stay reachable', async () => {
    const deps = dependencies();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(navItemActive(navButton(host, '全部'))).toBe(true);
    expect(isShown(host.querySelector('.lightink-library-cache-summary'))).toBe(false);
    expect(isShown(host.querySelector('.lightink-library-detail'))).toBe(false);
    expect(isShown(host.querySelector('[aria-label="关闭书库"]'))).toBe(false);
    // 管理内容（导入等）在选中管理导航项前不呈现
    expect(
      Array.from(host.querySelectorAll('button')).some(
        (button) => button.textContent === '导入本地书籍' && isShown(button),
      ),
    ).toBe(false);
    // 管理导航项在首屏导航内可达
    const manageEntry =
      host.querySelector('.lightink-library-manage-entry') ??
      Array.from(host.querySelectorAll('button')).find(
        (button) => button.textContent?.trim() === '管理' && isShown(button),
      );
    expect(manageEntry instanceof HTMLElement && isShown(manageEntry)).toBe(true);
    // 书库区的分组树随首屏导航可见
    expect(isShown(host.querySelector('.lightink-library-groups'))).toBe(true);
    expect(host.querySelector('.lightink-library-search')).not.toBeNull();
    const shelfTitle = host.querySelector<HTMLHeadingElement>('.lightink-library-header h1');
    expect(shelfTitle?.hidden).toBe(true);
    expect(shelfTitle?.textContent ?? '').not.toContain('我的书');
    expect(host.querySelector('.lightink-library-brand')?.textContent).toBe('轻墨');
    expect(host.querySelector('.lightink-library-header')?.hasAttribute('data-tauri-drag-region')).toBe(
      true,
    );
    expect(host.querySelector('.lightink-library-brand')?.hasAttribute('data-tauri-drag-region')).toBe(
      true,
    );
    expect(
      host.querySelector('.lightink-library-header-main')?.hasAttribute('data-tauri-drag-region'),
    ).toBe(true);
    expect(host.querySelector('.lightink-library-search')?.hasAttribute('data-tauri-drag-region')).toBe(
      false,
    );
    view.destroy();
  });

  it('filters the cover wall as the user types and can clear the query', async () => {
    const novel = localItem({ title: '续读小说' });
    const other = localItem({
      id: 'local:/books/other.epub',
      title: '河山记',
      localPath: '/books/other.epub',
    });
    const deps = dependencies({
      library: { ...dependencies().library, listItems: vi.fn(async () => [novel, other]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    input.value = '河山';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(host.querySelector(`[data-item-id="${novel.id}"]`)).toBeNull();
    expect(itemRow(host, other.id)).toBeTruthy();
    expect(wallHeading(host).textContent).toBe('河山 · 1');
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);
    expect(host.querySelector<HTMLButtonElement>('.lightink-library-search-clear')?.hidden).toBe(
      false,
    );

    shownControl(host, '清除').click();
    await settle();
    expect(input.value).toBe('');
    expect(wallHeading(host).hidden).toBe(true);
    expect(wallHeading(host).textContent).toBe('');
    expect(itemRow(host, novel.id)).toBeTruthy();
    expect(itemRow(host, other.id)).toBeTruthy();
    expect(host.querySelector<HTMLButtonElement>('.lightink-library-search-clear')?.hidden).toBe(
      true,
    );
    view.destroy();
  });

  it('hides continue reading while a shelf search is in flight and drops stale hits', async () => {
    const novel = localItem({ title: '续读小说' });
    const hill = localItem({
      id: 'local:/books/hill.epub',
      title: '河山记',
      localPath: '/books/hill.epub',
    });
    const river = localItem({
      id: 'local:/books/river.epub',
      title: '河图',
      localPath: '/books/river.epub',
    });
    const comic = comicItem({ title: '河漫画' });
    const shelf = [novel, hill, river, comic];
    let releaseNarrow: (items: LibraryItem[]) => void = () => {};
    const listItems = vi
      .fn()
      .mockResolvedValueOnce(shelf)
      .mockImplementationOnce(
        () =>
          new Promise<LibraryItem[]>((resolve) => {
            releaseNarrow = resolve;
          }),
      )
      .mockResolvedValue(shelf);
    const base = dependencies();
    const deps = dependencies({
      getProgress: (item) =>
        item.id === novel.id
          ? {
              status: 'in-progress' as const,
              unit: 'chapter' as const,
              index: 2,
              ratio: 0.2,
              updatedAt: 20,
            }
          : { status: 'not-started' as const },
      library: { ...base.library, listItems },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(true);
    expect(host.querySelector('.lightink-library-continue')?.textContent).toContain('续读小说');

    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    input.value = '河山';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);
    expect(host.querySelector('.lightink-library-status')?.textContent).toContain('正在搜索…');
    expect(host.querySelector(`[data-item-id="${novel.id}"]`)).toBeNull();
    expect(host.querySelector(`[data-item-id="${hill.id}"]`)).toBeNull();
    expect(host.querySelector('.lightink-library-empty')).toBeNull();

    input.value = '河';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    groupButton(host, '漫画').click();
    await settle();
    expect(host.querySelector('.lightink-library-status')?.textContent ?? '').not.toContain('正在搜索');
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);
    expect(itemRow(host, comic.id).textContent).toContain('河漫画');
    expect(host.querySelector(`[data-item-id="${hill.id}"]`)).toBeNull();
    expect(host.querySelector(`[data-item-id="${river.id}"]`)).toBeNull();
    expect(host.querySelector(`[data-item-id="${novel.id}"]`)).toBeNull();
    expect(wallHeading(host).textContent).toBe('漫画 · 河 · 1');

    releaseNarrow([hill]);
    await settle();
    expect(itemRow(host, comic.id).textContent).toContain('河漫画');
    expect(host.querySelector(`[data-item-id="${hill.id}"]`)).toBeNull();
    expect(wallHeading(host).textContent).toBe('漫画 · 河 · 1');
    expect(host.querySelector('.lightink-library-empty')).toBeNull();
    expect(host.textContent).not.toContain('正在搜索');

    input.value = '续读';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    const emptyState = host.querySelector('.lightink-library-empty')!;
    expect(emptyState.querySelector('.lightink-empty-title')?.textContent).toBe('没有匹配的作品');
    expect(emptyState.querySelector('.lightink-empty-icon svg')).not.toBeNull();
    expect(emptyState.querySelector('.lightink-empty-action')?.textContent).toBe('清除搜索');
    expect(host.querySelector(`[data-item-id="${novel.id}"]`)).toBeNull();
    expect(host.querySelector(`[data-item-id="${comic.id}"]`)).toBeNull();
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);
    expect(wallHeading(host).textContent).toBe('漫画 · 续读 · 0');
    view.destroy();
  });

  it('drops the previous wall count while a shelf search is still waiting for items', async () => {
    const novel = localItem({ title: '续读小说' });
    const comic = comicItem({ title: '河漫画' });
    const shelf = [novel, comic];
    let releaseSearch: (items: LibraryItem[]) => void = () => {};
    const listItems = vi
      .fn()
      .mockResolvedValueOnce(shelf)
      .mockImplementationOnce(
        () =>
          new Promise<LibraryItem[]>((resolve) => {
            releaseSearch = resolve;
          }),
      );
    const deps = dependencies({
      library: { ...dependencies().library, listItems },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    groupButton(host, '漫画').click();
    await settle();
    expect(wallHeading(host).textContent).toBe('漫画 · 1');
    expect(wallHeading(host).dataset.wallCount).toBe('1');

    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    input.value = '河';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(host.querySelector('.lightink-library-status')?.textContent).toContain('正在搜索…');
    expect(wallHeading(host).dataset.wallCount).toBeUndefined();
    expect(wallHeading(host).textContent).toBe('漫画 · 河');
    expect(host.querySelector('.lightink-library-empty')).toBeNull();
    expect(host.querySelector(`[data-item-id="${comic.id}"]`)).toBeNull();

    releaseSearch(shelf);
    await settle();
    expect(wallHeading(host).textContent).toBe('漫画 · 河 · 1');
    expect(wallHeading(host).dataset.wallCount).toBe('1');
    expect(itemRow(host, comic.id).textContent).toContain('河漫画');
    expect(host.querySelector(`[data-item-id="${novel.id}"]`)).toBeNull();
    view.destroy();
  });

  it('shows continue reading or loading after clearing an in-flight shelf search', async () => {
    const novel = localItem({ title: '续读小说' });
    const hill = localItem({
      id: 'local:/books/hill.epub',
      title: '河山记',
      localPath: '/books/hill.epub',
    });
    const shelf = [novel, hill];
    let releaseSearch: (items: LibraryItem[]) => void = () => {};
    let releaseReload: (items: LibraryItem[]) => void = () => {};
    const listItems = vi
      .fn()
      .mockResolvedValueOnce(shelf)
      .mockImplementationOnce(
        () =>
          new Promise<LibraryItem[]>((resolve) => {
            releaseSearch = resolve;
          }),
      )
      .mockImplementation(
        () =>
          new Promise<LibraryItem[]>((resolve) => {
            releaseReload = resolve;
          }),
      );
    const base = dependencies();
    const deps = dependencies({
      getProgress: (item) =>
        item.id === novel.id
          ? {
              status: 'in-progress' as const,
              unit: 'chapter' as const,
              index: 2,
              ratio: 0.2,
              updatedAt: 20,
            }
          : { status: 'not-started' as const },
      library: { ...base.library, listItems },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(true);
    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    input.value = '河山';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(host.querySelector('.lightink-library-status')?.textContent).toContain('正在搜索…');
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);

    const expectContinueOrLoading = (): void => {
      const statusText = host.querySelector('.lightink-library-status')?.textContent ?? '';
      expect(statusText).not.toContain('正在搜索');
      const continueEl = host.querySelector('.lightink-library-continue');
      const continueShown = isShown(continueEl);
      const loading = statusText.includes('正在加载');
      if (host.querySelector(`[data-item-id="${novel.id}"]`) !== null) {
        expect(continueShown || loading).toBe(true);
        if (continueShown) expect(continueEl?.textContent).toContain('续读小说');
        expect(itemRow(host, hill.id)).toBeTruthy();
        return;
      }
      expect(loading).toBe(true);
      expect(host.querySelector('.lightink-library-empty')).toBeNull();
    };

    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expectContinueOrLoading();

    releaseSearch([hill]);
    await settle();
    expectContinueOrLoading();

    releaseReload(shelf);
    await settle();
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(true);
    expect(host.querySelector('.lightink-library-continue')?.textContent).toContain('续读小说');
    expect(host.querySelector('.lightink-library-status')?.textContent ?? '').not.toContain('正在搜索');
    expect(host.textContent).not.toContain('正在加载');
    view.destroy();
  });

  it('retries a failed shelf search without keeping continue reading or a stale failure', async () => {
    const novel = localItem({ title: '续读小说' });
    const hill = localItem({
      id: 'local:/books/hill.epub',
      title: '河山记',
      localPath: '/books/hill.epub',
    });
    const river = localItem({
      id: 'local:/books/river.epub',
      title: '河图',
      localPath: '/books/river.epub',
    });
    const shelf = [novel, hill, river];
    let rejectStale: (error: unknown) => void = () => {};
    let fail = false;
    const listItems = vi.fn(() => {
      if (fail) return Promise.reject(new Error('IPC plugin not found'));
      return Promise.resolve(shelf);
    });
    const base = dependencies();
    const deps = dependencies({
      getProgress: (item) =>
        item.id === novel.id
          ? {
              status: 'in-progress' as const,
              unit: 'chapter' as const,
              index: 2,
              ratio: 0.2,
              updatedAt: 20,
            }
          : { status: 'not-started' as const },
      library: { ...base.library, listItems },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(true);
    fail = true;
    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    input.value = '河山';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();

    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);
    expect(host.querySelector('.lightink-library-continue')?.textContent ?? '').not.toContain('续读小说');
    expect(host.textContent).toContain('IPC plugin not found');
    expect(host.querySelector('.lightink-library-home-empty')).toBeNull();
    expect(host.querySelector('.lightink-library-empty')).toBeNull();
    expect(host.querySelector(`[data-item-id="${novel.id}"]`)).toBeNull();
    expect(host.querySelector(`[data-item-id="${hill.id}"]`)).toBeNull();

    fail = false;
    shownButtonWithText(host, '重试').click();
    await settle();
    expect(itemRow(host, hill.id).textContent).toContain('河山记');
    expect(host.querySelector(`[data-item-id="${novel.id}"]`)).toBeNull();
    expect(host.querySelector(`[data-item-id="${river.id}"]`)).toBeNull();
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);
    expect(host.textContent).not.toContain('IPC plugin not found');
    expect(wallHeading(host).textContent).toBe('河山 · 1');

    listItems.mockImplementationOnce(
      () =>
        new Promise<LibraryItem[]>((_resolve, reject) => {
          rejectStale = reject;
        }),
    );
    input.value = '河';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.value = '河图';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(itemRow(host, river.id).textContent).toContain('河图');
    expect(host.querySelector(`[data-item-id="${hill.id}"]`)).toBeNull();
    expect(wallHeading(host).textContent).toBe('河图 · 1');

    rejectStale(new Error('IPC plugin not found'));
    await settle();
    expect(itemRow(host, river.id).textContent).toContain('河图');
    expect(host.querySelector(`[data-item-id="${hill.id}"]`)).toBeNull();
    expect(host.textContent).not.toContain('IPC plugin not found');
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);
    view.destroy();
  });

  it('does not change the local shelf while an IME composition is unfinished', async () => {
    const novel = localItem({ title: '续读小说' });
    const other = localItem({
      id: 'local:/books/other.epub',
      title: '河山记',
      localPath: '/books/other.epub',
    });
    const deps = dependencies({
      library: { ...dependencies().library, listItems: vi.fn(async () => [novel, other]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    input.dispatchEvent(new CompositionEvent('compositionstart'));
    input.value = 'heshan';
    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'heshan', isComposing: true }));
    await settle();
    expect(itemRow(host, novel.id)).toBeTruthy();
    expect(itemRow(host, other.id)).toBeTruthy();

    input.value = '河山';
    input.dispatchEvent(new CompositionEvent('compositionend', { data: '河山' }));
    await settle();
    expect(host.querySelector(`[data-item-id="${novel.id}"]`)).toBeNull();
    expect(itemRow(host, other.id)).toBeTruthy();
    view.destroy();
  });

  it('keeps the current group and tag filter when a local search is cleared', async () => {
    const novel = localItem({ title: '续读小说' });
    const comic = comicItem({ title: '河山漫画' });
    const { deps, tagStore } = tagDependencies({ items: [novel, comic] });
    const tag = await tagStore.createTag('漫画');
    await tagStore.setItemTags(comic.id, [tag.id]);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    groupButton(host, '漫画').click();
    await settle();
    tagNavButton(host, '漫画').click();
    await settle();
    expect(itemRow(host, comic.id)).toBeTruthy();
    expect(host.querySelector(`[data-item-id="${novel.id}"]`)).toBeNull();
    expect(wallHeading(host).textContent).toBe('漫画 · 漫画 · 1');
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);

    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    input.value = '没有这本书';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(host.querySelector(`[data-item-id="${comic.id}"]`)).toBeNull();
    expect(wallHeading(host).textContent).toBe('漫画 · 漫画 · 没有这本书 · 0');
    const emptyState = host.querySelector('.lightink-library-empty')!;
    expect(emptyState.querySelector('.lightink-empty-title')?.textContent).toBe('没有匹配的作品');
    expect(emptyState.querySelector('.lightink-empty-icon svg')).not.toBeNull();
    expect(emptyState.querySelector('.lightink-empty-action')?.textContent).toBe('清除搜索');

    shownControl(host, '清除').click();
    await settle();
    expect(groupButton(host, '漫画').classList.contains('is-active')).toBe(true);
    expect(tagNavButton(host, '漫画').classList.contains('is-active')).toBe(true);
    expect(wallHeading(host).textContent).toBe('漫画 · 漫画 · 1');
    expect(itemRow(host, comic.id)).toBeTruthy();
    expect(host.querySelector(`[data-item-id="${novel.id}"]`)).toBeNull();
    view.destroy();
  });

  it('clears the shelf search on the first Escape and blurs on the second', async () => {
    const comic = comicItem();
    const deps = dependencies({
      library: { ...dependencies().library, listItems: vi.fn(async () => [comic]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    input.focus();
    input.value = '不存在的书';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(host.querySelector(`[data-item-id="${comic.id}"]`)).toBeNull();

    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    await settle();
    expect(input.value).toBe('');
    expect(itemRow(host, comic.id)).toBeTruthy();

    input.focus();
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    expect(document.activeElement).not.toBe(input);
    view.destroy();
  });

  it('clears the shelf search from the empty-state CTA', async () => {
    const comic = comicItem();
    const deps = dependencies({
      library: { ...dependencies().library, listItems: vi.fn(async () => [comic]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    input.value = '不存在的书';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    const emptyState = host.querySelector('.lightink-library-empty')!;
    expect(emptyState.querySelector('.lightink-empty-title')?.textContent).toBe('没有匹配的作品');
    (emptyState.querySelector<HTMLButtonElement>('.lightink-empty-action'))!.click();
    await settle();
    expect(host.querySelector('.lightink-library-empty')).toBeNull();
    expect(input.value).toBe('');
    expect(itemRow(host, comic.id)).toBeTruthy();
    view.destroy();
  });

  it('explains an empty filter instead of pretending the library has no books', async () => {
    const unread = localItem();
    const deps = dependencies({
      getProgress: () => ({ status: 'not-started' as const }),
      library: { ...dependencies().library, listItems: vi.fn(async () => [unread]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    groupButton(host, '在读').click();
    await settle();
    const filteredEmpty = host.querySelector('.lightink-library-empty')!;
    expect(filteredEmpty.querySelector('.lightink-empty-title')?.textContent).toBe('这一组还没有作品');
    expect(filteredEmpty.querySelector('.lightink-empty-icon svg')).not.toBeNull();
    // 筛选空态给出恢复动作：清除筛选回到全部。
    const clearAction = filteredEmpty.querySelector<HTMLButtonElement>('.lightink-empty-action');
    expect(clearAction?.textContent).toBe('清除筛选');
    expect(
      filteredEmpty.querySelector('.lightink-empty-description')?.textContent,
    ).toBe('换个分组或标签试试，或清除筛选。');
    expect(wallHeading(host).textContent).toBe('在读 · 0');
    expect(host.querySelector(`[data-item-id="${unread.id}"]`)).toBeNull();
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);

    // 点「清除筛选」回到全部并显示作品。
    clearAction!.click();
    await settle();
    expect(wallHeading(host).hidden).toBe(true);
    expect(host.querySelector(`[data-item-id="${unread.id}"]`)).not.toBeNull();
    expect(host.querySelector('.lightink-library-empty')).toBeNull();
    view.destroy();
  });

  it('renders a local data-URL cover on the wall', async () => {
    const cover = localItem({
      title: '河山记',
      coverUrl: 'data:image/png;base64,iVBORw0KGgo=',
    });
    const base = dependencies();
    const deps = dependencies({
      library: { ...base.library, listItems: vi.fn(async () => [cover]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    const image = itemRow(host, cover.id).querySelector<HTMLImageElement>('img')!;
    expect(image.src).toContain('data:image/png');
    expect(image.classList.contains('lightink-library-cover-img')).toBe(true);
    image.dispatchEvent(new Event('load'));
    expect(image.classList.contains('is-loaded')).toBe(true);
    expect(image.closest('.lightink-library-cover')?.querySelector('.lightink-library-cover-motif')).toBeNull();
    image.dispatchEvent(new Event('error'));
    const failed = itemRow(host, cover.id).querySelector<HTMLElement>('.lightink-library-cover')!;
    expect(failed.querySelector('img')).toBeNull();
    expect(failed.classList.contains('lightink-library-cover--jacket')).toBe(true);
    expect(failed.dataset.jacketMotif).toBe(jacketMotif('河山记'));
    expect(failed.querySelector('.lightink-library-cover-jacket-title')?.textContent).toBe('河山记');
    view.destroy();
  });

  it('uses all eight jacket illustrations and avoids repeats across a shelf row', () => {
    const titles = ['风从海上来', '小王子', '星图与潮汐', '迷雾中的旅人', '人类简史', '春日花园'];
    const books = [...titles, ...Array.from({ length: 26 }, (_, i) => '文集' + (i % 9))];
    const art = placeJacketFaces(books).map((face) => jacketPaletteIndex(face.hue));
    for (let i = 0; i < art.length; i += 8) {
      expect(new Set(art.slice(i, i + 8)).size).toBe(8);
    }
    for (let i = 5; i < art.length; i++) {
      expect(new Set(art.slice(i - 5, i + 1)).size).toBe(6);
    }
  });

  it('splits adjacent coverless jackets by hue and uses at least two motifs', async () => {
    // 这四本按书名哈希全部落到 split，且后两本色相相同。
    const titles = ['三体', '三体', '百年孤独', '挪威的森林'] as const;
    expect(titles.map((title) => jacketMotif(title))).toEqual(['split', 'split', 'split', 'split']);
    expect(jacketHue('百年孤独')).toBe(jacketHue('挪威的森林'));
    const placed = placeJacketFaces(titles);
    expect(placeJacketFaces(titles)).toEqual(placed);
    for (let index = 1; index < placed.length; index += 1) {
      expect(placed[index]!.hue).not.toBe(placed[index - 1]!.hue);
    }
    expect(new Set(placed.map((face) => face.motif)).size).toBeGreaterThanOrEqual(2);

    const books = titles.map((title, index) =>
      localItem({
        id: `local:/books/jacket-${index}.epub`,
        title,
        authors: ['作者'],
        localPath: `/books/jacket-${index}.epub`,
        updatedAt: 1_000 - index,
      }),
    );
    const base = dependencies();
    const deps = dependencies({
      library: { ...base.library, listItems: vi.fn(async () => books) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const readCovers = () =>
      titles.map((title, index) => {
        const cover = itemRow(host, books[index]!.id).querySelector<HTMLElement>('.lightink-library-cover')!;
        expect(cover.querySelector('img')).toBeNull();
        expect(cover.querySelector('.lightink-library-cover-jacket-title')?.textContent).toBe(title);
        return cover;
      });
    const covers = readCovers();
    const wallOrder = [
      ...host.querySelectorAll('.lightink-library-cover-wall .lightink-library-item--cover'),
    ].map((row) => row.getAttribute('data-item-id'));
    expect(wallOrder).toEqual(books.map((book) => book.id));
    covers.forEach((cover, index) => {
      expect(Number(cover.style.getPropertyValue('--lightink-library-jacket-hue'))).toBe(placed[index]!.hue);
      expect(cover.dataset.jacketMotif).toBe(placed[index]!.motif);
    });
    const hues = covers.map((cover) => Number(cover.style.getPropertyValue('--lightink-library-jacket-hue')));
    for (let index = 1; index < hues.length; index += 1) {
      expect(hues[index]).not.toBe(hues[index - 1]);
    }
    expect(new Set(covers.map((cover) => cover.dataset.jacketMotif)).size).toBeGreaterThanOrEqual(2);

    view.destroy();
    const again = createLibraryView(host, deps);
    await again.show();
    readCovers().forEach((cover, index) => {
      expect(Number(cover.style.getPropertyValue('--lightink-library-jacket-hue'))).toBe(placed[index]!.hue);
      expect(cover.dataset.jacketMotif).toBe(placed[index]!.motif);
    });
    again.destroy();
  });

  it('reflows later jackets when an earlier cover image fails', async () => {
    const brokenCover = 'data:image/png;base64,iVBORw0KGgo=';
    const titles = ['三体', '三体', '百年孤独', '挪威的森林'] as const;
    const before = placeJacketFaces(titles.slice(1));
    const after = placeJacketFaces(titles);
    expect(before.every((face) => face.motif === 'split')).toBe(true);
    expect(new Set(after.map((face) => face.motif)).size).toBeGreaterThanOrEqual(2);
    expect(after[3]!.motif).not.toBe('split');
    const books = titles.map((title, index) =>
      localItem({
        id: `local:/books/fail-row-${index}.epub`,
        title,
        authors: ['作者'],
        localPath: `/books/fail-row-${index}.epub`,
        updatedAt: 1_000 - index,
        ...(index === 0 ? { coverUrl: brokenCover } : {}),
      }),
    );
    const base = dependencies();
    const deps = dependencies({
      library: { ...base.library, listItems: vi.fn(async () => books) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const coverFor = (index: number) =>
      itemRow(host, books[index]!.id).querySelector<HTMLElement>('.lightink-library-cover')!;
    const picture = coverFor(0);
    expect(picture.querySelector('img')).not.toBeNull();
    expect(picture.querySelector('.lightink-library-cover-motif')).toBeNull();
    expect(picture.classList.contains('lightink-library-cover--jacket')).toBe(false);
    for (let index = 1; index < titles.length; index += 1) {
      const cover = coverFor(index);
      expect(cover.querySelector('img')).toBeNull();
      expect(cover.dataset.jacketMotif).toBe(before[index - 1]!.motif);
      expect(Number(cover.style.getPropertyValue('--lightink-library-jacket-hue'))).toBe(
        before[index - 1]!.hue,
      );
    }

    picture.querySelector('img')!.dispatchEvent(new Event('error'));
    const wallOrder = [
      ...host.querySelectorAll('.lightink-library-cover-wall .lightink-library-item--cover'),
    ].map((row) => row.getAttribute('data-item-id'));
    expect(wallOrder).toEqual(books.map((book) => book.id));
    titles.forEach((title, index) => {
      const cover = coverFor(index);
      expect(cover.querySelector('img')).toBeNull();
      expect(cover.classList.contains('lightink-library-cover--jacket')).toBe(true);
      expect(cover.querySelector('.lightink-library-cover-jacket-title')?.textContent).toBe(title);
      expect(cover.dataset.jacketMotif).toBe(after[index]!.motif);
      expect(Number(cover.style.getPropertyValue('--lightink-library-jacket-hue'))).toBe(after[index]!.hue);
    });
    const hues = titles.map((_, index) =>
      Number(coverFor(index).style.getPropertyValue('--lightink-library-jacket-hue')),
    );
    for (let index = 1; index < hues.length; index += 1) {
      expect(hues[index]).not.toBe(hues[index - 1]);
    }
    view.destroy();
  });

  it('reflows the following jacket when a middle cover image fails onto the same hue', async () => {
    const brokenCover = 'data:image/png;base64,iVBORw0KGgo=';
    const titles = ['百年孤独', '挪威的森林', '挪威的森林'] as const;
    const before = placeJacketFaces([titles[0]!, titles[2]!]);
    const after = placeJacketFaces(titles);
    expect(before[0]!.hue).toBe(jacketHue('百年孤独'));
    expect(before[1]!.hue).toBe((jacketHue('挪威的森林') + 48) % 360);
    expect(after[1]!.hue).toBe(before[1]!.hue);
    expect(after[2]!.hue).not.toBe(after[1]!.hue);
    const books = [
      localItem({
        id: 'local:/books/lonely.epub',
        title: titles[0],
        localPath: '/books/lonely.epub',
        updatedAt: 300,
      }),
      localItem({
        id: 'local:/books/forest-picture.epub',
        title: titles[1],
        localPath: '/books/forest-picture.epub',
        updatedAt: 200,
        coverUrl: brokenCover,
      }),
      localItem({
        id: 'local:/books/forest-plain.epub',
        title: titles[2],
        localPath: '/books/forest-plain.epub',
        updatedAt: 100,
      }),
    ];
    const base = dependencies();
    const deps = dependencies({
      library: { ...base.library, listItems: vi.fn(async () => books) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const coverFor = (index: number) =>
      itemRow(host, books[index]!.id).querySelector<HTMLElement>('.lightink-library-cover')!;
    expect(coverFor(1).querySelector('img')).not.toBeNull();
    expect(coverFor(1).querySelector('.lightink-library-cover-motif')).toBeNull();
    expect(Number(coverFor(0).style.getPropertyValue('--lightink-library-jacket-hue'))).toBe(before[0]!.hue);
    expect(Number(coverFor(2).style.getPropertyValue('--lightink-library-jacket-hue'))).toBe(before[1]!.hue);

    coverFor(1).querySelector('img')!.dispatchEvent(new Event('error'));
    books.forEach((book, index) => {
      const cover = coverFor(index);
      expect(cover.querySelector('img')).toBeNull();
      expect(cover.querySelector('.lightink-library-cover-jacket-title')?.textContent).toBe(book.title);
      expect(Number(cover.style.getPropertyValue('--lightink-library-jacket-hue'))).toBe(after[index]!.hue);
      expect(cover.dataset.jacketMotif).toBe(after[index]!.motif);
    });
    expect(Number(coverFor(1).style.getPropertyValue('--lightink-library-jacket-hue'))).not.toBe(
      Number(coverFor(2).style.getPropertyValue('--lightink-library-jacket-hue')),
    );
    view.destroy();
  });

  it('shows the shelf edit control beside import and AI', async () => {
    const travel = document.createElement('button');
    travel.type = 'button';
    travel.id = 'lightink-enter-editor';
    travel.className = 'lightink-workspace-travel';
    travel.textContent = '编辑';
    const entered = vi.fn();
    travel.addEventListener('click', entered);
    const deps = dependencies({ workspaceTravel: travel });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const actions = host.querySelector('.lightink-library-header-actions');
    const importButton = actions?.querySelector('.lightink-library-header-import');
    const assistant = actions?.querySelector('.lightink-library-header-assistant');
    expect(actions?.contains(travel)).toBe(true);
    expect(host.querySelector('.lightink-library-toolbar')?.contains(travel)).toBe(false);
    expect(travel.classList.contains('lightink-library-edit')).toBe(true);
    expect(isShown(travel)).toBe(true);
    expect(travel.textContent).toBe('编辑');
    const order = Array.from(actions?.children ?? []);
    expect(order.indexOf(importButton as Element)).toBeGreaterThanOrEqual(0);
    expect(order.indexOf(travel)).toBeGreaterThan(order.indexOf(importButton as Element));
    expect(order.indexOf(travel)).toBeGreaterThan(order.indexOf(assistant as Element));
    travel.click();
    expect(entered).toHaveBeenCalledTimes(1);

    const css = readFileSync(resolve(process.cwd(), 'src/library/library.css'), 'utf-8');
    const travelRule = css.match(/\.lightink-library-edit\.lightink-workspace-travel\s*\{([^}]*)\}/);
    expect(travelRule).not.toBeNull();
    expect(travelRule![1]).not.toMatch(/position:\s*absolute/);
    expect(travelRule![1]).not.toMatch(/right:\s*var\(--lightink-library-pad-x\)/);
    expect(css).toMatch(/html\[data-android\] \.lightink-library-edit\.lightink-workspace-travel\s*\{[^}]*display:\s*none/);

    const manageEntry =
      host.querySelector('.lightink-library-manage-entry') ??
      host.querySelector('.lightink-library-cache-entry') ??
      host.querySelector('[data-library-nav-item="cache"]');
    expect(manageEntry instanceof HTMLElement && isShown(manageEntry)).toBe(true);

    await openManage(host);
    shownButtonWithText(host, '导入本地书籍');
    expect(isShown(travel)).toBe(false);
    expect(isShown(host.querySelector('.lightink-library-editor-entry'))).toBe(false);
    view.destroy();
    expect(travel.isConnected).toBe(false);
  });

  it('keeps an English Edit label and does not render it on Android', async () => {
    const travel = document.createElement('button');
    travel.type = 'button';
    travel.id = 'lightink-enter-editor';
    travel.className = 'lightink-workspace-travel';
    travel.textContent = 'Edit';
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies({ workspaceTravel: travel }));
    await view.show();
    expect(isShown(travel)).toBe(true);
    expect(travel.textContent).toBe('Edit');
    view.destroy();

    document.documentElement.setAttribute('data-android', '');
    const androidTravel = document.createElement('button');
    androidTravel.type = 'button';
    androidTravel.id = 'lightink-enter-editor';
    androidTravel.className = 'lightink-workspace-travel';
    androidTravel.textContent = '编辑';
    const androidHost = document.createElement('div');
    document.body.appendChild(androidHost);
    const androidView = createLibraryView(
      androidHost,
      dependencies({ workspaceTravel: androidTravel }),
    );
    await androidView.show();
    expect(isShown(androidTravel)).toBe(false);
    expect(androidHost.querySelector('.lightink-library-header-actions')?.contains(androidTravel)).toBe(
      false,
    );
    androidView.destroy();
  });

  it('shows the home assistant entry on the shelf when wired and hides it elsewhere', async () => {
    const openAssistant = vi.fn();
    const deps = dependencies({ onOpenAssistant: openAssistant });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const entry = host.querySelector<HTMLButtonElement>('.lightink-library-header-assistant');
    expect(entry).toBeInstanceOf(HTMLButtonElement);
    expect(isShown(entry)).toBe(true);
    expect(entry!.title).toBe('AI 助手');
    expect(entry!.getAttribute('aria-label')).toBe('AI 助手');
    entry!.click();
    expect(openAssistant).toHaveBeenCalledTimes(1);

    await openManage(host);
    expect(isShown(entry)).toBe(false);
    view.destroy();
  });

  it('keeps the home assistant entry hidden when the host does not wire it', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies());
    await view.show();
    const entry = host.querySelector<HTMLButtonElement>('.lightink-library-header-assistant');
    expect(entry).toBeInstanceOf(HTMLButtonElement);
    expect(isShown(entry)).toBe(false);
    view.destroy();
  });

  it('shows one recognizable assistant entry under mobile library chrome and reuses its callback', async () => {
    document.documentElement.setAttribute('data-touch-primary', '');
    const openAssistant = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies({ onOpenAssistant: openAssistant }));
    await view.show();

    const entries = host.querySelectorAll<HTMLButtonElement>('.lightink-library-header-assistant');
    expect(entries).toHaveLength(1);
    expect(isShown(entries[0])).toBe(true);
    expect(entries[0].textContent).toContain('AI');
    expect(entries[0].getAttribute('aria-label')).toBe('AI 助手');
    entries[0].click();
    expect(openAssistant).toHaveBeenCalledTimes(1);
    expect(
      host.querySelectorAll('.lightink-library-tabbar [data-library-tab-item]'),
    ).toHaveLength(3);
    view.destroy();
  });

  it('does not render a dead mobile assistant control without a callback', async () => {
    document.documentElement.setAttribute('data-android', '');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies());
    await view.show();
    expect(isShown(host.querySelector('.lightink-library-header-assistant'))).toBe(false);
    view.destroy();
  });

  it('keeps a single desktop-style assistant entry on wide touch viewports', async () => {
    document.documentElement.setAttribute('data-touch-primary', '');
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false })) as unknown as typeof window.matchMedia,
    );
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies({ onOpenAssistant: vi.fn() }));
    await view.show();

    const entries = host.querySelectorAll<HTMLButtonElement>('.lightink-library-header-assistant');
    expect(entries).toHaveLength(1);
    expect(isShown(entries[0])).toBe(true);
    expect(entries[0].textContent).toContain('AI');
    view.destroy();
  });

  it('opens the book source panel from the sources pane when wired', async () => {
    const bookSources = bookSourceClient();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies({ bookSources }));
    await view.show();

    const entry = host.querySelector<HTMLButtonElement>('.lightink-library-book-source-entry');
    expect(entry).toBeInstanceOf(HTMLButtonElement);
    expect(isShown(entry)).toBe(true);
    expect(entry!.title).toBe('书源');
    expect(entry!.getAttribute('aria-label')).toBe('书源');
    entry!.click();
    await settle();

    const overlay = document.querySelector<HTMLElement>(
      '.lightink-library-book-sources:not([hidden])',
    );
    expect(overlay).not.toBeNull();
    expect(overlay?.parentElement).toBe(document.body);
    expect(bookSources.listSources).toHaveBeenCalled();
    expect(overlay?.textContent).toContain('公版示例');

    view.destroy();
    expect(overlay?.isConnected).toBe(false);
  });

  it('focuses the first control of the book source panel and hands Escape focus back to the entry', async () => {
    const bookSources = bookSourceClient();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies({ bookSources }));
    await view.show();

    const entry = host.querySelector<HTMLButtonElement>('.lightink-library-book-source-entry')!;
    entry.focus();
    entry.click();
    await settle();

    const overlay = document.querySelector<HTMLElement>('.lightink-library-book-sources')!;
    expect(overlay.hidden).toBe(false);
    const firstControl = overlay.querySelector<HTMLButtonElement>(
      '.lightink-library-book-sources-toolbar button',
    )!;
    expect(firstControl.textContent).toBe('新建书源');
    expect(document.activeElement).toBe(firstControl);

    // 焦点留在面板外（触发按钮）时 Esc 也能关掉面板，并把焦点还给触发按钮。
    entry.focus();
    entry.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    await settle();
    expect(overlay.hidden).toBe(true);
    expect(document.activeElement).toBe(entry);

    view.destroy();
  });

  it('asks before deleting a book source from the panel rows', async () => {
    const bookSources = bookSourceClient();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies({ bookSources }));
    await view.show();

    host.querySelector<HTMLButtonElement>('.lightink-library-book-source-entry')!.click();
    await settle();
    const overlay = document.querySelector<HTMLElement>('.lightink-library-book-sources')!;
    const row = overlay.querySelector<HTMLElement>('[data-source-id="book-source-1"]')!;
    shownButtonWithText(row, '删除').click();
    await settle();

    expect(document.querySelector('.lightink-confirm-dialog')?.textContent).toContain('公版示例');
    await cancelRemoveDialog();
    expect(bookSources.removeSource).not.toHaveBeenCalled();
    expect(overlay.querySelector('[data-source-id="book-source-1"]')).not.toBeNull();

    shownButtonWithText(row, '删除').click();
    await settle();
    await confirmRemoveDialog();
    expect(bookSources.removeSource).toHaveBeenCalledWith('book-source-1');
    expect(overlay.querySelector('[data-source-id="book-source-1"]')).toBeNull();

    view.destroy();
  });

  it('omits the book source entry when the host does not wire it', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies());
    await view.show();
    expect(host.querySelector('.lightink-library-book-source-entry')).toBeNull();
    view.destroy();
  });

  it('renders imported items when title or comic metadata is null', async () => {
    const broken = {
      ...localItem({ id: 'local:/books/null.epub' }),
      title: null,
      authors: null,
      series: null,
    } as unknown as LibraryItem;
    const base = dependencies();
    const deps = dependencies({
      library: { ...base.library, listItems: vi.fn(async () => [broken]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(itemRow(host, broken.id)).toBeTruthy();
    expect(host.querySelector('.lightink-library-status')?.textContent).toBe('');
    view.destroy();
  });

  it('keeps the painted cover wall while the shelf reloads', async () => {
    const book = localItem();
    let resolveReload: ((items: LibraryItem[]) => void) | undefined;
    const listItems = vi
      .fn()
      .mockResolvedValueOnce([book])
      .mockImplementationOnce(
        () =>
          new Promise<LibraryItem[]>((resolve) => {
            resolveReload = resolve;
          }),
      );
    const base = dependencies();
    const deps = dependencies({
      library: { ...base.library, listItems },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(itemRow(host, book.id)).toBeTruthy();
    expect(isShown(host.querySelector('.lightink-library-status'))).toBe(false);

    const reloading = view.show();
    await settle();
    expect(itemRow(host, book.id)).toBeTruthy();
    expect(isShown(host.querySelector('.lightink-library-status'))).toBe(false);
    expect(host.textContent).not.toContain('正在加载…');

    resolveReload?.([book]);
    await reloading;
    expect(isShown(host.querySelector('.lightink-library-status'))).toBe(false);
    expect(itemRow(host, book.id)).toBeTruthy();
    view.destroy();
  });

  it('filters the cover wall with 全部 / 在读 / 读完 / 未读 / 文字书 / 漫画', async () => {
    const unread = localItem();
    const novel = localItem({
      id: 'local:/books/c.epub',
      title: '续读小说',
      localPath: '/books/c.epub',
    });
    const done = localItem({
      id: 'local:/books/d.epub',
      title: '读完的书',
      localPath: '/books/d.epub',
    });
    const comic = comicItem();
    const getProgress = vi.fn((item: LibraryProgressQuery) => {
      if (item.id === unread.id) return { status: 'not-started' as const };
      if (item.id === done.id) {
        return {
          status: 'finished' as const,
          unit: 'chapter' as const,
          index: 9,
          ratio: 1,
          percent: 100,
          updatedAt: 80,
        };
      }
      if (item.id === comic.id) {
        return {
          status: 'in-progress' as const,
          unit: 'page' as const,
          index: 4,
          ratio: 0,
          percent: 20,
          updatedAt: 90,
        };
      }
      return {
        status: 'in-progress' as const,
        unit: 'chapter' as const,
        index: 2,
        ratio: 0.4,
        percent: 21,
        updatedAt: 100,
      };
    });
    const base = dependencies();
    const deps = dependencies({
      getProgress,
      library: { ...base.library, listItems: vi.fn(async () => [unread, novel, done, comic]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(itemRow(host, unread.id).textContent).toContain('本地小说');
    expect(itemRow(host, novel.id).textContent).toContain('续读小说');
    expect(itemRow(host, done.id).textContent).toContain('读完的书');
    expect(itemRow(host, comic.id).textContent).toContain('本地漫画');
    expect(isShown(host.querySelector('.lightink-library-cover-wall'))).toBe(true);
    expect(host.querySelector('.lightink-library-content .lightink-library-shelf-chips')).toBeNull();
    expect(host.querySelector('.lightink-library-tabbar')).toBeNull();
    const desktopFilterLabels = ['全部', '在读', '读完', '未读', '文字书', '漫画'].map(
      (label) => groupButton(host, label).querySelector('.lightink-library-group-label')?.textContent,
    );
    expect(desktopFilterLabels).toEqual(['全部', '在读', '读完', '未读', '文字书', '漫画']);
    const desktopFilterCounts = ['全部', '在读', '读完', '未读', '文字书', '漫画'].map(
      (label) => groupButton(host, label).querySelector('.lightink-library-group-count')?.textContent ?? '',
    );
    expect(desktopFilterCounts.every((count) => /^\d+$/.test(count))).toBe(true);
    expect(Number(desktopFilterCounts[0])).toBeGreaterThan(0);
    expect(desktopFilterLabels.join('')).not.toContain('…');
    expect(desktopFilterLabels).not.toContain('文字…');
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(true);
    expect(wallHeading(host).hidden).toBe(true);

    groupButton(host, '在读').click();
    await settle();
    expect(host.querySelector(`[data-item-id="${unread.id}"]`)).toBeNull();
    expect(host.querySelector(`[data-item-id="${done.id}"]`)).toBeNull();
    expect(itemRow(host, novel.id).textContent).toContain('续读小说');
    expect(itemRow(host, comic.id).textContent).toContain('本地漫画');
    expect(wallHeading(host).textContent).toBe('在读 · 2');
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);

    groupButton(host, '读完').click();
    await settle();
    expect(host.querySelector(`[data-item-id="${unread.id}"]`)).toBeNull();
    expect(host.querySelector(`[data-item-id="${novel.id}"]`)).toBeNull();
    expect(host.querySelector(`[data-item-id="${comic.id}"]`)).toBeNull();
    expect(itemRow(host, done.id).textContent).toContain('读完的书');
    expect(wallHeading(host).textContent).toBe('读完 · 1');
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);

    groupButton(host, '未读').click();
    await settle();
    expect(itemRow(host, unread.id).textContent).toContain('本地小说');
    expect(host.querySelector(`[data-item-id="${novel.id}"]`)).toBeNull();
    expect(host.querySelector(`[data-item-id="${done.id}"]`)).toBeNull();
    expect(host.querySelector(`[data-item-id="${comic.id}"]`)).toBeNull();
    expect(wallHeading(host).textContent).toBe('未读 · 1');
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);

    groupButton(host, '文字书').click();
    await settle();
    expect(itemRow(host, unread.id).textContent).toContain('本地小说');
    expect(itemRow(host, novel.id).textContent).toContain('续读小说');
    expect(itemRow(host, done.id).textContent).toContain('读完的书');
    expect(host.querySelector(`[data-item-id="${comic.id}"]`)).toBeNull();
    expect(wallHeading(host).textContent).toBe('文字书 · 3');
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);

    groupButton(host, '漫画').click();
    await settle();
    expect(host.querySelector(`[data-item-id="${unread.id}"]`)).toBeNull();
    expect(host.querySelector(`[data-item-id="${novel.id}"]`)).toBeNull();
    expect(host.querySelector(`[data-item-id="${done.id}"]`)).toBeNull();
    expect(itemRow(host, comic.id).textContent).toContain('本地漫画');
    expect(wallHeading(host).textContent).toBe('漫画 · 1');
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);

    groupButton(host, '全部').click();
    await settle();
    expect(itemRow(host, unread.id)).toBeTruthy();
    expect(itemRow(host, novel.id)).toBeTruthy();
    expect(itemRow(host, done.id)).toBeTruthy();
    expect(itemRow(host, comic.id)).toBeTruthy();
    expect(wallHeading(host).hidden).toBe(true);
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(true);
    view.destroy();
  });

  it('opens from a cover click without a persistent detail pane', async () => {
    const unread = localItem({ coverUrl: 'https://covers.example/novel.jpg' });
    const deps = dependencies({
      library: { ...dependencies().library, listItems: vi.fn(async () => [unread]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(isShown(host.querySelector('.lightink-library-detail'))).toBe(false);
    itemRow(host, unread.id).querySelector('.lightink-library-cover')!.dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    );
    await settle();
    expect(deps.onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ item: expect.objectContaining({ id: unread.id }) }),
      expect.anything(),
    );
    expect(isShown(host.querySelector('.lightink-library-detail'))).toBe(false);
    view.destroy();
  });

  it('opens a persisted OPDS shelf book from its stored acquisition URL', async () => {
    const remote: LibraryItem = {
      id: 'opds:source-1:book-12',
      sourceId: 'source-1',
      sourceKind: 'opds',
      title: '远程小说',
      authors: [],
      acquisitionUrl: 'https://books.example/get/EPUB/12',
      mediaType: 'application/epub+zip',
      extension: 'epub',
      availability: 'remote',
      updatedAt: 1,
    };
    const deps = dependencies({
      library: {
        ...dependencies().library,
        listItems: vi.fn(async () => [remote]),
        listAcquisitionLinks: vi.fn(async () => []),
      },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    itemRow(host, remote.id).click();
    await settle();
    expect(deps.notify).not.toHaveBeenCalled();
    expect(deps.onOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        item: expect.objectContaining({ id: remote.id }),
        acquisition: expect.objectContaining({ href: 'https://books.example/get/EPUB/12' }),
        source: { url: source.url, allowHttp: source.allowHttp },
      }),
      expect.anything(),
    );
    view.destroy();
  });

  it('opens a persisted WebDAV shelf book from its stored acquisition URL', async () => {
    const remote: LibraryItem = {
      id: 'webdav-item-1',
      sourceId: 'webdav-1',
      sourceKind: 'webdav',
      title: 'One Piece 01.cbz',
      authors: [],
      acquisitionUrl: 'https://dav.example/remote.php/dav/books/One%20Piece%2001.cbz',
      mediaType: 'application/vnd.comicbook+zip',
      extension: 'cbz',
      availability: 'remote',
      updatedAt: 1,
    };
    const authenticated = { ...webdav, credentialRef: 'webdav-source-webdav-1' };
    const deps = dependencies({
      webdavSource: webdavSourceClient({
        listSources: vi.fn(async () => [authenticated]),
      }),
      library: {
        ...dependencies().library,
        listItems: vi.fn(async () => [remote]),
        listAcquisitionLinks: vi.fn(async () => []),
      },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    itemRow(host, remote.id).click();
    await settle();
    expect(deps.notify).not.toHaveBeenCalled();
    expect(deps.onOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        item: expect.objectContaining({ id: remote.id, sourceKind: 'webdav' }),
        acquisition: expect.objectContaining({ href: remote.acquisitionUrl }),
        source: {
          url: authenticated.url,
          allowHttp: false,
          credentialRef: 'webdav-source-webdav-1',
        },
      }),
      expect.anything(),
    );
    view.destroy();
  });

  it('opens an in-progress book from its cover or title and hides a zero percent', async () => {
    const novel = localItem({
      id: 'local:/books/c.epub',
      title: '续读小说',
      localPath: '/books/c.epub',
      coverUrl: 'https://covers.example/reading.jpg',
    });
    const getProgress = vi.fn(() => ({
      status: 'in-progress' as const,
      unit: 'chapter' as const,
      index: 3,
      ratio: 0,
      percent: 0,
      updatedAt: 100,
    }));
    const deps = dependencies({
      getProgress,
      library: { ...dependencies().library, listItems: vi.fn(async () => [novel]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const open = host.querySelector<HTMLButtonElement>('.lightink-library-continue-open')!;
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(true);
    expect(open.querySelector('.lightink-library-continue-cue')).toBeNull();
    expect(open.querySelector('.lightink-library-resume-label')?.textContent).toBe('继续阅读');
    expect(open.getAttribute('aria-label')).toBe('继续阅读: 续读小说');
    expect(open.contains(open.querySelector('.lightink-library-cover'))).toBe(true);
    expect(open.querySelector('strong')?.textContent).toBe('续读小说');
    expect(open.querySelector('.lightink-library-item-progress')?.textContent).toBe('第 4 章');
    expect(itemRow(host, novel.id)).toBeTruthy();
    expect(host.textContent).not.toContain('0%');
    open.querySelector<HTMLElement>('strong')!.click();
    await settle();
    expect(deps.onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ item: expect.objectContaining({ id: novel.id, title: '续读小说' }) }),
      expect.anything(),
    );
    view.destroy();
  });

  it('restores a dismissed continue row only after its fingerprint changes', async () => {
    const newer = localItem({
      id: 'local:/books/newer.epub',
      title: '较新在读',
      localPath: '/books/newer.epub',
    });
    const older = localItem({
      id: 'local:/books/older.epub',
      title: '较早在读',
      localPath: '/books/older.epub',
    });
    const records = new Map<string, {
      status: 'in-progress';
      unit: 'chapter';
      index: number;
      ratio: number;
      updatedAt: number;
    }>([
      [newer.id, { status: 'in-progress', unit: 'chapter', index: 3, ratio: 0.2, updatedAt: 200 }],
      [older.id, { status: 'in-progress', unit: 'chapter', index: 1, ratio: 0.1, updatedAt: 100 }],
    ]);
    const getProgress = vi.fn(
      (item: LibraryProgressQuery) => records.get(item.id) ?? { status: 'not-started' as const },
    );
    const base = dependencies();
    const deps = dependencies({
      getProgress,
      library: { ...base.library, listItems: vi.fn(async () => [newer, older]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const continueBar = host.querySelector('.lightink-library-continue')!;
    expect(continueBar.textContent).toContain('较新在读');
    expect(continueBar.querySelector('.lightink-library-item-progress')?.textContent).toBe('第 4 章');
    expect(itemRow(host, newer.id)).toBeTruthy();
    host.querySelector<HTMLButtonElement>('.lightink-library-continue-dismiss')!.click();
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);
    expect(host.querySelector(`.lightink-library-item[data-item-id="${newer.id}"]`)).not.toBeNull();

    await view.show();
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);
    expect(itemRow(host, newer.id)).toBeTruthy();
    expect(itemRow(host, older.id)).toBeTruthy();

    records.set(newer.id, { status: 'in-progress', unit: 'chapter', index: 8, ratio: 0.5, updatedAt: 200 });
    await view.show();
    expect(host.querySelector('.lightink-library-continue')?.textContent).toContain('较新在读');
    expect(host.querySelector('.lightink-library-continue .lightink-library-item-progress')?.textContent).toBe(
      '第 9 章',
    );

    host.querySelector<HTMLButtonElement>('.lightink-library-continue-dismiss')!.click();
    records.set(older.id, { status: 'in-progress', unit: 'chapter', index: 1, ratio: 0.1, updatedAt: 900 });
    await view.show();
    expect(host.querySelector('.lightink-library-continue')?.textContent).toContain('较早在读');
    expect(host.querySelector('.lightink-library-continue .lightink-library-item-progress')?.textContent).toBe(
      '第 2 章',
    );
    view.destroy();
  });

  it('strips trailing book extensions and keeps home progress to one short line', async () => {
    const hell = localItem({
      id: 'local:/books/hell.pdf',
      title: '地狱模式～喜欢挑战特殊成就的玩家在废设定的异世界成为无双～ - 01.pdf',
      extension: 'pdf',
      localPath: '/books/hell.pdf',
    });
    const reading = localItem({
      id: 'local:/books/reading.epub',
      title: '在读.EPUB',
      extension: 'epub',
      localPath: '/books/reading.epub',
    });
    const percentOnly = localItem({
      id: 'local:/books/percent.cbz',
      title: '仅百分比.cbz',
      extension: 'cbz',
      localPath: '/books/percent.cbz',
    });
    const notes = localItem({
      id: 'local:/books/notes.txt',
      title: '笔记.txt',
      extension: 'txt',
      localPath: '/books/notes.txt',
    });
    const scan = localItem({
      id: 'local:/books/scan.cbr',
      title: '扫描.cbr',
      extension: 'cbr',
      localPath: '/books/scan.cbr',
    });
    const pack = localItem({
      id: 'local:/books/pack.cb7',
      title: '图包.cb7',
      extension: 'cb7',
      localPath: '/books/pack.cb7',
    });
    const dotted = localItem({
      id: 'local:/books/dotted.epub',
      title: 'v1.2 手册',
      extension: 'epub',
      localPath: '/books/dotted.epub',
    });
    const getProgress = vi.fn((item: LibraryProgressQuery) => {
      if (item.id === reading.id) {
        return {
          status: 'in-progress' as const,
          unit: 'chapter' as const,
          index: 2,
          ratio: 0.4,
          percent: 21,
          readingMs: 45 * 60_000,
          updatedAt: 300,
        };
      }
      if (item.id === percentOnly.id) {
        return {
          status: 'in-progress' as const,
          unit: 'chapter' as const,
          index: -1,
          ratio: 0.4,
          percent: 40,
          readingMs: 3_600_000,
          updatedAt: 100,
        };
      }
      return { status: 'not-started' as const };
    });
    const base = dependencies();
    const deps = dependencies({
      getProgress,
      library: {
        ...base.library,
        listItems: vi.fn(async () => [hell, reading, percentOnly, notes, scan, pack, dotted]),
      },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const hellRow = itemRow(host, hell.id);
    const stripped = '地狱模式～喜欢挑战特殊成就的玩家在废设定的异世界成为无双～ - 01';
    expect(hellRow.querySelector('strong')?.textContent).toBe(stripped);
    expect(hellRow.textContent).not.toContain('.pdf');
    expect(hellRow.querySelector('.lightink-library-cover')?.classList.contains(
      'lightink-library-cover--jacket',
    )).toBe(true);
    expect(itemRow(host, reading.id).querySelector('strong')?.textContent).toBe('在读');
    expect(itemRow(host, notes.id).querySelector('strong')?.textContent).toBe('笔记');
    expect(itemRow(host, scan.id).querySelector('strong')?.textContent).toBe('扫描');
    expect(itemRow(host, pack.id).querySelector('strong')?.textContent).toBe('图包');
    expect(itemRow(host, dotted.id).querySelector('strong')?.textContent).toBe('v1.2 手册');

    const readingRow = itemRow(host, reading.id);
    expect(readingRow.querySelector('.lightink-library-item-progress')?.textContent).toBe('第 3 章');
    expect(readingRow.textContent).not.toContain('已读');
    expect(readingRow.textContent).not.toContain('45m');
    expect(itemRow(host, percentOnly.id).querySelector('.lightink-library-item-progress')?.textContent).toBe(
      '已读 40%',
    );
    expect(itemRow(host, percentOnly.id).textContent).not.toContain('1h');
    expect(host.querySelector('.lightink-library-continue strong')?.textContent).toBe('在读');
    expect(host.querySelector('.lightink-library-continue .lightink-library-item-progress')?.textContent).toBe(
      '第 3 章',
    );

    hellRow.click();
    await settle();
    expect(deps.onOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        item: expect.objectContaining({ title: hell.title }),
      }),
      expect.anything(),
    );
    view.destroy();
  });

  it('hides continue reading while a group, smart group, or search is active', async () => {
    const novel = localItem({
      id: 'local:/books/c.epub',
      title: '续读小说',
      localPath: '/books/c.epub',
      coverUrl: 'https://covers.example/reading.jpg',
    });
    const comic = comicItem();
    const getProgress = vi.fn((item: LibraryProgressQuery) =>
      item.id === novel.id
        ? {
            status: 'in-progress' as const,
            unit: 'chapter' as const,
            index: 3,
            ratio: 0.4,
            percent: 21,
            updatedAt: 100,
          }
        : { status: 'not-started' as const },
    );
    const { deps, library } = collectionDependencies({
      items: [novel, comic],
      getProgress,
    });
    await library.createGroup!('夏日书单');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const continueBar = host.querySelector('.lightink-library-continue');
    expect(isShown(continueBar)).toBe(true);
    expect(continueBar?.textContent).toContain('续读小说');
    // 纸墨改版（§3.2）：hero 带全屏唯一 accent 实底「继续」主按钮。
    const continueCue = host.querySelector<HTMLButtonElement>('.lightink-library-continue-cue');
    expect(continueCue).not.toBeNull();
    expect(continueCue?.textContent).toBe('继续');
    expect(wallHeading(host).hidden).toBe(true);
    // R1：本地书架挂载排序、视图切换与多选控制条（不挂未实现的密度/旧 layout 开关）。
    expect(host.querySelector('[data-library-sort]')).not.toBeNull();
    expect(host.querySelector('[data-library-sort-dir]')).not.toBeNull();
    expect(host.querySelector('[data-library-view-mode]')).not.toBeNull();
    expect(host.querySelector('[data-library-select-toggle]')).not.toBeNull();
    expect(host.querySelector('[data-library-density], [data-library-layout]')).toBeNull();

    collectionButton(host, '夏日书单').click();
    await settle();
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);
    expect(wallHeading(host).textContent).toBe('夏日书单 · 0');
    const filteredEmpty = host.querySelector('.lightink-library-empty')!;
    expect(filteredEmpty.querySelector('.lightink-empty-title')?.textContent).toBe('这一组还没有作品');
    expect(filteredEmpty.querySelector('.lightink-empty-icon svg')).not.toBeNull();
    // 分组空态给恢复动作：清除筛选。
    expect(filteredEmpty.querySelector('.lightink-empty-action')?.textContent).toBe('清除筛选');

    groupButton(host, '全部').click();
    await settle();
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(true);
    expect(wallHeading(host).hidden).toBe(true);

    expandSmartGroupTypes(host);
    smartGroupButton(host, 'EPUB').click();
    await settle();
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);
    expect(wallHeading(host).textContent).toBe('EPUB · 1');
    expect(itemRow(host, novel.id)).toBeTruthy();
    expect(host.querySelector(`[data-item-id="${comic.id}"]`)).toBeNull();

    groupButton(host, '全部').click();
    await settle();
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(true);

    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    input.value = '河山';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);
    expect(wallHeading(host).textContent).toBe('河山 · 0');
    const emptyState = host.querySelector('.lightink-library-empty')!;
    expect(emptyState.querySelector('.lightink-empty-title')?.textContent).toBe('没有匹配的作品');
    expect(emptyState.querySelector('.lightink-empty-icon svg')).not.toBeNull();
    expect(emptyState.querySelector('.lightink-empty-action')?.textContent).toBe('清除搜索');

    shownControl(host, '清除').click();
    await settle();
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(true);
    expect(wallHeading(host).hidden).toBe(true);
    view.destroy();
  });

  it('does not reserve a continue slot when nothing is in progress', async () => {
    const unread = localItem();
    const deps = dependencies({
      getProgress: () => ({ status: 'not-started' as const }),
      library: { ...dependencies().library, listItems: vi.fn(async () => [unread]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const continueBar = host.querySelector('.lightink-library-continue');
    expect(continueBar instanceof HTMLElement && continueBar.hidden).toBe(true);
    expect(isShown(continueBar)).toBe(false);
    expect(isShown(host.querySelector('.lightink-library-cover-wall'))).toBe(true);
    expect(itemRow(host, unread.id)).toBeTruthy();
    view.destroy();
  });

  it('lays out continue reading and the cover wall without recent reading or shortcuts', async () => {
    const reading = localItem({
      id: 'local:/books/reading.epub',
      title: '在读小说',
      localPath: '/books/reading.epub',
    });
    const older = localItem({
      id: 'local:/books/older.epub',
      title: '较早打开',
      localPath: '/books/older.epub',
    });
    const unread = localItem({
      id: 'local:/books/unread.txt',
      title: '没读的书',
      localPath: '/books/unread.txt',
      extension: 'txt',
    });
    const grouped = localItem({
      id: 'local:/books/grouped.epub',
      title: '资料书',
      localPath: '/books/grouped.epub',
    });
    const getProgress = vi.fn((item: LibraryProgressQuery) => {
      if (item.id === reading.id) {
        return {
          status: 'in-progress' as const,
          unit: 'chapter' as const,
          index: 3,
          ratio: 0.2,
          percent: 20,
          updatedAt: 2000,
        };
      }
      if (item.id === older.id) {
        return {
          status: 'finished' as const,
          unit: 'chapter' as const,
          index: 9,
          ratio: 1,
          updatedAt: 1000,
        };
      }
      return { status: 'not-started' as const };
    });
    const { deps, library } = collectionDependencies({
      items: [reading, older, unread, grouped],
      getProgress,
    });
    const created = await library.createGroup!('研究资料');
    await library.setGroupMember!(created.id, grouped.id, true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const home = host.querySelector<HTMLElement>('.lightink-library-home')!;
    expect(Array.from(home.children).map((element) => element.className)).toEqual([
      'lightink-library-continue lightink-library-home-primary',
      'lightink-library-home-section lightink-library-home-books',
    ]);
    expect(host.querySelector('.lightink-library-home-recent')).toBeNull();
    expect(host.querySelector('.lightink-library-home-shortcuts')).toBeNull();
    expect(host.querySelector('[data-home-shortcut]')).toBeNull();
    const open = host.querySelector<HTMLButtonElement>('.lightink-library-continue-open')!;
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(true);
    expect(open.querySelector('strong')?.textContent).toBe('在读小说');
    expect(open.querySelector('.lightink-library-item-progress')?.textContent).toBe('第 4 章');
    expect(open.textContent).not.toContain('已读');
    expect(open.querySelector('.lightink-library-resume-label')?.textContent).toBe('继续阅读');
    expect(wallHeading(host).hidden).toBe(true);
    expect(wallHeading(host).textContent).toBe('');
    expect(isShown(host.querySelector('.lightink-library-cover-wall'))).toBe(true);
    expect(host.querySelector(`.lightink-library-item[data-item-id="${reading.id}"]`)).toBeNull();
    expect(open.textContent).toContain('在读小说');
    expect(itemRow(host, older.id).textContent).toContain('第 10 章');
    expect(itemRow(host, older.id).textContent).not.toContain('已读');
    expect(itemRow(host, unread.id)).toBeTruthy();
    expect(itemRow(host, grouped.id)).toBeTruthy();
    expect(host.querySelector('.lightink-library-item--import')).toBeNull();

    const groupFilter = host.querySelector<HTMLInputElement>('.lightink-library-group-filter')!;
    groupFilter.value = '没有这个分组';
    groupFilter.dispatchEvent(new Event('input', { bubbles: true }));
    expect(itemRow(host, reading.id)).toBeTruthy();
    expect(itemRow(host, unread.id)).toBeTruthy();
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(true);
    expect(wallHeading(host).hidden).toBe(true);
    groupFilter.value = '';
    groupFilter.dispatchEvent(new Event('input', { bubbles: true }));

    expandSmartGroupTypes(host);
    expect(host.textContent).toContain('智能分组');
    expect(host.querySelector('[data-smart-group-id="smart:epub"]')).not.toBeNull();

    expandNavSection(host, 'groups');
    const customChip = host.querySelector<HTMLButtonElement>(
      `.lightink-library-group[data-custom-group-id="${created.id}"]`,
    )!;
    customChip.click();
    await settle();
    expect(itemRow(host, grouped.id)).toBeTruthy();
    expect(host.querySelector(`[data-item-id="${reading.id}"]`)).toBeNull();
    expect(host.querySelector('.lightink-library-home-recent')).toBeNull();
    expect(wallHeading(host).textContent).toBe('研究资料 · 1');
    expect(isShown(host.querySelector('.lightink-library-cover-wall'))).toBe(true);
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);
    view.destroy();
  });

  it('filters the wall from a sidebar group or tag without shortcut usage', async () => {
    const grouped = localItem({ id: 'grouped', title: '分组书' });
    const tagged = localItem({ id: 'tagged', title: '标签书' });
    const group: LibraryGroup = {
      id: 'group-a',
      name: '研究资料',
      kind: 'custom',
      sortOrder: 0,
    };
    const tag: LibraryTag = {
      id: 'tag-a',
      name: '重点',
      createdAt: 1,
      updatedAt: 1,
    };
    const store: Record<string, string> = {};
    const themeStorage = {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => {
        store[key] = value;
      },
    };
    const base = dependencies();
    const deps = dependencies({
      themeStorage,
      library: {
        ...base.library,
        listItems: vi.fn(async () => [grouped, tagged]),
        listGroups: vi.fn(async () => [group]),
        listGroupMemberships: vi.fn(async () => [{ groupId: group.id, itemId: grouped.id }]),
        listTags: vi.fn(async () => [tag]),
        listTagMemberships: vi.fn(async () => [{ tagId: tag.id, itemId: tagged.id }]),
      },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(host.querySelector('.lightink-library-home-shortcut')).toBeNull();
    expect(host.querySelector('[data-home-shortcut]')).toBeNull();
    collectionButton(host, '研究资料').click();
    await settle();
    expect(itemRow(host, grouped.id)).toBeTruthy();
    expect(host.querySelector(`[data-item-id="${tagged.id}"]`)).toBeNull();
    expect(wallHeading(host).textContent).toBe('研究资料 · 1');
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);

    groupButton(host, '全部').click();
    await settle();
    tagNavButton(host, '重点').click();
    await settle();
    expect(itemRow(host, tagged.id)).toBeTruthy();
    expect(host.querySelector(`[data-item-id="${grouped.id}"]`)).toBeNull();
    expect(wallHeading(host).textContent).toBe('重点 · 1');
    expect(store['lightink.library.homeShortcutUsage.v1']).toBeUndefined();
    view.destroy();
  });

  it('opens a cover from the shelf wall', async () => {
    const reading = localItem({
      id: 'local:/books/recent.epub',
      title: '最近在读',
      localPath: '/books/recent.epub',
    });
    const getProgress = vi.fn((item: LibraryProgressQuery) =>
      item.id === reading.id
        ? {
            status: 'in-progress' as const,
            unit: 'chapter' as const,
            index: 2,
            ratio: 0.1,
            percent: 12,
            updatedAt: 500,
          }
        : { status: 'not-started' as const },
    );
    const base = dependencies();
    const deps = dependencies({
      getProgress,
      library: { ...base.library, listItems: vi.fn(async () => [reading]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(host.querySelector('.lightink-library-home-recent')).toBeNull();
    expect(host.querySelector('.lightink-library-home-shortcuts')).toBeNull();
    host.querySelector<HTMLElement>('.lightink-library-continue .lightink-library-cover')!.click();
    await settle();
    expect(deps.onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ item: expect.objectContaining({ id: reading.id }) }),
      expect.anything(),
    );
    vi.mocked(deps.onOpen).mockClear();
    await view.show();
    itemRow(host, reading.id).click();
    await settle();
    expect(deps.onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ item: expect.objectContaining({ id: reading.id }) }),
      expect.anything(),
    );
    view.destroy();

    const emptyHost = document.createElement('div');
    document.body.appendChild(emptyHost);
    const emptyDeps = dependencies({
      getProgress: () => ({ status: 'not-started' as const }),
      library: { ...base.library, listItems: vi.fn(async () => [reading]) },
    });
    const emptyView = createLibraryView(emptyHost, emptyDeps);
    await emptyView.show();
    expect(emptyHost.querySelector('.lightink-library-home-recent')).toBeNull();
    expect(isShown(emptyHost.querySelector('.lightink-library-cover-wall'))).toBe(true);
    expect(itemRow(emptyHost, reading.id)).toBeTruthy();
    emptyView.destroy();
  });

  it('guides an empty library to import local books and add a source', async () => {
    const onImportLocal = vi.fn(async () => null);
    const base = dependencies();
    const deps = dependencies({
      onImportLocal,
      library: { ...base.library, listItems: vi.fn(async () => []) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const card = host.querySelector<HTMLElement>('.lightink-library-home-empty')!;
    expect(isShown(card)).toBe(true);
    expect(card.textContent).toContain('书库还是空的');
    expect(card.textContent).toContain('导入本地书籍');
    expect(card.textContent).toContain('添加书源');
    expect(host.querySelector('.lightink-library-item--import')).toBeNull();
    expect(host.querySelector('.lightink-library-home-recent')).toBeNull();
    expect(host.querySelector('.lightink-library-home-shortcuts')).toBeNull();
    expect(wallHeading(host).hidden).toBe(true);
    expect(wallHeading(host).textContent).toBe('');

    shownButtonWithText(card, '导入本地书籍').click();
    await settle();
    expect(onImportLocal).toHaveBeenCalledTimes(1);

    shownButtonWithText(card, '添加书源').click();
    await settle();
    await settle();
    expect(libraryRoot(host).dataset.libraryNav).toBe('sources');
    expect(isShown(sourceFormOf())).toBe(true);
    view.destroy();
  });

  it('offers import and add source on an empty phone shelf', async () => {
    document.documentElement.setAttribute('data-android', '');
    const onImportLocal = vi.fn(async () => null);
    const base = dependencies();
    const deps = dependencies({
      onImportLocal,
      library: { ...base.library, listItems: vi.fn(async () => []) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    const card = host.querySelector<HTMLElement>('.lightink-library-home-empty')!;
    expect(isShown(card)).toBe(true);
    expect(card.textContent).toContain('导入本地书籍');
    expect(card.textContent).toContain('添加书源');
    expect(host.querySelector('.lightink-library-item--import')).toBeNull();
    view.destroy();
  });

  it('keeps the desktop home when a phone flag is set on a wide viewport', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    document.documentElement.setAttribute('data-android', '');
    const book = localItem({
      id: 'local:/books/wide.epub',
      title: '宽屏',
      localPath: '/books/wide.epub',
    });
    const base = dependencies();
    const deps = dependencies({
      library: { ...base.library, listItems: vi.fn(async () => [book]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    expect(host.querySelector('.lightink-library-home')).not.toBeNull();
    expect(wallHeading(host).hidden).toBe(true);
    expect(isShown(host.querySelector('.lightink-library-cover-wall'))).toBe(true);
    expect(itemRow(host, book.id)).toBeTruthy();
    expect(host.querySelector('.lightink-library-tabbar')).not.toBeNull();
    view.destroy();
    window.matchMedia = original;
  });

  it('switches touch chrome across 760px without mounting duplicate navigation', async () => {
    const original = window.matchMedia;
    let narrow = false;
    window.matchMedia = ((query: string) => ({
      matches: query === '(max-width: 760px)' && narrow,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    document.documentElement.setAttribute('data-touch-primary', '');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies());
    await view.show();

    expect(host.querySelectorAll('.lightink-library-tabbar')).toHaveLength(1);
    expect(host.querySelector('.lightink-library-shelf-toolbar')).toBeNull();
    expect(host.querySelector('.lightink-library-header h1')?.textContent).toBe('书库');

    narrow = true;
    window.dispatchEvent(new Event('resize'));
    expect(host.querySelectorAll('.lightink-library-tabbar')).toHaveLength(1);
    expect(host.querySelector<HTMLElement>('.lightink-library-shelf-toolbar')?.hidden).toBe(false);
    expect(host.querySelector('.lightink-library-header h1')?.textContent).toBe('书架');

    narrow = false;
    window.dispatchEvent(new Event('resize'));
    expect(host.querySelectorAll('.lightink-library-tabbar')).toHaveLength(1);
    expect(host.querySelector('.lightink-library-shelf-toolbar')).toBeNull();
    view.destroy();
    window.matchMedia = original;
  });

  it('keeps continue reading and the cover wall on the mobile shelf', async () => {
    document.documentElement.setAttribute('data-android', '');
    const reading = localItem({
      id: 'local:/books/mobile.epub',
      title: '手机在读',
      localPath: '/books/mobile.epub',
    });
    const base = dependencies();
    const deps = dependencies({
      getProgress: () => ({
        status: 'in-progress' as const,
        unit: 'chapter' as const,
        index: 1,
        ratio: 0.1,
        percent: 10,
        updatedAt: 1,
      }),
      library: { ...base.library, listItems: vi.fn(async () => [reading]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(host.querySelector('.lightink-library-home')).not.toBeNull();
    expect(host.querySelector('.lightink-library-home-recent')).toBeNull();
    expect(host.querySelector('.lightink-library-home-shortcuts')).toBeNull();
    expect(wallHeading(host).hidden).toBe(true);
    expect(host.querySelector('.lightink-library-home-empty')).toBeNull();
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(true);
    expect(isShown(host.querySelector('.lightink-library-cover-wall'))).toBe(true);
    expect(itemRow(host, reading.id)).toBeTruthy();
    expect(host.querySelector('.lightink-library-tabbar')).not.toBeNull();
    view.destroy();
  });

  it('shows series on the cover card without opening a detail pane', async () => {
    const comic = comicItem({
      series: '墨色档案',
      number: '12',
      volume: '3',
      pageCount: 128,
      readingDirection: 'rtl',
      coverPage: 0,
    });
    const base = dependencies();
    const deps = dependencies({
      library: { ...base.library, listItems: vi.fn(async () => [comic]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const row = itemRow(host, comic.id);
    expect(row.textContent).toContain('本地漫画');
    expect(row.textContent).not.toContain('墨色档案');
    expect(isShown(host.querySelector('.lightink-library-detail'))).toBe(false);
    row.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 8, clientY: 8 }),
    );
    await settle();
    contextMenuItem('作品详情').click();
    await settle();
    const detail = host.querySelector<HTMLElement>('.lightink-library-detail')!;
    expect(isShown(detail)).toBe(true);
    expect(detail.textContent).toContain('墨色档案');
    view.destroy();
  });

  it('treats missing or unreadable progress as not started without 0%', async () => {
    const deps = dependencies({ getProgress: vi.fn(() => null) });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const row = itemRow(host, localItem().id);
    expect(row.dataset.progressStatus).toBe('not-started');
    expect(row.textContent).toContain('未开始');
    expect(row.textContent).not.toContain('0%');
    expect(row.textContent).not.toContain('已读');
    view.destroy();
  });

  it('labels a first comic page without rendering 0%', async () => {
    const comic = comicItem({ title: '首页漫画', id: 'local:/comics/a.cbz', localPath: '/comics/a.cbz' });
    const getProgress = vi.fn(() => ({
      status: 'in-progress' as const,
      unit: 'page' as const,
      index: 0,
      ratio: 0,
    }));
    const base = dependencies();
    const deps = dependencies({
      getProgress,
      library: { ...base.library, listItems: vi.fn(async () => [comic]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const row = itemRow(host, comic.id);
    expect(row.dataset.progressStatus).toBe('in-progress');
    expect(row.textContent).toContain('第 1 页');
    expect(row.textContent).not.toContain('0%');
    view.destroy();
  });

  it('cancels an active open when the library is hidden', async () => {
    let operationSignal: AbortSignal | undefined;
    const onOpen = vi.fn(
      async (_request: unknown, signal?: AbortSignal): Promise<void> =>
        new Promise<void>((resolve) => {
          operationSignal = signal;
          signal?.addEventListener('abort', () => resolve(), { once: true });
        }),
    );
    const deps = dependencies({ onOpen });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    itemRow(host, localItem().id).click();
    await settle();
    view.hide();
    await settle();

    expect(operationSignal?.aborted).toBe(true);
    expect(deps.notify).not.toHaveBeenCalled();
    view.destroy();
  });
});

describe('LibraryView reading management (R4)', () => {
  function memoryProgressStorage(): ProgressStorage & { readonly store: Record<string, string> } {
    const store: Record<string, string> = {};
    return {
      store,
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => {
        store[key] = value;
      },
    };
  }

  it('renders the three-state badge with percent and accumulated reading time', async () => {
    const finishedBook = localItem({
      id: 'local:/books/done.epub',
      title: '读完的书',
      localPath: '/books/done.epub',
    });
    const reading = localItem({
      id: 'local:/books/reading.epub',
      title: '在读书',
      localPath: '/books/reading.epub',
    });
    const fresh = localItem();
    const getProgress = vi.fn((item: LibraryProgressQuery) => {
      if (item.id === finishedBook.id) {
        return {
          status: 'finished' as const,
          unit: 'chapter' as const,
          index: 11,
          ratio: 1,
          percent: 100,
          readingMs: 3 * 3_600_000 + 12 * 60_000,
        };
      }
      if (item.id === reading.id) {
        return {
          status: 'in-progress' as const,
          unit: 'chapter' as const,
          index: 2,
          ratio: 0.4,
          percent: 21,
          readingMs: 45 * 60_000,
        };
      }
      return { status: 'not-started' as const };
    });
    const base = dependencies();
    const deps = dependencies({
      getProgress,
      library: { ...base.library, listItems: vi.fn(async () => [finishedBook, reading, fresh]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const finishedRow = itemRow(host, finishedBook.id);
    expect(finishedRow.dataset.progressStatus).toBe('finished');
    expect(finishedRow.dataset.progressFill).toBe('100');
    expect(finishedRow.style.getPropertyValue('--lightink-library-progress-fill')).toBe('100%');
    expect(finishedRow.textContent).toContain('第 12 章');
    expect(finishedRow.textContent).not.toContain('已读 100%');
    expect(finishedRow.textContent).not.toContain('3h12m');

    const readingRow = itemRow(host, reading.id);
    expect(readingRow.dataset.progressStatus).toBe('in-progress');
    expect(readingRow.textContent).toContain('第 3 章');
    expect(readingRow.textContent).not.toContain('已读 21%');
    expect(readingRow.textContent).not.toContain('45m');

    const freshRow = itemRow(host, fresh.id);
    expect(freshRow.dataset.progressStatus).toBe('not-started');
    expect(freshRow.textContent).toContain('未开始');
    expect(freshRow.textContent).not.toContain('已读');
    view.destroy();
  });

  it('puts the most recently read book at the front of the shelf', async () => {
    const older = localItem({
      id: 'local:/books/old.epub',
      title: '旧书',
      localPath: '/books/old.epub',
      updatedAt: 400,
    });
    const justRead = localItem({
      id: 'local:/books/read.epub',
      title: '刚读的书',
      localPath: '/books/read.epub',
      updatedAt: 50,
    });
    const getProgress = vi.fn((item: LibraryProgressQuery) => {
      if (item.id === justRead.id) {
        return {
          status: 'in-progress' as const,
          updatedAt: 900,
          index: 2,
          unit: 'chapter' as const,
          ratio: 0,
          percent: 10,
        };
      }
      return { status: 'not-started' as const };
    });
    const base = dependencies();
    const deps = dependencies({
      getProgress,
      library: { ...base.library, listItems: vi.fn(async () => [older, justRead]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const tiles = Array.from(
      host.querySelectorAll<HTMLElement>('.lightink-library-item:not(.lightink-library-item--import)'),
    );
    expect(tiles.map((tile) => tile.dataset.itemId)).toEqual([older.id]);
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(true);
    expect(host.querySelector('.lightink-library-continue')?.textContent).toContain('刚读的书');
    expect(host.querySelector(`.lightink-library-item[data-item-id="${justRead.id}"]`)).toBeNull();
    view.destroy();
  });

  it('keeps a newly added unread book ahead of older reads instead of burying it', async () => {
    const oldUnread = localItem({
      id: 'local:/books/old-unread.epub',
      title: '更早未读',
      localPath: '/books/old-unread.epub',
      updatedAt: 100,
    });
    const oldRead = localItem({
      id: 'local:/books/old-read.epub',
      title: '更早在读',
      localPath: '/books/old-read.epub',
      updatedAt: 10,
    });
    const newUnread = localItem({
      id: 'local:/books/new-unread.epub',
      title: '新加的书',
      localPath: '/books/new-unread.epub',
      updatedAt: 1000,
    });
    const getProgress = vi.fn((item: LibraryProgressQuery) => {
      if (item.id === oldRead.id) {
        return {
          status: 'in-progress' as const,
          updatedAt: 800,
          index: 1,
          unit: 'chapter' as const,
          ratio: 0,
          percent: 12,
        };
      }
      return { status: 'not-started' as const };
    });
    const base = dependencies();
    const deps = dependencies({
      getProgress,
      library: {
        ...base.library,
        listItems: vi.fn(async () => [oldUnread, oldRead, newUnread]),
      },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const tiles = Array.from(
      host.querySelectorAll<HTMLElement>('.lightink-library-item:not(.lightink-library-item--import)'),
    );
    expect(tiles.map((tile) => tile.dataset.itemId)).toEqual([newUnread.id, oldUnread.id]);
    expect(host.querySelector('.lightink-library-continue')?.textContent).toContain('更早在读');
    view.destroy();
  });

  it('moves a book to the front after it is opened from the shelf', async () => {
    const first = localItem({
      id: 'local:/books/first.epub',
      title: '甲',
      localPath: '/books/first.epub',
      updatedAt: 200,
    });
    const second = localItem({
      id: 'local:/books/second.epub',
      title: '乙',
      localPath: '/books/second.epub',
      updatedAt: 100,
    });
    const base = dependencies();
    const deps = dependencies({
      library: { ...base.library, listItems: vi.fn(async () => [first, second]) },
      onOpen: vi.fn(async () => undefined),
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    itemRow(host, second.id).click();
    await settle();
    await view.show();

    const tiles = Array.from(
      host.querySelectorAll<HTMLElement>('.lightink-library-item:not(.lightink-library-item--import)'),
    );
    expect(tiles[0]?.dataset.itemId).toBe(second.id);
    expect(deps.onOpen).toHaveBeenCalledTimes(1);
    view.destroy();
  });

  it('writes ReadingProgress.status from the cover menu and reflects it immediately', async () => {
    const storage = memoryProgressStorage();
    const book = localItem();
    saveReadingProgress(storage, '/books/a.epub', {
      version: 2,
      kind: 'flow',
      index: 2,
      ratio: 0.4,
      total: 10,
      updatedAt: 10,
      readingMs: 3_600_000,
    });
    const base = dependencies();
    const deps = dependencies({
      getProgress: bindLibraryProgress(storage),
      progressStorage: storage,
      library: { ...base.library, listItems: vi.fn(async () => [book]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(itemRow(host, book.id).dataset.progressStatus).toBe('in-progress');

    await openItemMenu(host, book.id);
    contextMenuItem('标为读完').click();
    await settle();
    const finishedRecord = loadReadingProgress(storage, '/books/a.epub');
    expect(finishedRecord).toMatchObject({
      version: 2,
      kind: 'flow',
      index: 2,
      ratio: 0.4,
      total: 10,
      readingMs: 3_600_000,
      status: 'finished',
    });
    expect(finishedRecord?.updatedAt).toBeGreaterThan(10);
    const finishedRow = itemRow(host, book.id);
    expect(finishedRow.dataset.progressStatus).toBe('finished');
    expect(finishedRow.textContent).toContain('第 3 章');
    expect(finishedRow.textContent).not.toContain('已读 100%');

    await openItemMenu(host, book.id);
    contextMenuItem('标为在读').click();
    await settle();
    const restored = loadReadingProgress(storage, '/books/a.epub');
    expect(restored).not.toBeNull();
    expect(restored).not.toHaveProperty('status');
    expect(restored?.kind).toBe('flow');
    expect(itemRow(host, book.id).dataset.progressStatus).toBe('in-progress');
    view.destroy();
  });

  it('writes a manual status change through the syncable progress storage boundary', async () => {
    // 回归：手动改阅读状态必须经注入的 progressStorage（SyncableStorage）
    // 写入——触发 onChange、进入同步快照——而不是回退裸 window.localStorage，
    // 且成功后像其它本地元数据变更一样通知 onLocalChange 调度同步。
    const progressId = 'a'.repeat(64);
    const itemId = `managed:${'b'.repeat(64)}`;
    const values = new Map<string, string>();
    const backing = {
      get length() {
        return values.size;
      },
      key: (index: number) => [...values.keys()][index] ?? null,
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
    };
    const onChange = vi.fn();
    const storage = createSyncableStorage(backing, { onChange });
    saveReadingProgress(storage, progressId, {
      version: 2,
      kind: 'flow',
      index: 2,
      ratio: 0.4,
      total: 10,
      updatedAt: 10,
    });
    saveLibraryProgressAlias(storage, itemId, progressId);
    onChange.mockClear();

    const book = localItem({ id: itemId, localPath: undefined });
    const base = dependencies();
    const onLocalChange = vi.fn();
    const deps = dependencies({
      getProgress: bindLibraryProgress(storage),
      progressStorage: storage,
      onLocalChange,
      library: { ...base.library, listItems: vi.fn(async () => [book]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openItemMenu(host, book.id);
    contextMenuItem('标为读完').click();
    await settle();

    const progressKey = readingProgressKey(progressId);
    expect(loadReadingProgress(backing, progressId)?.status).toBe('finished');
    expect(onChange).toHaveBeenCalledWith(
      progressKey,
      expect.stringContaining('"status":"finished"'),
    );
    expect(storage.snapshot()[progressKey]).toContain('"status":"finished"');
    expect(window.localStorage.getItem(progressKey)).toBeNull();
    expect(onLocalChange).toHaveBeenCalled();
    view.destroy();
  });

  it('routes a failed managed-body download to a localized title with the raw error as detail (R4)', async () => {
    // 断网验收路径：原始 transport 报错不再作首屏文案——标题走离线兜底，
    // 原文进 detail 由宿主 toast 的「技术详情」展开。
    const book = localItem({
      id: 'managed:abc',
      sourceKind: 'managed',
      blobHash: 'hash-1',
      title: '云端小说',
      localPath: undefined,
      availability: undefined,
    });
    const base = dependencies();
    const deps = dependencies({
      library: { ...base.library, listItems: vi.fn(async () => [book]) },
      onDownload: vi.fn(async () => {
        throw 'error sending request for url (https://dav.example/remote.php/dav/files/me/book.epub)';
      }),
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    itemRow(host, book.id).dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 8, clientY: 8 }),
    );
    await settle();
    contextMenuItem('作品详情').click();
    await settle();
    const pane = host.querySelector<HTMLElement>('.lightink-library-detail')!;
    expect(isShown(pane)).toBe(true);
    const download = Array.from(pane.querySelectorAll('button')).find(
      (button) => button.textContent === '下载正文',
    );
    if (!(download instanceof HTMLButtonElement)) throw new Error('download button not found');
    download.click();
    await settle();

    expect(deps.onDownload).toHaveBeenCalledTimes(1);
    expect(deps.notify).toHaveBeenCalledWith(
      '无法连接此书库源。',
      'error',
      'error sending request for url (https://dav.example/remote.php/dav/files/me/book.epub)',
    );
    view.destroy();
  });

  it('does not offer a manual status change for a book without a record', async () => {
    const storage = memoryProgressStorage();
    const base = dependencies();
    const deps = dependencies({
      getProgress: bindLibraryProgress(storage),
      progressStorage: storage,
      library: { ...base.library, listItems: vi.fn(async () => [localItem()]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const menu = await tryOpenItemMenu(host, localItem().id);
    expect(menu?.textContent ?? '').not.toContain('标为读完');
    expect(menu?.textContent ?? '').not.toContain('标为在读');
    view.destroy();
  });

  it('shows position, percent, last-read time, and duration in the detail and toggles status there', async () => {
    const storage = memoryProgressStorage();
    saveReadingProgress(storage, 'remote-identity', {
      version: 2,
      kind: 'flow',
      index: 1996,
      ratio: 0.5,
      total: 2530,
      title: '第1997章 浓浓的火药味',
      updatedAt: 1_700_000_000_000,
      readingMs: 2 * 3_600_000 + 5 * 60_000,
    });
    saveLibraryProgressAlias(storage, 'item-1', 'remote-identity');
    const base = dependencies();
    const deps = dependencies({
      getProgress: bindLibraryProgress(storage),
      progressStorage: storage,
      library: { ...base.library },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openCatalog(host);
    itemRow(host, 'item-1').click();
    await settle();
    const pane = host.querySelector('.lightink-library-detail');
    expect(pane instanceof HTMLElement && isShown(pane)).toBe(true);
    expect(pane!.textContent).toContain('当前位置');
    expect(pane!.textContent).toContain('第1997章 浓浓的火药味');
    expect(pane!.textContent).toContain('已读 79%');
    expect(pane!.textContent).toContain('最近阅读');
    expect(pane!.textContent).toContain('累计阅读');
    expect(pane!.textContent).toContain('2 小时 5 分钟');

    shownButtonWithText(pane!, '标为读完').click();
    await settle();
    expect(loadReadingProgress(storage, 'remote-identity')?.status).toBe('finished');
    expect(pane!.textContent).toContain('已读 100%');
    shownButtonWithText(pane!, '标为在读').click();
    await settle();
    expect(loadReadingProgress(storage, 'remote-identity')).not.toHaveProperty('status');
    view.destroy();
  });
});

describe('LibraryView whole-book translation entry (R3)', () => {
  function translationDeps(
    overrides: Partial<LibraryViewDependencies> = {},
  ): {
    deps: LibraryViewDependencies;
    controller: BookTranslationController & { launch: ReturnType<typeof vi.fn> };
  } {
    const controller = {
      launch: vi.fn(async (): Promise<'completed'> => 'completed'),
      cancel: vi.fn(),
      hasRunning: vi.fn(() => false),
      statusFor: vi.fn((): null => null),
      subscribe: vi.fn(() => (): void => undefined),
      destroy: vi.fn(),
    };
    const deps = dependencies({ bookTranslation: controller, ...overrides });
    return {
      deps,
      controller: controller as BookTranslationController & { launch: ReturnType<typeof vi.fn> },
    };
  }

  const aiStatus = (configured: boolean): Record<string, unknown> => ({
    endpointKind: 'openai-chat',
    baseUrl: 'https://api.openai.com/v1',
    model: configured ? 'gpt-4o-mini' : '',
    allowHttp: false,
    hasKey: configured,
    configured,
    missing: configured ? [] : ['endpoint_kind', 'base_url', 'model', 'api_key'],
    defaults: [
      { endpointKind: 'openai-responses', baseUrl: 'https://api.openai.com/v1' },
      { endpointKind: 'openai-chat', baseUrl: 'https://api.openai.com/v1' },
      { endpointKind: 'claude-messages', baseUrl: 'https://api.anthropic.com/v1' },
    ],
  });

  afterEach(() => {
    invokeMock.mockReset();
    document.querySelector('.lightink-ai-wizard-overlay')?.remove();
  });

  it('shows the entry with a needs-config badge and opens the wizard when unconfigured', async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'ai_get_config') return aiStatus(false);
      throw new Error('no backend');
    });
    const { deps, controller } = translationDeps();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openItemMenu(host, 'local:/books/a.epub');
    const item = contextMenuItem('整本翻译');
    expect(item).toBeInstanceOf(HTMLButtonElement);
    const badge = item.querySelector('.lightink-context-menu__badge');
    expect(badge?.textContent).toBe('需先配置');
    expect(controller.launch).not.toHaveBeenCalled();

    item.click();
    await settle();
    expect(document.querySelector('.lightink-ai-wizard-overlay')).not.toBeNull();
    expect(document.querySelector('[data-wizard-pane="preset"]')).not.toBeNull();
    expect(controller.launch).not.toHaveBeenCalled();
    // 向导经 mountModalFocus 在 document 上挂了捕获态 Escape 监听；不收掉会
    // 吞掉后续所有用例的 Escape（浮层逐层退被它截胡）。
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    view.destroy();
  });

  it('runs the existing translation flow without a badge once configured', async () => {
    let configured = false;
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'ai_get_config') return aiStatus(configured);
      throw new Error('no backend');
    });
    const { deps, controller } = translationDeps();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    // 向导/管理页保存后派发的事件：入口即时转正（不重载）。
    configured = true;
    document.dispatchEvent(
      new CustomEvent('lightink:reader-ai-configured', { detail: { configured: true } }),
    );
    await settle();

    await openItemMenu(host, 'local:/books/a.epub');
    const item = contextMenuItem('整本翻译');
    expect(item.querySelector('.lightink-context-menu__badge')).toBeNull();
    item.click();
    await settle();
    expect(controller.launch).toHaveBeenCalledWith({
      path: '/books/a.epub',
      title: '本地小说',
      extension: 'epub',
    });
    expect(document.querySelector('.lightink-ai-wizard-overlay')).toBeNull();
    view.destroy();
  });

  it('keeps unsupported formats without the entry regardless of config state', async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'ai_get_config') return aiStatus(true);
      throw new Error('no backend');
    });
    const comic = comicItem();
    const base = dependencies();
    const { deps } = translationDeps({
      library: { ...base.library, listItems: vi.fn(async () => [comic]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    document.dispatchEvent(
      new CustomEvent('lightink:reader-ai-configured', { detail: { configured: true } }),
    );
    await settle();
    const menu = await openItemMenu(host, comic.id);
    expect(
      Array.from(menu.querySelectorAll('button')).some((b) => b.textContent?.includes('整本翻译')),
    ).toBe(false);
    view.destroy();
  });
});

describe('LibraryView navigation', () => {
  it('presents a persistent left navigation with 书库 / 书源 / 管理 and defaults to 全部', async () => {
    const deps = dependencies();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const nav = libraryNav(host);
    expect(isShown(nav)).toBe(true);
    expect(nav.textContent).toContain('全部');
    expect(nav.textContent).toMatch(/书源|书库源/);
    expect(nav.textContent).toContain('管理');
    // 分组树迁入书库区导航
    expect(nav.querySelector('.lightink-library-groups')).not.toBeNull();
    // 默认选中「全部」（书库主页），内容区呈现封面墙
    expect(navItemActive(navButton(host, '全部'))).toBe(true);
    expect(host.querySelector('.lightink-library-item--cover')).not.toBeNull();
    view.destroy();
  });

  it('keeps collections, sources, catalog, and manage reachable from the collapsed rail', async () => {
    const novel = localItem();
    const { deps, library } = collectionDependencies({ items: [novel] });
    await library.createGroup!('研究资料');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const root = libraryRoot(host);
    const collapse = host.querySelector<HTMLButtonElement>('.lightink-library-nav-collapse')!;
    collapse.click();
    expect(root.dataset.libraryNavCollapsed).toBe('true');

    // 管理入口在窄轨上仍可见可点。
    const manageEntry = host.querySelector<HTMLButtonElement>('.lightink-library-manage-entry')!;
    expect(isShown(manageEntry)).toBe(true);

    // 分组/来源分区标题仍可达：点标题先展开窄轨，再点展开分组树。
    const groupHeading = host.querySelector<HTMLElement>(
      '.lightink-library-groups .lightink-library-pane-heading',
    )!;
    groupHeading.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(root.dataset.libraryNavCollapsed).toBe('false');
    groupHeading.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(isShown(host.querySelector('.lightink-library-group-body'))).toBe(true);
    expect(collectionButton(host, '研究资料')).toBeTruthy();

    const sourceHeading = host.querySelector<HTMLElement>(
      '.lightink-library-sources .lightink-library-pane-heading',
    )!;
    sourceHeading.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(isShown(host.querySelector('.lightink-library-source-body'))).toBe(true);

    // 目录：折叠态保留返回书架，展开后目录树与源列表可达。
    await openCatalog(host);
    collapse.click();
    expect(root.dataset.libraryNavCollapsed).toBe('true');
    expect(isShown(host.querySelector('.lightink-library-back-to-shelf'))).toBe(true);
    collapse.click();
    expect(root.dataset.libraryNavCollapsed).toBe('false');
    expect(isShown(host.querySelector('.lightink-library-catalog-pane'))).toBe(true);
    expect(isShown(host.querySelector('.lightink-library-catalog-tree'))).toBe(true);
    view.destroy();
  });

  it('reaches group management, source edit/remove, import, WebDAV, and cache controls from the navigation', async () => {
    const deps = dependencies({ onOpenSyncPanel: vi.fn() });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    // 分组管理入口常驻书库区导航
    const nav = libraryNav(host);
    shownControl(nav, '新建分组');

    // 书源区：一次点击后 OPDS 源编辑/删除可用
    await openSources(host);
    expect(host.querySelector('[aria-label^="编辑 OPDS 源"]')).not.toBeNull();
    expect(host.querySelector('[aria-label^="删除源"]')).not.toBeNull();

    // 统一设置中心：进入设置模式隐藏书架左侧树，各分类可直达导入 / WebDAV 同步 / 缓存控件
    await openManage(host);
    expect(libraryRoot(host).classList.contains('is-settings-mode')).toBe(true);
    expect(host.querySelector<HTMLElement>('.lightink-library-nav')?.hidden).toBe(true);
    shownButtonWithText(host, '导入本地书籍');
    host.querySelector<HTMLButtonElement>('[data-manage-anchor="sync"]')?.click();
    shownButtonWithText(host, 'WebDAV 同步');
    host.querySelector<HTMLButtonElement>('[data-manage-anchor="storage"]')?.click();
    shownControl(host, '调整缓存上限');
    shownButtonWithText(host, '清理缓存');
    view.destroy();
  });

  it('opens an OPDS catalog as a lazy nav tree with a cover wall and returns to the shelf', async () => {
    const fiction = navigationEntry({
      id: 'nav-1',
      itemId: 'nav-item-1',
      title: '小说分类',
      navigationUrl: 'https://books.example/opds/fiction',
    });
    const scifi = navigationEntry({
      id: 'nav-2',
      itemId: 'nav-item-2',
      title: '科幻',
      navigationUrl: 'https://books.example/opds/fiction/scifi',
    });
    const browse = vi.fn(async (_sourceId: string, url?: string) => {
      if (url === undefined) return feed({ entries: [entry, fiction] });
      if (url === fiction.navigationUrl) {
        return feed({
          title: '小说',
          entries: [
            { ...entry, id: 'entry-2', itemId: 'item-2', title: '分类小说' },
            scifi,
          ],
        });
      }
      return feed({
        title: '科幻',
        entries: [{ ...entry, id: 'entry-3', itemId: 'item-3', title: '科幻小说' }],
      });
    });
    const base = dependencies();
    const deps = dependencies({ opds: { ...base.opds, browse } });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openCatalog(host);
    expect(libraryRoot(host).dataset.libraryNav).toBe('catalog');
    expect(browse.mock.calls).toEqual([['source-1', undefined]]);
    expect(catalogCoverWallShown(host)).toBe(true);
    expect(catalogDefaultRowsShown(host)).toBe(false);
    expect(shelfFilterShown(host, '全部')).toBe(false);
    expect(shelfFilterShown(host, '在读')).toBe(false);
    expect(host.textContent).toContain('远程漫画');
    expect(itemRow(host, 'item-1').classList.contains('lightink-library-item--cover')).toBe(true);
    expect(
      host.querySelector('.lightink-library-cover-wall [data-item-id="nav-item-1"]'),
    ).toBeNull();

    catalogTreeNode(host, '小说分类').click();
    await settle();
    expect(browse.mock.calls).toEqual([
      ['source-1', undefined],
      ['source-1', 'https://books.example/opds/fiction'],
    ]);
    expect(host.textContent).toContain('分类小说');

    backToShelfControl(host).click();
    await waitForShown(
      () => libraryRoot(host).dataset.libraryNav === 'shelf',
      'catalog did not return to the shelf',
    );
    await waitForShown(() => {
      try {
        return isShown(navButton(host, '全部'));
      } catch {
        return shelfFilterShown(host, '全部');
      }
    }, 'shelf filters did not return');
    expect(catalogCoverWallShown(host)).toBe(true);
    expect(host.textContent).toContain('本地小说');
    expect(isShown(navButton(host, '在读')) || shelfFilterShown(host, '在读')).toBe(true);
    view.destroy();
  });
});

describe('LibraryView sources, manage, and catalog', () => {
  it('hides the library search in the manage section and lists sources in the sources section', async () => {
    const deps = dependencies();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openManage(host);
    const search = host.querySelector<HTMLFormElement>('.lightink-library-search');
    const submit = host.querySelector<HTMLButtonElement>('.lightink-library-search-submit');
    expect(search === null || !isShown(search)).toBe(true);
    expect(submit === null || submit.type === 'submit').toBe(true);

    await openSources(host);
    const sourceRow = host.querySelector('.lightink-library-source-row');
    const sourceChoose = host.querySelector<HTMLButtonElement>('.lightink-library-source');
    expect(sourceRow?.textContent).toContain('测试书库');
    expect(sourceRow?.textContent).not.toContain('https://books.example/opds');
    expect(host.querySelector('.lightink-library-source-url')).toBeNull();
    expect(sourceChoose?.title).toBe('https://books.example/opds');
    sourceChoose?.click();
    await settle();
    expect(libraryRoot(host).dataset.libraryNav).toBe('catalog');
    view.destroy();
  });

  it('does not render per-source smart groups and shows remote books from 远程', async () => {
    const local = localItem();
    const remote: LibraryItem = {
      id: 'opds:source-1:book-12',
      sourceId: 'source-1',
      sourceKind: 'opds',
      title: '远程小说',
      authors: [],
      extension: 'epub',
      availability: 'remote',
      updatedAt: 1,
    };
    const persistedSourceGroup: LibraryGroup = {
      id: 'smart:source:source-1',
      name: '测试书库',
      kind: 'smart',
      rule: { type: 'source', value: 'id:source-1' },
      sortOrder: 20,
    };
    const base = dependencies();
    const deps = dependencies({
      library: {
        ...base.library,
        listItems: vi.fn(async () => [local, remote]),
        listGroups: vi.fn(async () => [persistedSourceGroup]),
      },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expandSmartGroupTypes(host);
    const nav = libraryNav(host);
    expect(nav.querySelector('[data-smart-group-id="smart:source:source-1"]')).toBeNull();
    expect(
      [...nav.querySelectorAll('[data-smart-group-id]')].some((node) =>
        (node.getAttribute('data-smart-group-id') ?? '').startsWith('smart:source:'),
      ),
    ).toBe(false);
    expect(host.querySelector('[data-smart-type="fixed"]')).toBeNull();
    expect(smartGroupButton(host, '远程书籍')).toBeTruthy();

    smartGroupButton(host, '远程书籍').click();
    await settle();
    expect(libraryRoot(host).dataset.libraryNav).toBe('shelf');
    expect(itemRow(host, remote.id).textContent).toContain('远程小说');
    expect(host.querySelector(`[data-item-id="${local.id}"]`)).toBeNull();
    expect(isShown(host.querySelector('.lightink-library-cover-wall'))).toBe(true);

    const choose = host.querySelector<HTMLButtonElement>('.lightink-library-source')!;
    expect(choose.textContent).toContain('测试书库');
    expect(choose.title).toBe('https://books.example/opds');
    expect(choose.closest('.lightink-library-source-row')?.textContent).not.toContain(
      'https://books.example/opds',
    );
    choose.click();
    await settle();
    expect(libraryRoot(host).dataset.libraryNav).toBe('catalog');
    view.destroy();
  });

  it('imports a local book from manage and returns it to the cover wall', async () => {
    const imported = localItem({
      id: 'local:/books/new.epub',
      title: '新导入的书',
      localPath: '/books/new.epub',
      coverUrl: 'https://covers.example/new.jpg',
    });
    let items = [localItem()];
    const base = dependencies();
    const deps = dependencies({
      onImportLocal: vi.fn(async () => imported),
      library: {
        ...base.library,
        listItems: vi.fn(async () => items),
      },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openManage(host);
    shownButtonWithText(host, '导入本地书籍').click();
    items = [localItem(), imported];
    await settle();
    await openMyBooks(host);

    expect(itemRow(host, imported.id).textContent).toContain('新导入的书');
    expect(host.querySelector('.lightink-library-item--cover')).not.toBeNull();
    view.destroy();
  });

  it('adds an OPDS source from the sources section and can open its catalog', async () => {
    const added = { ...source, id: 'source-2', title: '新 OPDS 源', url: 'https://other.example/opds' };
    const addSource = vi.fn(async () => added);
    const listSources = vi.fn(async () => [source, added]);
    const browse = vi.fn(async () => feed());
    const base = dependencies();
    const deps = dependencies({
      opds: { ...base.opds, addSource, listSources, browse },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openSources(host);
    shownControl(host, '添加书库源').click();
    const form = sourceFormOf();
    expect(isShown(form)).toBe(true);
    expect(form.closest('.lightink-library-source-modal')?.parentElement).toBe(document.body);
    (form.elements.namedItem('title') as HTMLInputElement).value = added.title;
    (form.elements.namedItem('url') as HTMLInputElement).value = added.url;
    form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    await settle();

    expect(addSource).toHaveBeenCalledWith(expect.objectContaining({ title: added.title, url: added.url }));
    expect(browse).toHaveBeenCalledWith('source-2', undefined);
    expect(libraryRoot(host).dataset.libraryNav).toBe('catalog');
    expect(catalogCoverWallShown(host)).toBe(true);
    expect(catalogDefaultRowsShown(host)).toBe(false);
    expect(host.textContent).toContain('远程漫画');
    view.destroy();
  });

  it('lets the user change the bounded cache limit on manage', async () => {
    const deps = dependencies();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(isShown(host.querySelector('.lightink-library-cache-summary'))).toBe(false);
    await openManage(host);
    host.querySelector<HTMLButtonElement>('[data-manage-anchor="storage"]')?.click();
    expect(isShown(host.querySelector('.lightink-library-cache-summary'))).toBe(true);
    const limitButton = host.querySelector<HTMLButtonElement>('[aria-label="调整缓存上限"]')!;
    limitButton.click();
    const overlay = document.querySelector<HTMLElement>('.lightink-library-cache-limit-modal')!;
    expect(isShown(overlay)).toBe(true);
    expect(overlay.parentElement).toBe(document.body);
    expect(isShown(host.querySelector('.lightink-library-manage-home'))).toBe(true);
    const form = overlay.querySelector<HTMLFormElement>('.lightink-library-cache-limit-form')!;
    const input = form.elements.namedItem('cacheLimitGiB') as HTMLInputElement;
    const apply = form.querySelector<HTMLButtonElement>('.lightink-library-primary');
    expect(form.querySelector('label')?.classList.contains('lightink-library-field')).toBe(true);
    expect(apply?.textContent).toBe('应用');
    expect(apply?.type).toBe('submit');
    const css = readFileSync(resolve(process.cwd(), 'src/library/library.css'), 'utf-8');
    // 缓存上限表单保持单列堆叠布局：grid 容器，列模板要么省略（默认单列），要么显式 minmax(0, 1fr)
    const cacheFormRule = css.match(/\.lightink-library-cache-limit-form\s*\{([^}]*)\}/);
    expect(cacheFormRule).not.toBeNull();
    expect(cacheFormRule![1]).toMatch(/display:\s*grid/);
    const cacheFormColumns = cacheFormRule![1].match(/grid-template-columns:\s*([^;]+);/);
    if (cacheFormColumns) {
      expect(cacheFormColumns[1].replace(/\s+/g, ' ')).toContain('minmax(0, 1fr)');
    }
    expect(css).not.toMatch(
      /\.lightink-library-cache-limit-form\s*\{[^}]*grid-template-columns:\s*minmax\(150px/,
    );
    expect(css).toMatch(
      /\.lightink-library-cache-limit-actions\s*\{[^}]*grid-template-columns:\s*1fr 1fr/,
    );
    expect(css).toMatch(
      /\.lightink-library-cache-limit-form \.lightink-library-primary,[\s\S]*?white-space:\s*nowrap/,
    );
    input.value = '3.5';
    form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    await settle();

    expect(deps.library.setCacheLimit).toHaveBeenCalledWith(3.5 * 1024 ** 3);
    // 提交成功后弹层关闭，管理首页仍在。
    expect(isShown(overlay)).toBe(false);
    expect(isShown(host.querySelector('.lightink-library-manage-home'))).toBe(true);
    view.destroy();
  });

  it('offers a Markdown editor link from the manage navigation', async () => {
    const onEnterEditor = vi.fn();
    const deps = dependencies({ onEnterEditor });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    // Markdown 编辑入口在设置中心「编辑」分类可达
    expect(isShown(host.querySelector('.lightink-library-editor-entry'))).toBe(false);
    await openManage(host);
    host.querySelector<HTMLButtonElement>('[data-manage-anchor="editor"]')?.click();
    const editor = shownButtonWithText(host, 'Markdown 编辑');
    editor.click();
    expect(onEnterEditor).toHaveBeenCalledTimes(1);
    view.destroy();
  });

  it('adds WebDAV from the source dialog and lists it beside OPDS sources', async () => {
    const onOpenSyncPanel = vi.fn();
    let davSources: OpdsSource[] = [];
    const addSource = vi.fn(async (input) => {
      const saved: OpdsSource = {
        ...webdav,
        title: input.title,
        url: input.url,
        allowHttp: input.allowHttp ?? false,
        credentialRef: input.credential === undefined ? undefined : 'webdav-source-webdav-1',
      };
      davSources = [saved];
      return saved;
    });
    const listSources = vi.fn(async () => davSources);
    const browse = vi.fn(async () =>
      feed({
        title: '漫画柜',
        sourceUrl: webdav.url,
        entries: [entry],
      }),
    );
    const client = webdavSourceClient({ addSource, listSources, browse });
    const deps = dependencies({ webdavSource: client, onOpenSyncPanel });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openSources(host);
    shownControl(host, '添加书库源').click();
    const form = sourceFormOf(host);
    const kind = form.elements.namedItem('kind') as HTMLSelectElement;
    expect(kind).toBeInstanceOf(HTMLSelectElement);
    (form.elements.namedItem('title') as HTMLInputElement).value = 'Shared reading';
    (form.elements.namedItem('url') as HTMLInputElement).value = 'https://dav.example/books/';
    (form.elements.namedItem('token') as HTMLInputElement).value = 'old-token';
    (form.elements.namedItem('allowHttp') as HTMLInputElement).checked = true;
    kind.value = 'webdav';
    kind.dispatchEvent(new Event('change', { bubbles: true }));
    const webdavForm = sourceFormOf(host);
    expect(isShown(webdavForm)).toBe(true);
    expect((webdavForm.elements.namedItem('title') as HTMLInputElement).value).toBe('Shared reading');
    expect((webdavForm.elements.namedItem('url') as HTMLInputElement).value).toBe('https://dav.example/books/');
    expect((webdavForm.elements.namedItem('token') as HTMLInputElement).value).toBe('');
    expect((webdavForm.elements.namedItem('allowHttp') as HTMLInputElement).checked).toBe(false);
    expect(document.activeElement).toBe(webdavForm.elements.namedItem('kind'));
    expect(webdavForm.querySelector('button')?.parentElement?.textContent).toContain('测试连接');
    (webdavForm.elements.namedItem('title') as HTMLInputElement).value = webdav.title;
    (webdavForm.elements.namedItem('url') as HTMLInputElement).value = webdav.url;
    (webdavForm.elements.namedItem('username') as HTMLInputElement).value = 'user';
    (webdavForm.elements.namedItem('password') as HTMLInputElement).value = 'pass';
    webdavForm.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    await settle();

    expect(addSource).toHaveBeenCalledWith(
      expect.objectContaining({
        title: webdav.title,
        url: webdav.url,
        credential: { kind: 'basic', username: 'user', password: 'pass' },
      }),
    );
    expect(browse).toHaveBeenCalledWith('webdav-1', undefined);
    expect(onOpenSyncPanel).not.toHaveBeenCalled();
    expect(libraryRoot(host).dataset.libraryNav).toBe('catalog');
    expect(host.textContent).toContain('远程漫画');

    backToShelfControl(host).click();
    await settle();
    await openSources(host);
    const webdavRow = host.querySelector<HTMLElement>('[data-source-kind="webdav"]');
    expect(webdavRow).not.toBeNull();
    expect(isShown(webdavRow ?? null)).toBe(true);
    expect(webdavRow?.textContent).toContain('Nextcloud');
    view.destroy();
  });

  it('lists multiple WebDAV sources beside OPDS and opens each catalog independently', async () => {
    const second: OpdsSource = {
      ...webdav,
      id: 'webdav-2',
      title: '群晖',
      url: 'https://nas.example/dav',
    };
    const browse = vi.fn(async (sourceId: string) =>
      feed({
        title: sourceId,
        sourceUrl: sourceId === 'webdav-2' ? second.url : webdav.url,
        entries: [
          {
            ...entry,
            id: `${sourceId}-book`,
            itemId: `${sourceId}-item`,
            title: sourceId === 'webdav-2' ? '群晖漫画' : '云端漫画',
          },
        ],
      }),
    );
    const deps = dependencies({
      webdavSource: webdavSourceClient({
        listSources: vi.fn(async () => [webdav, second]),
        browse,
      }),
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openSources(host);
    expect(host.querySelectorAll('.lightink-library-source-row[data-source-kind="webdav"]').length).toBe(
      2,
    );
    expect(host.querySelector('[data-source-kind="opds"]')?.textContent).toContain('测试书库');
    shownButtonWithText(host, 'Nextcloud').click();
    await settle();
    expect(browse).toHaveBeenCalledWith('webdav-1', undefined);
    expect(host.textContent).toContain('云端漫画');
    backToShelfControl(host).click();
    await settle();
    shownButtonWithText(host, '群晖').click();
    await settle();
    expect(browse).toHaveBeenCalledWith('webdav-2', undefined);
    expect(host.textContent).toContain('群晖漫画');
    backToShelfControl(host).click();
    await settle();
    shownButtonWithText(host, '测试书库').click();
    await settle();
    expect(deps.opds.browse).toHaveBeenCalledWith('source-1', undefined);
    view.destroy();
  });

  it('rejects a WebDAV HTTP URL unless Allow HTTP/LAN is checked', async () => {
    const addSource = vi.fn(async () => webdav);
    const deps = dependencies({
      webdavSource: webdavSourceClient({ addSource, listSources: vi.fn(async () => []) }),
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openSources(host);
    shownControl(host, '添加书库源').click();
    const form = sourceFormOf(host);
    (form.elements.namedItem('kind') as HTMLSelectElement).value = 'webdav';
    (form.elements.namedItem('kind') as HTMLSelectElement).dispatchEvent(
      new Event('change', { bubbles: true }),
    );
    const webdavForm = sourceFormOf(host);
    (webdavForm.elements.namedItem('title') as HTMLInputElement).value = '局域网';
    (webdavForm.elements.namedItem('url') as HTMLInputElement).value = 'http://192.168.1.2/dav';
    (webdavForm.elements.namedItem('username') as HTMLInputElement).value = 'user';
    (webdavForm.elements.namedItem('password') as HTMLInputElement).value = 'pass';
    webdavForm.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    await settle();

    expect(addSource).not.toHaveBeenCalled();
    expect(webdavForm.textContent).toContain('HTTP 地址需要勾选允许 HTTP/LAN');
    (webdavForm.elements.namedItem('allowHttp') as HTMLInputElement).checked = true;
    webdavForm.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    await settle();
    expect(addSource).toHaveBeenCalledWith(expect.objectContaining({ allowHttp: true }));
    view.destroy();
  });

  it('shows a WebDAV test-connection failure in the source form', async () => {
    const test = vi.fn(async () => {
      throw new Error('WEBDAV_SOURCE_AUTH_REQUIRED: 鉴权失败');
    });
    const addSource = vi.fn(async () => webdav);
    const deps = dependencies({
      webdavSource: webdavSourceClient({
        test,
        addSource,
        listSources: vi.fn(async () => []),
      }),
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openSources(host);
    shownControl(host, '添加书库源').click();
    const form = sourceFormOf(host);
    (form.elements.namedItem('kind') as HTMLSelectElement).value = 'webdav';
    (form.elements.namedItem('kind') as HTMLSelectElement).dispatchEvent(
      new Event('change', { bubbles: true }),
    );
    const webdavForm = sourceFormOf(host);
    (webdavForm.elements.namedItem('title') as HTMLInputElement).value = webdav.title;
    (webdavForm.elements.namedItem('url') as HTMLInputElement).value = webdav.url;
    shownButtonWithText(webdavForm, '测试连接').click();
    await settle();
    expect(test).toHaveBeenCalled();
    expect(webdavForm.textContent).toContain('鉴权失败');
    expect(addSource).not.toHaveBeenCalled();
    view.destroy();
  });

  it('browses WebDAV directories with OPDS-like breadcrumbs and omits unsupported files', async () => {
    const folder = navigationEntry({
      id: 'nav-books',
      itemId: 'nav-books-item',
      title: '漫画',
      navigationUrl: 'https://dav.example/remote.php/dav/books/',
    });
    const book: OpdsEntry = {
      ...entry,
      id: 'one-piece',
      itemId: 'webdav-item-1',
      title: 'One Piece 01.cbz',
    };
    const browse = vi.fn(async (_sourceId: string, url?: string) => {
      if (url === folder.navigationUrl) {
        return feed({
          title: '漫画',
          sourceUrl: folder.navigationUrl,
          entries: [book],
        });
      }
      return feed({
        title: webdav.title,
        sourceUrl: webdav.url,
        entries: [folder],
      });
    });
    const deps = dependencies({
      webdavSource: webdavSourceClient({ browse }),
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openCatalog(host, 'Nextcloud');
    expect(browse).toHaveBeenCalledWith('webdav-1', undefined);
    expect(host.textContent).toContain('漫画');
    expect(host.textContent).not.toContain('cover.jpg');
    catalogTreeNode(host, '漫画').click();
    await settle();
    expect(browse).toHaveBeenCalledWith('webdav-1', folder.navigationUrl);
    expect(host.textContent).toContain('One Piece 01');
    expect(host.textContent).not.toContain('One Piece 01.cbz');
    const crumbs = host.querySelector('.lightink-library-breadcrumbs');
    expect(crumbs?.textContent).toContain('Nextcloud');
    expect(crumbs?.textContent).toContain('漫画');
    view.destroy();
  });

  it('filters the current WebDAV catalog locally instead of calling OPDS search', async () => {
    const other: OpdsEntry = { ...entry, id: 'entry-2', itemId: 'item-2', title: '本地过滤小说' };
    const browse = vi.fn(async () =>
      feed({ title: webdav.title, sourceUrl: webdav.url, entries: [entry, other] }),
    );
    const deps = dependencies({
      webdavSource: webdavSourceClient({ browse }),
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openCatalog(host, 'Nextcloud');
    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    input.value = '过滤';
    host.querySelector<HTMLFormElement>('.lightink-library-search')!.dispatchEvent(
      new SubmitEvent('submit', { bubbles: true, cancelable: true }),
    );
    await settle();
    expect(deps.opds.search).not.toHaveBeenCalled();
    expect(host.textContent).toContain('本地过滤小说');
    expect(host.textContent).not.toContain('远程漫画');
    input.value = '';
    host.querySelector<HTMLFormElement>('.lightink-library-search')!.dispatchEvent(
      new SubmitEvent('submit', { bubbles: true, cancelable: true }),
    );
    await settle();
    expect(host.textContent).toContain('远程漫画');
    expect(host.textContent).toContain('本地过滤小说');
    view.destroy();
  });

  it('opens a WebDAV catalog book through onOpen with the shared remote source shape', async () => {
    const authenticated = { ...webdav, credentialRef: 'webdav-source-webdav-1' };
    const book: OpdsEntry = {
      id: 'one-piece',
      itemId: 'webdav-item-1',
      title: 'One Piece 01.cbz',
      authors: [],
      links: [
        {
          href: 'https://dav.example/remote.php/dav/One%20Piece%2001.cbz',
          rel: 'http://opds-spec.org/acquisition',
          mediaType: 'application/vnd.comicbook+zip',
          extension: 'cbz',
          acquisition: true,
        },
      ],
    };
    const browse = vi.fn(async () =>
      feed({ title: authenticated.title, sourceUrl: authenticated.url, entries: [book] }),
    );
    const deps = dependencies({
      webdavSource: webdavSourceClient({
        listSources: vi.fn(async () => [authenticated]),
        browse,
      }),
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openCatalog(host, 'Nextcloud');
    itemRow(host, 'webdav-item-1').click();
    await settle();
    const pane = host.querySelector('.lightink-library-detail');
    expect(pane instanceof HTMLElement && isShown(pane)).toBe(true);
    shownButtonWithText(pane!, '打开阅读').click();
    await settle();
    expect(deps.onOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        item: expect.objectContaining({
          id: 'webdav-item-1',
          sourceId: 'webdav-1',
          sourceKind: 'webdav',
        }),
        acquisition: expect.objectContaining({
          href: 'https://dav.example/remote.php/dav/One%20Piece%2001.cbz',
        }),
        source: {
          url: authenticated.url,
          allowHttp: false,
          credentialRef: 'webdav-source-webdav-1',
        },
      }),
      expect.anything(),
    );
    expect(JSON.stringify(vi.mocked(deps.onOpen).mock.calls[0]?.[0])).not.toMatch(
      /password|token|secret/i,
    );
    view.destroy();
  });

  it('caches a WebDAV catalog book through onCache with the shared remote source shape', async () => {
    const authenticated = { ...webdav, credentialRef: 'webdav-source-webdav-1' };
    const book: OpdsEntry = {
      id: 'one-piece',
      itemId: 'webdav-item-1',
      title: 'One Piece 01.cbz',
      authors: [],
      links: [
        {
          href: 'https://dav.example/remote.php/dav/One%20Piece%2001.cbz',
          rel: 'http://opds-spec.org/acquisition',
          mediaType: 'application/vnd.comicbook+zip',
          extension: 'cbz',
          acquisition: true,
        },
      ],
    };
    const browse = vi.fn(async () =>
      feed({ title: authenticated.title, sourceUrl: authenticated.url, entries: [book] }),
    );
    const deps = dependencies({
      webdavSource: webdavSourceClient({
        listSources: vi.fn(async () => [authenticated]),
        browse,
      }),
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openCatalog(host, 'Nextcloud');
    itemRow(host, 'webdav-item-1').click();
    await settle();
    const pane = host.querySelector('.lightink-library-detail');
    shownButtonWithText(pane!, '缓存整本').click();
    await settle();
    expect(deps.onCache).toHaveBeenCalledWith(
      expect.objectContaining({
        item: expect.objectContaining({
          id: 'webdav-item-1',
          sourceKind: 'webdav',
        }),
        acquisition: expect.objectContaining({
          href: 'https://dav.example/remote.php/dav/One%20Piece%2001.cbz',
        }),
        source: {
          url: authenticated.url,
          allowHttp: false,
          credentialRef: 'webdav-source-webdav-1',
        },
      }),
      expect.anything(),
    );
    view.destroy();
  });

  it('deletes a WebDAV source without touching OPDS sources or the sync panel', async () => {
    const onOpenSyncPanel = vi.fn();
    const removeSource = vi.fn(async () => undefined);
    const deps = dependencies({
      webdavSource: webdavSourceClient({ removeSource }),
      onOpenSyncPanel,
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openSources(host);
    host.querySelector<HTMLButtonElement>('[aria-label="删除源: Nextcloud"]')!.click();
    await settle();
    expect(document.querySelector('.lightink-confirm-dialog')?.textContent).toContain('Nextcloud');
    await confirmRemoveDialog();
    expect(removeSource).toHaveBeenCalledWith('webdav-1');
    expect(host.querySelector('[data-source-kind="webdav"]')).toBeNull();
    expect(host.querySelector('[data-source-kind="opds"]')?.textContent).toContain('测试书库');
    expect(onOpenSyncPanel).not.toHaveBeenCalled();
    view.destroy();
  });

  it('keeps a catalog source after cancelling the delete confirm', async () => {
    const base = dependencies();
    const removeSource = vi.fn(async () => undefined);
    const deps = dependencies({
      opds: { ...base.opds, removeSource },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openSources(host);
    host.querySelector<HTMLButtonElement>('[aria-label="删除源: 测试书库"]')!.click();
    await settle();
    expect(document.querySelector('.lightink-confirm-dialog')?.textContent).toContain('测试书库');
    await cancelRemoveDialog();

    expect(removeSource).not.toHaveBeenCalled();
    expect(host.querySelector('[data-source-kind="opds"]')).not.toBeNull();
    view.destroy();
  });

  it('preserves or clears a WebDAV credential from the shared source form', async () => {
    const authenticated = { ...webdav, credentialRef: 'webdav-source-webdav-1' };
    const addSource = vi.fn(async (input) => ({
      ...authenticated,
      title: input.title,
      credentialRef: input.clearCredential === true ? undefined : authenticated.credentialRef,
    }));
    const listSources = vi.fn(async () => [authenticated]);
    const deps = dependencies({
      webdavSource: webdavSourceClient({ addSource, listSources }),
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openSources(host);
    host.querySelector<HTMLButtonElement>('[aria-label^="编辑 WebDAV"]')!.click();
    const form = sourceFormOf(host);
    expect((form.elements.namedItem('auth') as HTMLSelectElement).value).toBe('keep');
    form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    await settle();
    expect(addSource).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'webdav-1',
        credentialRef: 'webdav-source-webdav-1',
        clearCredential: undefined,
        credential: undefined,
      }),
    );

    host.querySelector<HTMLButtonElement>('[aria-label^="编辑 WebDAV"]')!.click();
    const again = sourceFormOf(host);
    (again.elements.namedItem('auth') as HTMLSelectElement).value = 'none';
    again.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    await settle();
    expect(addSource).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 'webdav-1',
        credentialRef: undefined,
        clearCredential: true,
      }),
    );
    view.destroy();
  });

  it('offers a WebDAV sync action from the manage navigation', async () => {
    const onOpenSyncPanel = vi.fn();
    const deps = dependencies({ onOpenSyncPanel });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    // WebDAV 同步入口在设置中心「同步」分类可达
    expect(isShown(host.querySelector('.lightink-library-sync-entry'))).toBe(false);
    await openManage(host);
    host.querySelector<HTMLButtonElement>('[data-manage-anchor="sync"]')?.click();
    const sync = shownButtonWithText(host, 'WebDAV 同步');
    sync.click();
    expect(onOpenSyncPanel).toHaveBeenCalledTimes(1);
    view.destroy();
  });

  it('preserves an existing OPDS credential unless the user changes authentication', async () => {
    const authenticated = { ...source, credentialRef: 'credential-1' };
    const addSource = vi.fn(async () => authenticated);
    const listSources = vi.fn(async () => [authenticated]);
    const base = dependencies();
    const deps = dependencies({
      opds: { ...base.opds, addSource, listSources },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openSources(host);
    host.querySelector<HTMLButtonElement>('[aria-label^="编辑 OPDS 源"]')!.click();
    const form = sourceFormOf();
    expect((form.elements.namedItem('auth') as HTMLSelectElement).value).toBe('keep');
    form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    await settle();

    expect(addSource).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'source-1',
        credentialRef: 'credential-1',
        clearCredential: undefined,
        credential: undefined,
      }),
    );
    view.destroy();
  });

  it('edits an OPDS source and explicitly clears its stored credential', async () => {
    const authenticated = { ...source, credentialRef: 'credential-1' };
    const addSource = vi.fn(async (input) => ({
      ...authenticated,
      title: input.title,
      url: input.url,
      credentialRef: undefined,
    }));
    const listSources = vi
      .fn()
      .mockResolvedValueOnce([authenticated])
      .mockResolvedValueOnce([{ ...authenticated, title: '更新后的书库', credentialRef: undefined }]);
    const base = dependencies();
    const deps = dependencies({
      opds: { ...base.opds, addSource, listSources },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openSources(host);
    host.querySelector<HTMLButtonElement>('[aria-label^="编辑 OPDS 源"]')!.click();
    const form = sourceFormOf();
    (form.elements.namedItem('title') as HTMLInputElement).value = '更新后的书库';
    (form.elements.namedItem('auth') as HTMLSelectElement).value = 'none';
    form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    await settle();

    expect(addSource).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'source-1',
        title: '更新后的书库',
        credentialRef: undefined,
        clearCredential: true,
      }),
    );
    view.destroy();
  });

  it('switches source, pages, searches, opens an item, and supports keyboard navigation', async () => {
    const deps = dependencies();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(host.textContent).toContain('本地小说');
    await openCatalog(host);
    expect(deps.opds.browse).toHaveBeenCalledWith('source-1', undefined);
    expect(catalogCoverWallShown(host)).toBe(true);
    expect(catalogDefaultRowsShown(host)).toBe(false);
    expect(host.textContent).toContain('远程漫画');

    shownButtonWithText(host, '下一页').click();
    await settle();
    expect(deps.opds.browse).toHaveBeenCalledWith(
      'source-1',
      'https://books.example/opds?page=2',
    );

    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    input.value = '漫画';
    host.querySelector<HTMLFormElement>('.lightink-library-search')!.dispatchEvent(
      new SubmitEvent('submit', { bubbles: true, cancelable: true }),
    );
    await settle();
    expect(deps.opds.search).toHaveBeenCalledWith(
      'source-1',
      '漫画',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    const list = host.querySelector<HTMLElement>('.lightink-library-items')!;
    list.focus();
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await settle();
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(deps.onOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        item: expect.objectContaining({ id: 'item-1' }),
        acquisition: expect.objectContaining({ href: 'https://books.example/book.cbz' }),
        source: { url: source.url, allowHttp: source.allowHttp },
      }),
      expect.anything(),
    );
    expect(view.visible).toBe(false);
  });

  it('debounces live OPDS catalog search and treats a CJK character as enough to search', async () => {
    const deps = dependencies();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    await openCatalog(host);

    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    input.value = '漫';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise<void>((resolve) => setTimeout(resolve, 400));
    expect(deps.opds.search).toHaveBeenCalledWith(
      'source-1',
      '漫',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    vi.mocked(deps.opds.search).mockClear();
    input.value = 'X';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise<void>((resolve) => setTimeout(resolve, 400));
    expect(deps.opds.search).not.toHaveBeenCalled();

    host.querySelector<HTMLFormElement>('.lightink-library-search')!.dispatchEvent(
      new SubmitEvent('submit', { bubbles: true, cancelable: true }),
    );
    await settle();
    expect(deps.opds.search).toHaveBeenCalledWith(
      'source-1',
      'X',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    view.destroy();
  });

  it('returns a cleared OPDS search to the directory that was open before it', async () => {
    const folder = navigationEntry({
      id: 'nav-fiction',
      itemId: 'nav-fiction-item',
      title: '小说分类',
      navigationUrl: 'https://books.example/opds/fiction',
    });
    const nested: OpdsEntry = {
      ...entry,
      id: 'nested',
      itemId: 'nested-item',
      title: '分类小说',
    };
    const browse = vi.fn(async (_sourceId: string, url?: string) => {
      if (url === folder.navigationUrl) {
        return feed({
          title: '小说分类',
          sourceUrl: folder.navigationUrl,
          entries: [nested],
        });
      }
      return feed({ entries: [folder] });
    });
    const search = vi.fn(async () =>
      feed({
        title: '搜索结果',
        sourceUrl: 'https://books.example/search?q=漫',
        entries: [entry],
      }),
    );
    const base = dependencies();
    const deps = dependencies({ opds: { ...base.opds, browse, search } });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    await openCatalog(host);

    catalogTreeNode(host, '小说分类').click();
    await settle();
    expect(host.textContent).toContain('分类小说');
    const browseCalls = browse.mock.calls.length;

    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    input.value = '漫';
    host.querySelector<HTMLFormElement>('.lightink-library-search')!.dispatchEvent(
      new SubmitEvent('submit', { bubbles: true, cancelable: true }),
    );
    await settle();
    expect(search).toHaveBeenCalled();
    expect(host.textContent).toContain('远程漫画');
    expect(host.textContent).not.toContain('分类小说');

    shownControl(host, '清除').click();
    await settle();
    expect(browse.mock.calls.length).toBeGreaterThan(browseCalls);
    expect(browse).toHaveBeenLastCalledWith('source-1', folder.navigationUrl);
    expect(host.textContent).toContain('分类小说');
    expect(host.textContent).not.toContain('远程漫画');
    view.destroy();
  });

  it('appends the next catalog page from the load-more control without replacing the first page', async () => {
    const pageTwo: OpdsEntry = {
      ...entry,
      id: 'entry-2',
      itemId: 'item-2',
      title: '第二页漫画',
    };
    const browse = vi
      .fn()
      .mockResolvedValueOnce(feed({ nextUrl: 'https://books.example/opds?page=2' }))
      .mockResolvedValueOnce(feed({ entries: [pageTwo] }));
    const base = dependencies();
    const deps = dependencies({ opds: { ...base.opds, browse } });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    await openCatalog(host);

    expect(host.textContent).toContain('远程漫画');
    const more = host.querySelector<HTMLButtonElement>('.lightink-library-catalog-more');
    expect(more).not.toBeNull();
    more!.click();
    await settle();
    expect(browse).toHaveBeenCalledWith('source-1', 'https://books.example/opds?page=2');
    expect(host.textContent).toContain('远程漫画');
    expect(host.textContent).toContain('第二页漫画');

    host.querySelector<HTMLButtonElement>('.lightink-library-group[data-catalog-key=""]')!.click();
    await settle();
    expect(browse).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain('远程漫画');
    expect(host.textContent).toContain('第二页漫画');
    view.destroy();
  });

  it('keeps earlier catalog pages when the header next control loads more', async () => {
    const pageTwo: OpdsEntry = {
      ...entry,
      id: 'entry-2',
      itemId: 'item-2',
      title: '第二页漫画',
    };
    const browse = vi
      .fn()
      .mockResolvedValueOnce(feed({ nextUrl: 'https://books.example/opds?page=2' }))
      .mockResolvedValueOnce(
        feed({
          entries: [pageTwo],
          nextUrl: 'https://books.example/opds?page=3',
        }),
      );
    const base = dependencies();
    const deps = dependencies({ opds: { ...base.opds, browse } });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    await openCatalog(host);

    shownButtonWithText(host, '下一页').click();
    await settle();
    expect(browse).toHaveBeenCalledWith('source-1', 'https://books.example/opds?page=2');
    expect(host.textContent).toContain('远程漫画');
    expect(host.textContent).toContain('第二页漫画');
    view.destroy();
  });

  it('follows OPDS rel=next after search so later pages stream in without a click', async () => {
    const pageTwo: OpdsEntry = {
      ...entry,
      id: 'entry-2',
      itemId: 'item-2',
      title: '搜索第二页',
    };
    const browse = vi
      .fn()
      .mockResolvedValueOnce(feed({ nextUrl: 'https://books.example/opds?page=2' }))
      .mockResolvedValueOnce(feed({ entries: [pageTwo] }));
    const search = vi.fn(async () =>
      feed({
        title: '搜索结果',
        nextUrl: 'https://books.example/search?q=漫&page=2',
        entries: [entry],
      }),
    );
    const base = dependencies();
    const deps = dependencies({ opds: { ...base.opds, browse, search } });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    await openCatalog(host);

    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    input.value = '漫';
    host.querySelector<HTMLFormElement>('.lightink-library-search')!.dispatchEvent(
      new SubmitEvent('submit', { bubbles: true, cancelable: true }),
    );
    await settle();
    expect(search).toHaveBeenCalled();
    expect(browse).toHaveBeenCalledWith(
      'source-1',
      'https://books.example/search?q=漫&page=2',
    );
    expect(host.textContent).toContain('远程漫画');
    expect(host.textContent).toContain('搜索第二页');
    view.destroy();
  });

  it('does not append an in-flight browse page onto later search results', async () => {
    const browsePageTwo: OpdsEntry = {
      ...entry,
      id: 'browse-2',
      itemId: 'browse-2',
      title: '浏览第二页',
    };
    const searchPageTwo: OpdsEntry = {
      ...entry,
      id: 'search-2',
      itemId: 'search-2',
      title: '搜索第二页',
    };
    let resolveBrowsePage: ((value: OpdsFeed) => void) | undefined;
    const browse = vi
      .fn()
      .mockResolvedValueOnce(feed({ nextUrl: 'https://books.example/opds?page=2' }))
      .mockImplementationOnce(
        () =>
          new Promise<OpdsFeed>((resolve) => {
            resolveBrowsePage = resolve;
          }),
      )
      .mockResolvedValueOnce(feed({ entries: [searchPageTwo] }));
    const search = vi.fn(async () =>
      feed({
        title: '搜索结果',
        nextUrl: 'https://books.example/search?q=漫&page=2',
        entries: [{ ...entry, title: '搜索第一页' }],
      }),
    );
    const base = dependencies();
    const deps = dependencies({ opds: { ...base.opds, browse, search } });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    await openCatalog(host);

    host.querySelector<HTMLButtonElement>('.lightink-library-catalog-more')!.click();
    await settle();
    expect(browse).toHaveBeenCalledWith('source-1', 'https://books.example/opds?page=2');

    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    input.value = '漫';
    host.querySelector<HTMLFormElement>('.lightink-library-search')!.dispatchEvent(
      new SubmitEvent('submit', { bubbles: true, cancelable: true }),
    );
    await settle();
    expect(host.textContent).toContain('搜索第一页');
    expect(browse).toHaveBeenCalledWith(
      'source-1',
      'https://books.example/search?q=漫&page=2',
    );

    resolveBrowsePage?.(feed({ entries: [browsePageTwo] }));
    await settle();
    expect(host.textContent).not.toContain('浏览第二页');
    expect(host.textContent).toContain('搜索第一页');
    expect(host.textContent).toContain('搜索第二页');
    view.destroy();
  });

  it('renders OPDS 2 groups and opens grouped navigation entries', async () => {
    const groupedBook: OpdsEntry = {
      ...entry,
      id: 'group-book',
      itemId: 'group-book-item',
      title: '分组内图书',
    };
    const groupedNavigation: OpdsEntry = {
      id: 'group-navigation',
      itemId: 'group-navigation-item',
      title: '更多小说',
      authors: [],
      links: [],
      kind: 'navigation',
      navigationUrl: 'https://books.example/opds/fiction',
    };
    const browse = vi
      .fn()
      .mockResolvedValueOnce(
        feed({
          format: 'opds2',
          groups: [
            {
              title: '小说',
              publications: [groupedBook],
              navigation: [groupedNavigation],
            },
          ],
        }),
      )
      .mockResolvedValue(feed());
    const base = dependencies();
    const deps = dependencies({ opds: { ...base.opds, browse } });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openCatalog(host);
    expect(host.querySelector('.lightink-library-opds-group-title')?.textContent).toBe('小说');
    expect(catalogCoverWallShown(host)).toBe(true);
    expect(host.textContent).toContain('分组内图书');
    catalogTreeNode(host, '更多小说').click();
    await settle();
    expect(browse).toHaveBeenLastCalledWith(
      'source-1',
      'https://books.example/opds/fiction',
    );
    view.destroy();
  });

  it('exposes a retry action after an offline browse failure', async () => {
    const browse = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(feed());
    const deps = dependencies({ opds: { ...dependencies().opds, browse } });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openCatalog(host);
    expect(host.textContent).toContain('offline');
    const status = libraryRoot(host).querySelector<HTMLElement>('.lightink-library-status')!;
    expect(status.dataset.status).toBe('error');
    expect(status.querySelector('.lightink-library-status-hint')?.textContent).toBe(
      '请检查网络连接后重试。',
    );
    expect(status.querySelector('.lightink-library-status-shimmer')).toBeNull();
    shownButtonWithText(host, '重试').click();
    await settle();
    expect(browse).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain('远程漫画');
  });

  it('shows a shimmer skeleton while an unpainted catalog is loading', async () => {
    let resolveBrowse: ((value: OpdsFeed) => void) | undefined;
    const browse = vi.fn(
      () =>
        new Promise<OpdsFeed>((resolve) => {
          resolveBrowse = resolve;
        }),
    );
    const deps = dependencies({ opds: { ...dependencies().opds, browse } });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    await openSources(host);
    shownButtonWithText(host, '测试书库').click();
    await settle();
    const status = libraryRoot(host).querySelector<HTMLElement>('.lightink-library-status')!;
    expect(status.dataset.status).toBe('loading');
    expect(status.querySelector('.lightink-library-status-shimmer')).not.toBeNull();
    resolveBrowse?.(feed());
    await settle();
    expect(host.querySelector('.lightink-library-status-shimmer')).toBeNull();
    expect(itemRow(host, 'item-1')).toBeTruthy();
    view.destroy();
  });

  it('keeps a source-save failure on the inline form status without a duplicate notify', async () => {
    const addSource = vi.fn(async () => {
      throw new Error('save failed');
    });
    const base = dependencies();
    const deps = dependencies({
      opds: { ...base.opds, addSource },
      library: { ...base.library, listItems: vi.fn(async () => [localItem()]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    await openSources(host);
    shownControl(host, '添加书库源').click();
    const form = sourceFormOf(host);
    (form.elements.namedItem('title') as HTMLInputElement).value = '坏书库';
    (form.elements.namedItem('url') as HTMLInputElement).value = 'https://bad.example/opds';
    form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    await settle();
    const status = form.querySelector<HTMLElement>('.lightink-library-source-form-status')!;
    expect(isShown(status)).toBe(true);
    expect(status.dataset.status).toBe('error');
    expect(status.textContent).toContain('save failed');
    expect(deps.notify).not.toHaveBeenCalled();
    view.destroy();
  });

  it('does not flash 正在加载… on catalog paging, refresh, or search when covers are already painted', async () => {
    let resolvePage: ((value: OpdsFeed) => void) | undefined;
    let resolveRefresh: ((value: OpdsFeed) => void) | undefined;
    let resolveSearch: ((value: OpdsFeed) => void) | undefined;
    const browse = vi
      .fn()
      .mockResolvedValueOnce(feed({ nextUrl: 'https://books.example/opds?page=2' }))
      .mockImplementationOnce(
        () =>
          new Promise<OpdsFeed>((resolve) => {
            resolvePage = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<OpdsFeed>((resolve) => {
            resolveRefresh = resolve;
          }),
      );
    const search = vi.fn(
      () =>
        new Promise<OpdsFeed>((resolve) => {
          resolveSearch = resolve;
        }),
    );
    const base = dependencies();
    const deps = dependencies({ opds: { ...base.opds, browse, search } });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openCatalog(host);
    expect(itemRow(host, 'item-1')).toBeTruthy();

    shownButtonWithText(host, '下一页').click();
    await settle();
    expect(itemRow(host, 'item-1')).toBeTruthy();
    expect(host.textContent).not.toContain('正在加载…');
    resolvePage?.(
      feed({
        title: '第二页',
        entries: [{ ...entry, id: 'entry-2', itemId: 'item-2', title: '第二页漫画' }],
      }),
    );
    await settle();
    expect(host.textContent).toContain('第二页漫画');

    const refreshing = view.refresh();
    await settle();
    expect(host.querySelector('[data-item-id="item-1"]')).not.toBeNull();
    expect(host.textContent).not.toContain('正在加载…');
    resolveRefresh?.(feed());
    await refreshing;
    expect(host.textContent).toContain('远程漫画');

    const input = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    input.value = '漫画';
    host.querySelector<HTMLFormElement>('.lightink-library-search')!.dispatchEvent(
      new SubmitEvent('submit', { bubbles: true, cancelable: true }),
    );
    await settle();
    expect(host.querySelector('[data-item-id="item-1"]')).not.toBeNull();
    expect(host.textContent).not.toContain('正在加载…');
    expect(host.textContent).not.toContain('正在搜索…');
    resolveSearch?.(feed({ title: '搜索结果', entries: [{ ...entry, title: '搜索漫画' }] }));
    await settle();
    expect(host.textContent).toContain('搜索漫画');
    view.destroy();
  });

  it('keeps painted catalog covers and offers retry when a later browse fails', async () => {
    const browse = vi
      .fn()
      .mockResolvedValueOnce(feed())
      .mockRejectedValueOnce(new Error('offline'));
    const deps = dependencies({ opds: { ...dependencies().opds, browse } });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openCatalog(host);
    expect(itemRow(host, 'item-1')).toBeTruthy();

    await view.refresh();
    expect(itemRow(host, 'item-1')).toBeTruthy();
    expect(host.textContent).toContain('offline');
    expect(host.textContent).not.toContain('正在加载…');
    shownButtonWithText(host, '重试');
    view.destroy();
  });

  it('applies an independent shelf theme and can switch it without the editor key', async () => {
    const store: Record<string, string> = {};
    const themeStorage = {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => {
        store[key] = value;
      },
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies({ themeStorage }));
    await view.show();
    await openManage(host);

    const root = libraryRoot(host);
    expect(root.dataset.libraryTheme).toBe('gallery');
    expect(root.style.getPropertyValue('--lightink-bg')).toBe('');
    expect(host.querySelector('.lightink-library-header .lightink-library-theme-swatches')).toBeNull();
    expect(host.querySelector('.lightink-library-manage-panel .lightink-library-appearance')).toBeTruthy();
    expect(host.querySelector('.lightink-library-appearance-hint')?.textContent).toContain('书架');
    const swatches = host.querySelectorAll<HTMLButtonElement>(
      '.lightink-library-manage-panel .lightink-library-theme-swatch',
    );
    expect(swatches).toHaveLength(5);
    const ink = [...swatches].find((button) => button.dataset.libraryThemeId === 'ink');
    expect(ink).toBeTruthy();
    expect(ink!.hasAttribute('data-library-theme')).toBe(false);
    ink!.click();
    expect(root.dataset.libraryTheme).toBe('ink');
    expect(root.style.getPropertyValue('--lightink-bg')).toBe('');
    expect(store['lightink.library.theme']).toBe('ink');
    expect(store['lightink.theme']).toBeUndefined();
    expect(store['lightink.reader.theme']).toBeUndefined();
    view.destroy();
  });

  it('offers a dedicated reader prefs block to hide the progress bar', async () => {
    const store: Record<string, string> = {};
    const readerPrefsStorage = {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => {
        store[key] = value;
      },
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies({ readerPrefsStorage }));
    await view.show();
    await openManage(host);

    const section = host.querySelector('.lightink-library-manage-panel .lightink-library-reader-prefs');
    expect(section).toBeTruthy();
    expect(section?.querySelector('h2')?.textContent).toBe('阅读偏好');
    expect(section?.querySelector('p')?.textContent).toContain('进度条');
    const input = host.querySelector<HTMLInputElement>(
      '.lightink-library-reader-prefs input[name="showProgressBar"]',
    );
    expect(input?.checked).toBe(true);
    expect(host.textContent).toContain('显示进度条');
    expect(document.documentElement.dataset.readerProgressBar).toBe('on');

    input!.checked = false;
    input!.dispatchEvent(new Event('change', { bubbles: true }));
    expect(store['lightink.reader.prefs']).toContain('"showProgressBar":false');
    expect(document.documentElement.dataset.readerProgressBar).toBe('off');
    expect(store['lightink.reader.typography']).toBeUndefined();
    expect(store['lightink.reader.theme']).toBeUndefined();
    expect(store['lightink.library.theme']).toBeUndefined();

    store['lightink.reader.prefs'] = JSON.stringify({ showProgressBar: true });
    view.retranslate();
    expect(input!.checked).toBe(true);
    expect(document.documentElement.dataset.readerProgressBar).toBe('on');
    store['lightink.reader.prefs'] = JSON.stringify({ showProgressBar: false });
    window.dispatchEvent(
      new CustomEvent('lightink:syncable-storage-change', {
        detail: { key: 'lightink.reader.prefs' },
      }),
    );
    expect(input!.checked).toBe(false);
    expect(document.documentElement.dataset.readerProgressBar).toBe('off');
    view.destroy();
  });

  it('does not project progress onto unopened OPDS catalog entries', async () => {
    const getProgress = vi.fn((_item, options) =>
      options?.catalogEntry === true
        ? null
        : { status: 'in-progress' as const, unit: 'page' as const, index: 9, ratio: 0, percent: 88 },
    );
    const deps = dependencies({ getProgress });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    getProgress.mockClear();
    await openCatalog(host);
    expect(catalogCoverWallShown(host)).toBe(true);

    expect(getProgress).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'item-1' }),
      { catalogEntry: true },
    );
    expect(host.textContent).toContain('远程漫画');
    expect(host.textContent).not.toContain('已读');
    expect(host.textContent).not.toContain('%');
    expect(host.querySelector('[data-progress-status]')).toBeNull();
    expect(host.querySelector('.lightink-library-item-progress')).toBeNull();
    view.destroy();
  });

  it('shows real catalog progress only when the projection returns in-progress', async () => {
    const getProgress = vi.fn(() => ({
      status: 'in-progress' as const,
      unit: 'page' as const,
      index: 12,
      ratio: 0,
      percent: 30,
    }));
    const deps = dependencies({ getProgress });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openCatalog(host);

    expect(catalogCoverWallShown(host)).toBe(true);
    const row = itemRow(host, 'item-1');
    expect(row.dataset.progressStatus).toBe('in-progress');
    expect(row.textContent).toContain('第 12 页');
    expect(row.textContent).toContain('已读 30%');
    view.destroy();
  });

  it('renders bindLibraryProgress records with unit/index, not a locationKind adapter', async () => {
    const store: Record<string, string> = {};
    const storage: ProgressStorage = {
      getItem: (key) => store[key] ?? null,
      setItem: (key, value) => {
        store[key] = value;
      },
    };
    const unread = localItem();
    const comicPath = '/comics/bound.cbz';
    const comic = comicItem({
      id: 'local:/comics/bound.cbz',
      title: '续读漫画',
      localPath: comicPath,
      pageCount: 40,
    });
    saveReadingProgress(storage, comicPath, {
      version: 2,
      kind: 'page',
      index: 12,
      ratio: 0,
      updatedAt: 1,
    });
    saveLibraryProgressAlias(storage, comic.id, comicPath);
    const base = dependencies();
    const deps = dependencies({
      getProgress: bindLibraryProgress(storage),
      library: {
        ...base.library,
        listItems: vi.fn(async () => [unread, comic]),
      },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const unreadRow = itemRow(host, unread.id);
    const comicRow = itemRow(host, comic.id);
    expect(unreadRow.dataset.progressStatus).toBe('not-started');
    expect(unreadRow.textContent).toContain('未开始');
    expect(unreadRow.textContent).not.toContain('0%');
    expect(comicRow.dataset.progressStatus).toBe('in-progress');
    expect(comicRow.textContent).toContain('第 12 页');
    expect(comicRow.textContent).not.toContain('已读 30%');

    await openCatalog(host);
    expect(host.textContent).toContain('远程漫画');
    expect(host.querySelector('[data-item-id="item-1"]')?.textContent).not.toContain('已读');
    expect(
      host.querySelector<HTMLElement>('[data-item-id="item-1"]')?.dataset.progressStatus,
    ).toBeUndefined();
    view.destroy();
  });
});

describe('LibraryView shelf collections', () => {
  const seriesStem = '地狱模式';

  function seriesNovel(overrides: Partial<LibraryItem> = {}): LibraryItem {
    return localItem({
      id: 'local:/ebook/hell-01.epub',
      title: `${seriesStem} - 01`,
      authors: ['海猫'],
      localPath: '/ebook/文库版/地狱模式 - 01.epub',
      extension: 'epub',
      ...overrides,
    });
  }

  it('keeps the six shelf filters as non-editable filters when collections exist', async () => {
    const novel = seriesNovel();
    const { deps } = collectionDependencies({
      items: [novel],
      seriesStemByItemId: { [novel.id]: seriesStem },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    await organizeShelf(host);

    for (const [label, shelfGroup] of [
      ['全部', 'all'],
      ['在读', 'in-progress'],
      ['读完', 'finished'],
      ['未读', 'unread'],
      ['文字书', 'text'],
      ['漫画', 'comic'],
    ] as const) {
      const filter = groupButton(host, label);
      expect(filter.dataset.shelfGroup).toBe(shelfGroup);
      expect(filter.dataset.libraryGroupId).toBeUndefined();
      expect(filter.closest('.lightink-library-filter-list')).not.toBeNull();
      expect(filter.closest('.lightink-library-group-list')).toBeNull();
      filter.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 8, clientY: 8 }),
      );
      await settle();
      expect(document.querySelector('.lightink-context-menu')).toBeNull();
    }

    expect(() => collectionButton(host, '海猫')).toThrow(/collection button not found/);
    expect(() => collectionButton(host, '系列')).toThrow(/collection button not found/);
    expect(() => collectionButton(host, '作者')).toThrow(/collection button not found/);

    groupButton(host, '文字书').click();
    await settle();
    expect(itemRow(host, novel.id).textContent).toContain(`${seriesStem} - 01`);
    groupButton(host, '漫画').click();
    await settle();
    expect(host.querySelector(`[data-item-id="${novel.id}"]`)).toBeNull();
    groupButton(host, '未读').click();
    await settle();
    expect(itemRow(host, novel.id)).toBeTruthy();
    view.destroy();
  });

  it('derives no author or series smart groups from a single book and opens a page-level new-group dialog', async () => {
    const novel = seriesNovel({
      authors: ['ハム男', '藻'],
      localPath: '/ebook/藻 - 01.epub',
    });
    const { deps } = collectionDependencies({
      items: [novel],
      seriesStemByItemId: { [novel.id]: '藻' },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    await organizeShelf(host);

    // 单本书不产生作者/系列智能分组（计数不足）：带前缀的完整智能组标签在导航与分组树中都不出现，
    // 裸名断言无法锁定该行为（真实标签为「作者：{name}」「系列：{name}」）
    for (const name of ['藻', 'ハム男']) {
      expect(() => collectionButton(host, name)).toThrow(/collection button not found/);
    }
    for (const label of ['作者：藻', '作者：ハム男', '系列：藻']) {
      expect(() => smartGroupButton(host, label)).toThrow(/smart group nav item not found/);
    }
    const navText = libraryNav(host).textContent ?? '';
    expect(navText).not.toContain('作者：藻');
    expect(navText).not.toContain('作者：ハム男');
    expect(navText).not.toContain('系列：藻');

    await startCreateGroup(host);
    const overlay = document.querySelector('.lightink-library-group-modal');
    expect(overlay).toBeInstanceOf(HTMLElement);
    expect(overlay?.parentElement).toBe(document.body);
    expect(libraryRoot(host).contains(overlay)).toBe(false);
    expect(overlay?.hasAttribute('hidden')).toBe(false);
    expect(isShown(overlay)).toBe(true);
    expect(groupFormOf().elements.namedItem('name')).toBeInstanceOf(HTMLInputElement);
    view.destroy();
  });

  it('creates a nested user collection and keeps a book in more than one collection', async () => {
    const novel = seriesNovel();
    const { deps, library } = collectionDependencies({ items: [novel] });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await startCreateGroup(host);
    await submitGroupForm(host, { name: '作者' });
    expect(library.createGroup).toHaveBeenCalledWith('作者', undefined);
    const parentId =
      collectionButton(host, '作者').dataset.libraryGroupId ??
      collectionButton(host, '作者').dataset.groupId;

    await startCreateGroup(host);
    await submitGroupForm(host, { name: '海猫', parentId });
    expect(library.createGroup).toHaveBeenCalledWith('海猫', parentId);
    const listed = await library.listGroups!();
    expect(listed.find((group) => group.name === '海猫')?.parentId).toBe(parentId);
    const childWrap = collectionButton(host, '海猫').closest('.lightink-library-custom-group');
    const parentWrap = collectionButton(host, '作者').closest('.lightink-library-custom-group');
    expect(childWrap instanceof HTMLElement ? childWrap.dataset.groupDepth : undefined).not.toBe(
      parentWrap instanceof HTMLElement ? parentWrap.dataset.groupDepth : undefined,
    );

    await startCreateGroup(host);
    await submitGroupForm(host, { name: '某系列' });

    expect(itemCard(host, novel.id).textContent).not.toContain('加入分组');
    await addItemToCollection(host, novel.id, '海猫');
    await addItemToCollection(host, novel.id, '某系列');

    const authorGroupId =
      collectionButton(host, '海猫').dataset.libraryGroupId ??
      collectionButton(host, '海猫').dataset.groupId;
    const seriesGroupId =
      collectionButton(host, '某系列').dataset.libraryGroupId ??
      collectionButton(host, '某系列').dataset.groupId;
    expect(library.setItemGroups).toHaveBeenCalledWith(novel.id, [authorGroupId]);
    expect(library.setItemGroups).toHaveBeenCalledWith(novel.id, [authorGroupId, seriesGroupId]);

    collectionButton(host, '海猫').click();
    await settle();
    expect(itemRow(host, novel.id)).toBeTruthy();
    collectionButton(host, '某系列').click();
    await settle();
    expect(itemRow(host, novel.id)).toBeTruthy();

    const menu = await openItemMenu(host, novel.id);
    expect(menu.textContent).toContain('加入分组');
    expect(menu.textContent).not.toContain('海猫');
    expect(menu.textContent).not.toContain('某系列');
    expect(menu.textContent).toContain('新建分组');
    contextMenuItem('加入分组').click();
    await settle();
    const overlay = document.querySelector('.lightink-library-membership-overlay:not([hidden])');
    expect(overlay).not.toBeNull();
    const checked = Array.from(
      overlay!.querySelectorAll<HTMLInputElement>('input[name="membership"]:checked'),
    ).map((input) => input.parentElement?.textContent ?? '');
    expect(checked.some((label) => label.includes('海猫'))).toBe(true);
    expect(checked.some((label) => label.includes('某系列'))).toBe(true);
    expect(itemCard(host, novel.id).textContent).not.toContain('加入分组');
    view.destroy();
  });

  it('creates a collection from the cover context menu when none exist', async () => {
    const novel = seriesNovel();
    const { deps, library } = collectionDependencies({ items: [novel] });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(itemCard(host, novel.id).textContent).not.toContain('加入分组');
    const menu = await openItemMenu(host, novel.id);
    expect(menu.textContent).toContain('加入分组');
    contextMenuItem('加入分组').click();
    await waitForShown(
      () =>
        document.querySelector('.lightink-library-group-modal:not([hidden]) [name="name"]') !== null,
      'create-group form not found',
    );
    await submitGroupForm(host, { name: '稍后读' });
    expect(library.createGroup).toHaveBeenCalledWith('稍后读', undefined);
    expect(library.setGroupMember).toHaveBeenCalled();
    view.destroy();
  });

  it('closes the membership overlay with Escape while focus is inside the portaled dialog', async () => {
    const novel = seriesNovel();
    const { deps } = collectionDependencies({ items: [novel] });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await startCreateGroup(host);
    await submitGroupForm(host, { name: '科幻' });
    await openItemMenu(host, novel.id);
    contextMenuItem('加入分组').click();
    await settle();
    // 前序用例可能遗留未销毁的 membership 浮层：按本用例的分组名锁定自己的浮层。
    const overlay = Array.from(
      document.querySelectorAll('.lightink-library-membership-overlay:not([hidden])'),
    ).find((candidate) => candidate.textContent?.includes('科幻'));
    if (!(overlay instanceof HTMLElement)) {
      throw new Error('membership overlay not found');
    }
    // mountLibraryOverlay 把浮层挂到 body：root 的键盘链收不到浮层内 keydown，
    // Esc 必须由浮层自身的监听关闭（capture-ui.mjs:96-113 的兜底源头）。
    expect(overlay.parentElement).toBe(document.body);
    const checkbox = overlay.querySelector<HTMLInputElement>('input[name="membership"]');
    expect(checkbox).not.toBeNull();
    checkbox!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(overlay.hidden).toBe(true);
    view.destroy();
  });

  it('keeps the book on the cover wall after a collection is deleted', async () => {
    const novel = seriesNovel();
    const { deps, library } = collectionDependencies({ items: [novel] });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await startCreateGroup(host);
    await submitGroupForm(host, { name: '临时组' });
    await startCreateGroup(host);
    await submitGroupForm(host, { name: '保留组' });
    await addItemToCollection(host, novel.id, '临时组');
    await addItemToCollection(host, novel.id, '保留组');

    const removedId =
      collectionButton(host, '临时组').dataset.libraryGroupId ??
      collectionButton(host, '临时组').dataset.groupId;
    shownControl(collectionRow(host, '临时组'), '分组操作: 临时组').click();
    await settle();
    expect(collectionRow(host, '临时组').querySelector('.lightink-library-group-actions')).toBeNull();
    contextMenuItem('删除分组').click();
    await settle();

    expect(library.deleteGroup).toHaveBeenCalledWith(removedId);
    expect(library.removeItem).not.toHaveBeenCalled();
    expect(() => collectionButton(host, '临时组')).toThrow(/collection button not found/);
    groupButton(host, '全部').click();
    await settle();
    expect(itemRow(host, novel.id)).toBeTruthy();
    collectionButton(host, '保留组').click();
    await settle();
    expect(itemRow(host, novel.id)).toBeTruthy();
    view.destroy();
  });

  it('opens one group menu from … and long-press, and cancel leaves the group in place', async () => {
    const novel = seriesNovel();
    const confirmGroupDelete = vi.fn(async () => false);
    const { deps, library } = collectionDependencies({ items: [novel] });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, { ...deps, confirmGroupDelete });
    await view.show();

    await startCreateGroup(host);
    await submitGroupForm(host, { name: '临时组' });
    shownControl(collectionRow(host, '临时组'), '分组操作: 临时组').click();
    await settle();
    const fromButton = contextMenuOrder();
    expect(fromButton.filter((entry) => entry === '---')).toEqual(['---']);
    expect(fromButton[fromButton.length - 2]).toBe('---');
    expect(fromButton[fromButton.length - 1]).toContain('删除分组');
    expect(fromButton.find((entry) => entry.includes('提升一级'))).toMatch(/:disabled$/);
    expect(collectionRow(host, '临时组').querySelector('.lightink-library-group-actions')).toBeNull();
    document.querySelector('.lightink-context-menu')?.remove();

    const row = collectionRow(host, '临时组');
    vi.useFakeTimers();
    row.dispatchEvent(touchAt('touchstart', { clientX: 12, clientY: 12 }));
    vi.advanceTimersByTime(500);
    vi.useRealTimers();
    expect(contextMenuOrder()).toEqual(fromButton);

    contextMenuItem('删除分组').click();
    await settle();
    expect(confirmGroupDelete).toHaveBeenCalledWith(
      expect.objectContaining({ name: '临时组' }),
      expect.stringContaining('书仍留在书库'),
    );
    expect(library.deleteGroup).not.toHaveBeenCalled();
    expect(collectionButton(host, '临时组')).toBeTruthy();
    view.destroy();
  });

  it('explains an empty group name and keeps the editor open', async () => {
    const novel = seriesNovel();
    const { deps, library } = collectionDependencies({ items: [novel] });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await startCreateGroup(host);
    await submitGroupForm(host, { name: '   ' });
    expect(deps.notify).toHaveBeenCalledWith('请填写分组名称。', 'warning');
    expect(library.createGroup).not.toHaveBeenCalled();
    expect(document.querySelector('.lightink-library-group-modal:not([hidden])')).not.toBeNull();
    view.destroy();
  });

  it('keeps membership edits when saving groups fails', async () => {
    const novel = seriesNovel();
    const { deps, library } = collectionDependencies({ items: [novel] });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await startCreateGroup(host);
    await submitGroupForm(host, { name: '海猫' });
    vi.mocked(library.setItemGroups!).mockRejectedValueOnce(new Error('save failed'));
    await openItemMenu(host, novel.id);
    contextMenuItem('加入分组').click();
    await settle();
    const overlay = document.querySelector<HTMLElement>(
      '.lightink-library-membership-overlay:not([hidden])',
    )!;
    expect(overlay.textContent).toContain(novel.title);
    const checkbox = overlay.querySelector<HTMLInputElement>('input[name="membership"]')!;
    checkbox.checked = true;
    overlay
      .querySelector('form')!
      .dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    await settle();
    // R4：失败主文案本地化，原始错误进 detail（toast 技术详情）。
    expect(deps.notify).toHaveBeenCalledWith('操作失败', 'error', 'save failed');
    expect(isShown(overlay)).toBe(true);
    expect(checkbox.checked).toBe(true);
    expect(overlay.textContent).toContain('海猫');
    view.destroy();
  });

  it('shares one grouped menu across right-click, long-press, and the desktop entry, and cancel keeps the book', async () => {
    const novel = seriesNovel();
    const { deps, library } = collectionDependencies({ items: [novel] });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await startCreateGroup(host);
    await submitGroupForm(host, { name: '海猫' });
    await startCreateGroup(host);
    await submitGroupForm(host, { name: '某系列' });

    await openItemMenu(host, novel.id);
    const fromContext = contextMenuOrder();
    expect(fromContext[0]).toContain('作品详情');
    expect(fromContext.filter((entry) => entry === '---').length).toBeGreaterThanOrEqual(2);
    const addIndex = fromContext.findIndex((entry) => entry.includes('加入分组'));
    const removeIndex = fromContext.findIndex((entry) => entry.includes('移出书库'));
    expect(addIndex).toBeGreaterThan(0);
    expect(removeIndex).toBeGreaterThan(addIndex);
    expect(fromContext[addIndex]).toContain('…');
    expect(fromContext.find((entry) => entry.includes('新建分组'))).toContain('…');
    expect(fromContext.join('\n')).not.toContain('海猫');
    expect(fromContext.join('\n')).not.toContain('某系列');
    expect(fromContext.join('\n')).not.toContain('翻译');
    document.querySelector('.lightink-context-menu')?.remove();

    itemCard(host, novel.id).querySelector<HTMLButtonElement>('.lightink-library-item-menu')!.click();
    await settle();
    expect(contextMenuOrder()).toEqual(fromContext);
    document.querySelector('.lightink-context-menu')?.remove();

    const card = itemRow(host, novel.id);
    vi.useFakeTimers();
    card.dispatchEvent(touchAt('touchstart', { clientX: 20, clientY: 20 }));
    vi.advanceTimersByTime(500);
    vi.useRealTimers();
    expect(contextMenuOrder()).toEqual(fromContext);

    contextMenuItem('移出书库').click();
    await settle();
    expect(document.querySelector('.lightink-confirm-dialog')?.textContent).toContain(novel.title);
    await cancelRemoveDialog();
    expect(library.removeItem).not.toHaveBeenCalled();
    expect(itemRow(host, novel.id)).toBeTruthy();
    view.destroy();
  });

  it('renders smart groups as read-only navigation items that filter the cover wall', async () => {
    const novel = seriesNovel();
    const comic = comicItem({
      id: 'local:/ebook/hell-comic.cbz',
      title: '地狱漫画',
      localPath: '/ebook/hell-comic.cbz',
    });
    const { deps } = collectionDependencies({
      items: [novel, comic],
      seriesStemByItemId: { [novel.id]: seriesStem },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    // 智能分组默认折叠，展开后作为只读导航项呈现，选中即过滤右侧内容区
    expandSmartGroupTypes(host);
    smartGroupButton(host, 'EPUB').click();
    await settle();
    expect(itemRow(host, novel.id)).toBeTruthy();
    expect(host.querySelector(`[data-item-id="${comic.id}"]`)).toBeNull();

    const comicGroup = smartGroupButton(host, 'CBZ');
    comicGroup.click();
    await settle();
    expect(itemRow(host, comic.id)).toBeTruthy();
    expect(host.querySelector(`[data-item-id="${novel.id}"]`)).toBeNull();

    // 只读：不归属自定义分组树，右键不弹出操作菜单
    expect(comicGroup.closest('.lightink-library-custom-group')).toBeNull();
    comicGroup.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 8, clientY: 8 }),
    );
    await settle();
    expect(document.querySelector('.lightink-context-menu')).toBeNull();
    view.destroy();
  });

  it('hides empty smart groups, shelf-filter duplicates, and duplicate rules', async () => {
    const novel = seriesNovel();
    const comic = comicItem({
      id: 'local:/ebook/hell-comic.cbz',
      title: '地狱漫画',
      localPath: '/ebook/hell-comic.cbz',
    });
    const { deps } = collectionDependencies({
      items: [novel, comic],
      seriesStemByItemId: { [novel.id]: seriesStem },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    expandSmartGroupTypes(host);

    const smartItems = Array.from(
      host.querySelectorAll<HTMLButtonElement>('.lightink-library-smart-group'),
    ).filter((item) => isShown(item));
    const names = smartItems.map((item) => item.textContent?.trim());
    // 与书库快捷过滤重复的内置组不再出现在智能分组中
    expect(names).not.toContain('在读');
    expect(names).not.toContain('未读');
    expect(names).not.toContain('文字书');
    expect(names).not.toContain('漫画');
    // 零匹配的空组不显示（无 PDF、无受管/远程书籍）
    expect(names).not.toContain('PDF');
    expect(names).not.toContain('受管书籍');
    expect(names).not.toContain('远程书籍');
    // 静态 EPUB 与动态 format:epub 同规则只保留一个
    expect(names.filter((name) => name === 'EPUB')).toHaveLength(1);
    expect(names).toContain('CBZ');
    view.destroy();
  });

  it('renders collapsible nav sections as disclosures with type icons', async () => {
    const novel = seriesNovel();
    const { deps } = collectionDependencies({
      items: [novel],
      seriesStemByItemId: { [novel.id]: seriesStem },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const groupHeading = host.querySelector('.lightink-library-groups .lightink-library-pane-heading');
    const smartHeading = host.querySelector(
      '.lightink-library-smart-group-body',
    )?.previousElementSibling;
    const sourceHeading = host.querySelector('.lightink-library-sources .lightink-library-pane-heading');
    expect(groupHeading?.querySelector('.lightink-library-section-icon')).toBeTruthy();
    expect(groupHeading?.querySelector('.lightink-library-collapse-chevron')).toBeTruthy();
    expect(smartHeading?.querySelector('.lightink-library-section-icon')).toBeTruthy();
    expect(sourceHeading?.querySelector('.lightink-library-section-icon')).toBeTruthy();
    expect(host.querySelector('[data-shelf-group="all"] .lightink-library-nav-icon')).toBeTruthy();
    expect(host.querySelector('.lightink-library-manage-entry .lightink-library-nav-icon')).toBeTruthy();
    expect(groupHeading?.classList.contains('is-collapsed')).toBe(true);
    expect(sourceHeading?.classList.contains('is-collapsed')).toBe(true);
    view.destroy();
  });

  it('collapses the sidebar to an icon rail and remembers the choice', async () => {
    const store: Record<string, string> = {};
    const themeStorage = {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => {
        store[key] = value;
      },
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies({ themeStorage }));
    await view.show();

    const root = libraryRoot(host);
    const toggle = host.querySelector<HTMLButtonElement>('.lightink-library-nav-collapse')!;
    expect(toggle.closest('.lightink-library-brand')).toBeTruthy();
    expect(toggle.closest('.lightink-library-header-main')).toBeNull();
    expect(host.querySelector('.lightink-library-brand-label')?.textContent).toBe('轻墨');
    expect(toggle.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(toggle.querySelector('path')?.getAttribute('d')).toBeTruthy();
    expect(toggle.getAttribute('aria-label')).toBe('收起导航');
    expect(root.dataset.libraryNavCollapsed).toBe('false');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.getAttribute('aria-controls')).toBe('lightink-library-nav');

    toggle.click();
    expect(root.dataset.libraryNavCollapsed).toBe('true');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(store['lightink.library.navCollapsed']).toBe('1');
    expect(host.querySelector('[data-shelf-group="all"]')).toBeTruthy();

    view.destroy();
    const nextHost = document.createElement('div');
    document.body.appendChild(nextHost);
    const next = createLibraryView(nextHost, dependencies({ themeStorage }));
    await next.show();
    expect(libraryRoot(nextHost).dataset.libraryNavCollapsed).toBe('true');
    store['lightink.library.navCollapsed'] = '0';
    next.refreshNavigationPreference();
    expect(libraryRoot(nextHost).dataset.libraryNavCollapsed).toBe('false');
    next.destroy();
  });

  it('keeps 返回书架 on the collapsed catalog rail', async () => {
    const deps = dependencies();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openCatalog(host);
    const toggle = host.querySelector<HTMLButtonElement>('.lightink-library-nav-collapse')!;
    toggle.click();
    expect(libraryRoot(host).dataset.libraryNavCollapsed).toBe('true');
    const back = host.querySelector<HTMLElement>('.lightink-library-back-to-shelf');
    expect(back?.closest('.lightink-library-catalog-tree')).toBeNull();
    expect(isShown(back)).toBe(true);
    expect(backToShelfControl(host).textContent).toContain('返回书架');
    const css = readFileSync(resolve(process.cwd(), 'src/library/library.css'), 'utf-8');
    expect(css).toMatch(
      /\[data-library-nav-collapsed='true'\]\[data-library-nav=['"]?catalog['"]?\] \.lightink-library-catalog-tree\s*\{[^}]*display:\s*none/,
    );
    expect(css).toMatch(
      /\[data-library-nav-collapsed='true'\]\[data-library-nav=['"]?catalog['"]?\] \.lightink-library-back-to-shelf/,
    );
    view.destroy();
  });

  it('collapses and expands nav sections, with groups, smart groups and sources collapsed by default', async () => {
    const novel = seriesNovel();
    const { deps } = collectionDependencies({
      items: [novel],
      seriesStemByItemId: { [novel.id]: seriesStem },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const smartBody = host.querySelector('.lightink-library-smart-group-body');
    const groupBodyEl = host.querySelector('.lightink-library-group-body');
    const sourceBodyEl = host.querySelector('.lightink-library-source-body');
    expect(smartBody instanceof HTMLElement && smartBody.hidden).toBe(true);
    expect(groupBodyEl instanceof HTMLElement && groupBodyEl.hidden).toBe(true);
    expect(sourceBodyEl instanceof HTMLElement && sourceBodyEl.hidden).toBe(true);
    expect(navSectionToggle(host, 'groups').getAttribute('aria-expanded')).toBe('false');
    expect(navSectionToggle(host, 'smart-groups').getAttribute('aria-expanded')).toBe('false');
    expect(navSectionToggle(host, 'sources').getAttribute('aria-expanded')).toBe('false');

    host.querySelector('.lightink-library-smart-group-body')?.previousElementSibling?.dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    );
    expect(smartBody instanceof HTMLElement && smartBody.hidden).toBe(false);
    expect(navSectionToggle(host, 'smart-groups').getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelector('[data-smart-type="format"]')?.textContent).toContain('格式');
    expect(navSectionToggle(host, 'smart-type-format').getAttribute('aria-expanded')).toBe('false');
    expect(() => smartGroupButton(host, 'EPUB')).toThrow(/smart group nav item not found/);
    expandNavSection(host, 'smart-type-format');
    expect(smartGroupButton(host, 'EPUB')).toBeTruthy();
    host.querySelector('.lightink-library-smart-group-body')?.previousElementSibling?.dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    );
    expect(smartBody instanceof HTMLElement && smartBody.hidden).toBe(true);

    host.querySelector('.lightink-library-sources .lightink-library-pane-heading')?.dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    );
    expect(sourceBodyEl instanceof HTMLElement && sourceBodyEl.hidden).toBe(false);
    view.destroy();
  });

  it('filters the collection tree by name from the section filter input', async () => {
    const novel = seriesNovel();
    const { deps } = collectionDependencies({
      items: [novel],
      seriesStemByItemId: { [novel.id]: seriesStem },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await startCreateGroup(host);
    await submitGroupForm(host, { name: '科幻小说' });
    await startCreateGroup(host);
    await submitGroupForm(host, { name: '推理小说' });
    expect(collectionButton(host, '科幻小说')).toBeTruthy();
    expect(collectionButton(host, '推理小说')).toBeTruthy();

    const filterToggle = host.querySelector<HTMLButtonElement>(
      '.lightink-library-group-filter-toggle',
    )!;
    const filter = host.querySelector<HTMLInputElement>('.lightink-library-group-filter')!;
    const filterWrap = host.querySelector<HTMLElement>('.lightink-library-section-filter-wrap')!;
    // 筛选输入框默认收起，由分区标题行的搜索按钮展开
    expect(filterWrap.hidden).toBe(true);
    filterToggle.click();
    expect(filterWrap.hidden).toBe(false);
    expect(filter.placeholder).toBe('筛选分组…');
    filter.value = '科幻';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(collectionButton(host, '科幻小说')).toBeTruthy();
    expect(() => collectionButton(host, '推理小说')).toThrow(/collection button not found/);

    const clear = filterWrap.querySelector<HTMLButtonElement>(
      '.lightink-library-section-filter-clear',
    )!;
    expect(clear.hidden).toBe(false);
    clear.click();
    await settle();
    expect(filter.value).toBe('');
    expect(clear.hidden).toBe(true);
    expect(collectionButton(host, '科幻小说')).toBeTruthy();
    expect(collectionButton(host, '推理小说')).toBeTruthy();

    filter.value = '科幻';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(() => collectionButton(host, '推理小说')).toThrow(/collection button not found/);

    // 清空后完整分组树恢复
    filter.value = '';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(collectionButton(host, '科幻小说')).toBeTruthy();
    expect(collectionButton(host, '推理小说')).toBeTruthy();
    view.destroy();
  });

  it('expands a collapsed smart-group section when the filter button is clicked', async () => {
    const novel = seriesNovel();
    const { deps } = collectionDependencies({
      items: [novel],
      seriesStemByItemId: { [novel.id]: seriesStem },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const smartBody = host.querySelector<HTMLElement>('.lightink-library-smart-group-body')!;
    const filterWrap = host.querySelector<HTMLElement>(
      '.lightink-library-smart-group-body .lightink-library-section-filter-wrap',
    )!;
    expect(smartBody.hidden).toBe(true);
    expect(navSectionToggle(host, 'smart-groups').getAttribute('aria-expanded')).toBe('false');

    host.querySelector<HTMLButtonElement>('.lightink-library-smart-group-filter-toggle')!.click();
    expect(smartBody.hidden).toBe(false);
    expect(filterWrap.hidden).toBe(false);
    expect(navSectionToggle(host, 'smart-groups').getAttribute('aria-expanded')).toBe('true');
    view.destroy();
  });

  it('filters smart groups by name from the section filter input', async () => {
    const novel = seriesNovel();
    const comic = comicItem({
      id: 'local:/ebook/hell-comic.cbz',
      title: '地狱漫画',
      localPath: '/ebook/hell-comic.cbz',
    });
    const { deps } = collectionDependencies({
      items: [novel, comic],
      seriesStemByItemId: { [novel.id]: seriesStem },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    expandSmartGroupTypes(host);
    expect(smartGroupButton(host, 'EPUB')).toBeTruthy();
    expect(smartGroupButton(host, 'CBZ')).toBeTruthy();

    const toggle = host.querySelector<HTMLButtonElement>(
      '.lightink-library-smart-group-filter-toggle',
    )!;
    toggle.click();
    const input = host.querySelector<HTMLInputElement>(
      '.lightink-library-smart-group-filter',
    )!;
    expect(input.placeholder).toBe('筛选智能分组…');
    input.value = 'EP';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(smartGroupButton(host, 'EPUB')).toBeTruthy();
    expect(() => smartGroupButton(host, 'CBZ')).toThrow(/smart group nav item not found/);

    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(smartGroupButton(host, 'CBZ')).toBeTruthy();
    view.destroy();
  });

  it('folds remaining smart groups into collapsed type sections', async () => {
    const first = localItem({
      id: 'local:/books/a.epub',
      title: 'A',
      authors: ['Alice'],
      series: 'Saga',
      localPath: '/books/a.epub',
    });
    const second = localItem({
      id: 'local:/books/b.epub',
      title: 'B',
      authors: ['Alice'],
      series: 'Saga',
      localPath: '/books/b.epub',
    });
    const { deps } = collectionDependencies({ items: [first, second] });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expandNavSection(host, 'smart-groups');
    expect(host.querySelector('[data-smart-type="format"]')?.textContent).toContain('格式');
    expect(host.querySelector('[data-smart-type="author"]')?.textContent).toContain('作者');
    expect(host.querySelector('[data-smart-type="series"]')?.textContent).toContain('系列');
    expect(navSectionToggle(host, 'smart-type-format').getAttribute('aria-expanded')).toBe('false');
    expect(navSectionToggle(host, 'smart-type-author').getAttribute('aria-expanded')).toBe('false');
    expect(navSectionToggle(host, 'smart-type-series').getAttribute('aria-expanded')).toBe('false');
    expect(() => smartGroupButton(host, 'EPUB')).toThrow(/smart group nav item not found/);
    expect(() => smartGroupButton(host, '作者：Alice')).toThrow(/smart group nav item not found/);
    expect(() => smartGroupButton(host, '系列：Saga')).toThrow(/smart group nav item not found/);

    expandNavSection(host, 'smart-type-format');
    expect(smartGroupButton(host, 'EPUB')).toBeTruthy();
    expandNavSection(host, 'smart-type-author');
    expect(smartGroupButton(host, '作者：Alice')).toBeTruthy();
    expandNavSection(host, 'smart-type-series');
    expect(smartGroupButton(host, '系列：Saga')).toBeTruthy();
    view.destroy();
  });

  it('does not give the smart-group list its own inner scroller', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/library/library.css'), 'utf-8');
    expect(css).not.toMatch(
      /\.lightink-library-smart-group-list[^{]*\{[^}]*max-height:\s*38vh/,
    );
    expect(css).not.toMatch(
      /\.lightink-library-smart-group-list[^{]*\{[^}]*overflow-y:\s*auto/,
    );
    expect(css).toMatch(/\.lightink-library-nav\s*\{[^}]*overflow-y:\s*auto/);
  });

  it('can rename a user collection', async () => {
    const novel = seriesNovel();
    const { deps, library } = collectionDependencies({
      items: [novel],
      seriesStemByItemId: { [novel.id]: seriesStem },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await startCreateGroup(host);
    await submitGroupForm(host, { name: seriesStem });
    const seriesId =
      collectionButton(host, seriesStem).dataset.libraryGroupId ??
      collectionButton(host, seriesStem).dataset.groupId;

    shownControl(collectionRow(host, seriesStem), `分组操作: ${seriesStem}`).click();
    await settle();
    contextMenuItem('重命名分组').click();
    await settle();
    await submitGroupForm(host, { name: '地狱系列' });
    expect(library.updateGroup).toHaveBeenCalledWith(seriesId, '地狱系列');
    const listed = await library.listGroups!();
    expect(listed.find((group) => group.id === seriesId)).toMatchObject({
      name: '地狱系列',
      kind: 'custom',
    });
    view.destroy();
  });

  it('does not treat a filename series as comic metadata on the cover wall', async () => {
    const novel = seriesNovel();
    expect(novel.series).toBeUndefined();
    expect(classifyLibraryKind(novel)).toBe('text');
    const { deps } = collectionDependencies({
      items: [novel],
      seriesStemByItemId: { [novel.id]: seriesStem },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    await organizeShelf(host);

    const row = itemRow(host, novel.id);
    expect(row.dataset.bookKind).toBe('text');
    expect(row.textContent).toContain(`${seriesStem} - 01`);
    groupButton(host, '文字书').click();
    await settle();
    expect(itemRow(host, novel.id)).toBeTruthy();
    groupButton(host, '漫画').click();
    await settle();
    expect(host.querySelector(`[data-item-id="${novel.id}"]`)).toBeNull();
    expect(() => collectionButton(host, seriesStem)).toThrow(/collection button not found/);
    view.destroy();
  });
});

describe('LibraryView book tags (R6)', () => {
  it('filters the cover wall by tag from the nav', async () => {
    const scifi = localItem({
      id: 'local:/books/scifi.epub',
      title: '科幻小说',
      localPath: '/books/scifi.epub',
    });
    const space = localItem({
      id: 'local:/books/space.epub',
      title: '太空漫游',
      localPath: '/books/space.epub',
    });
    const history = localItem({
      id: 'local:/books/history.epub',
      title: '历史研究',
      localPath: '/books/history.epub',
    });
    const { deps, tagStore } = tagDependencies({ items: [scifi, space, history] });
    const scifiTag = await tagStore.createTag('科幻');
    const historyTag = await tagStore.createTag('历史');
    await tagStore.setItemTags(scifi.id, [scifiTag.id]);
    await tagStore.setItemTags(space.id, [scifiTag.id]);
    await tagStore.setItemTags(history.id, [historyTag.id]);

    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(host.querySelector('.lightink-library-home-smart')).toBeNull();
    expect(host.querySelector('.lightink-library-home-modules')).toBeNull();
    expect(itemRow(host, scifi.id)).toBeTruthy();
    expect(itemRow(host, space.id)).toBeTruthy();
    expect(itemRow(host, history.id)).toBeTruthy();

    const historyNav = tagNavButton(host, '历史');
    expect(historyNav.querySelector('.lightink-library-home-group-count')?.textContent).toBe('1');
    expect(tagNavButton(host, '科幻').querySelector('.lightink-library-home-group-count')?.textContent).toBe(
      '2',
    );
    historyNav.click();
    await settle();
    expect(itemRow(host, history.id)).toBeTruthy();
    expect(host.querySelector(`[data-item-id="${scifi.id}"]`)).toBeNull();
    expect(host.querySelector('.lightink-library-home-modules')).toBeNull();
    expect(isShown(host.querySelector('.lightink-library-cover-wall'))).toBe(true);

    // 导航标签再点同一标签取消，书目恢复。
    const historyNavAgain = tagNavButton(host, '历史');
    expect(historyNavAgain.dataset.tagId).toBe(historyTag.id);
    expect(historyNavAgain.classList.contains('is-active')).toBe(true);
    historyNavAgain.click();
    await settle();
    expect(itemRow(host, scifi.id)).toBeTruthy();
    expect(itemRow(host, history.id)).toBeTruthy();
    expect(tagNavButton(host, '历史').classList.contains('is-active')).toBe(false);

    // 点选另一标签只保留命中书籍。
    tagNavButton(host, '科幻').click();
    await settle();
    expect(itemRow(host, scifi.id)).toBeTruthy();
    expect(itemRow(host, space.id)).toBeTruthy();
    expect(host.querySelector(`[data-item-id="${history.id}"]`)).toBeNull();
    view.destroy();
  });

  it('shows up to three tag chips per card and folds the rest into +N', async () => {
    const book = localItem({
      id: 'local:/books/many-tags.epub',
      title: '多标签',
      localPath: '/books/many-tags.epub',
    });
    const { deps, tagStore } = tagDependencies({ items: [book] });
    const assigned: string[] = [];
    for (const name of ['科幻', '太空', '探险', '长篇']) {
      const tag = await tagStore.createTag(name);
      assigned.push(tag.id);
      await tagStore.setItemTags(book.id, assigned);
    }

    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const card = itemCard(host, book.id);
    expect(card.querySelector('.lightink-library-item-tags')).toBeNull();
    await openItemMenu(host, book.id);
    contextMenuItem('作品详情').click();
    await settle();
    const detail = host.querySelector<HTMLElement>('.lightink-library-detail')!;
    const chips = Array.from(detail.querySelectorAll<HTMLElement>('.lightink-library-detail-tag-list .lightink-library-tag-chip'));
    expect(chips.map((chip) => chip.querySelector('span')?.textContent)).toEqual([
      '科幻',
      '太空',
      '探险',
      '长篇',
    ]);
    view.destroy();
  });

  it('assigns, shows, and removes tags through the detail pane reached from the cover menu', async () => {
    const book = localItem({
      id: 'local:/books/assign.epub',
      title: '赋标书',
      localPath: '/books/assign.epub',
    });
    const { deps, library, tagStore } = tagDependencies({ items: [book] });
    const scifi = await tagStore.createTag('科幻');

    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const menu = await openItemMenu(host, book.id);
    expect(menu.textContent).toContain('作品详情');
    expect(menu.textContent).toContain('编辑标签…');
    contextMenuItem('编辑标签').click();
    await settle();
    const dialog = tagDialogOf();
    const checkbox = dialog.querySelector<HTMLInputElement>(
      `input[name="tag"][value="${scifi.id}"]`,
    )!;
    checkbox.checked = true;
    dialog
      .querySelector('form')!
      .dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    await settle();
    expect(library.setItemTags).toHaveBeenCalledWith(book.id, [scifi.id]);
    expect(itemCard(host, book.id).querySelector('.lightink-library-item-tags')).toBeNull();

    // 右键「作品详情」打开书架详情侧栏，标签可逐枚移除。
    await openItemMenu(host, book.id);
    contextMenuItem('作品详情').click();
    await settle();
    const detail = host.querySelector<HTMLElement>('.lightink-library-detail')!;
    expect(isShown(detail)).toBe(true);
    const chip = detail.querySelector<HTMLElement>('.lightink-library-tag-chip')!;
    expect(chip.textContent).toContain('科幻');
    chip.querySelector<HTMLButtonElement>('.lightink-library-tag-chip-remove')!.click();
    await settle();
    expect(library.setItemTags).toHaveBeenLastCalledWith(book.id, []);
    expect(detail.querySelector('.lightink-library-tag-chip')).toBeNull();
    expect(itemCard(host, book.id).querySelector('.lightink-library-item-tags')).toBeNull();
    view.destroy();
  });

  it('creates tags inline while assigning, then renames and deletes them without removing books', async () => {
    const book = localItem({
      id: 'local:/books/tag-manage.epub',
      title: '管理标签',
      localPath: '/books/tag-manage.epub',
    });
    const { deps, library, tagStore } = tagDependencies({ items: [book] });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    // 赋标弹层内联新建：创建后自动勾选，保存即写入关系。
    await openItemMenu(host, book.id);
    contextMenuItem('编辑标签').click();
    await settle();
    let dialog = tagDialogOf();
    const createInput = dialog.querySelector<HTMLInputElement>('input[name="newTag"]')!;
    createInput.value = '科幻';
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    createInput.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    await settle();
    expect(library.createTag).toHaveBeenCalledWith('科幻');
    const created = dialog.querySelector<HTMLInputElement>('input[name="tag"]')!;
    expect(created.checked).toBe(true);
    dialog
      .querySelector('form')!
      .dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    await settle();
    expect(library.setItemTags).toHaveBeenCalledWith(book.id, ['tag-1']);

    // 导航分区右键重命名。
    let navTag = tagNavButton(host, '科幻');
    navTag.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 8, clientY: 8 }),
    );
    await settle();
    contextMenuItem('重命名标签').click();
    await settle();
    dialog = tagDialogOf();
    const nameInput = dialog.querySelector<HTMLInputElement>('input[name="tagName"]')!;
    expect(nameInput.value).toBe('科幻');
    nameInput.value = '太空';
    dialog
      .querySelector('form')!
      .dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    await settle();
    expect(library.renameTag).toHaveBeenCalledWith('tag-1', '太空');
    expect(tagNavButton(host, '太空').dataset.tagId).toBe('tag-1');

    // 删除标签只移除关系：确认后书籍仍在，书卡标签条消失。
    navTag = tagNavButton(host, '太空');
    navTag.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 8, clientY: 8 }),
    );
    await settle();
    contextMenuItem('删除标签').click();
    await settle();
    dialog = tagDialogOf();
    expect(dialog.textContent).toContain('书籍仍保留');
    expect(isShown(dialog.querySelector('.lightink-library-tag-confirm'))).toBe(true);
    expect(dialog.querySelector('input[name="tagName"]')).toBeNull();
    expect(dialog.querySelector('input[name="tag"]')).toBeNull();
    expect(dialog.querySelector('.lightink-library-tag-editor-page')?.getAttribute('style') ?? '').not.toContain(
      'height: 100%',
    );
    dialog.querySelector<HTMLButtonElement>('.lightink-library-danger')!.click();
    await settle();
    expect(library.deleteTag).toHaveBeenCalledWith('tag-1');
    expect(library.removeItem).not.toHaveBeenCalled();
    expect(() => tagNavButton(host, '太空')).toThrow(/tag nav item not found/);
    expect(itemRow(host, book.id)).toBeTruthy();
    expect(host.querySelector('.lightink-library-item-tags')).toBeNull();
    await expect(tagStore.listTagMemberships()).resolves.toEqual([]);
    view.destroy();
  });

  it('filters from a cover chip without opening the book and reveals folded tags', async () => {
    const book = localItem({
      id: 'local:/books/chips.epub',
      title: '芯片书',
      localPath: '/books/chips.epub',
    });
    const other = localItem({
      id: 'local:/books/other.epub',
      title: '另一本',
      localPath: '/books/other.epub',
    });
    const { deps, tagStore } = tagDependencies({ items: [book, other] });
    const names = ['科幻', '太空', '探险', '长篇'];
    const ids: string[] = [];
    for (const name of names) ids.push((await tagStore.createTag(name)).id);
    await tagStore.setItemTags(book.id, ids);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    expect(itemCard(host, book.id).querySelector('.lightink-library-item-tags')).toBeNull();
    tagNavButton(host, '科幻').click();
    await settle();
    expect(deps.onOpen).not.toHaveBeenCalled();
    expect(itemRow(host, book.id)).toBeTruthy();
    expect(host.querySelector(`[data-item-id="${other.id}"]`)).toBeNull();
    expect(host.querySelector('.lightink-library-tag-filter-banner')?.textContent).toContain('科幻');
    expect(itemRow(host, book.id).textContent).not.toContain('长篇');
    host.querySelector<HTMLButtonElement>('.lightink-library-tag-filter-clear')!.click();
    await settle();
    await openItemMenu(host, book.id);
    contextMenuItem('作品详情').click();
    await settle();
    const detailNames = Array.from(
      host.querySelectorAll<HTMLElement>('.lightink-library-detail-tag-list .lightink-library-tag-chip span'),
    ).map((chip) => chip.textContent);
    expect(detailNames).toEqual(['科幻', '太空', '探险', '长篇']);
    expect(deps.onOpen).not.toHaveBeenCalled();
    view.destroy();
  });

  it('keeps hundreds of tags behind a searchable index ordered by book count', async () => {
    const books = Array.from({ length: 3 }, (_, index) =>
      localItem({
        id: `local:/books/many-${index}.epub`,
        title: `书${index}`,
        localPath: `/books/many-${index}.epub`,
      }),
    );
    const { deps, tagStore } = tagDependencies({ items: books });
    const popular = await tagStore.createTag('热门');
    const second = await tagStore.createTag('次热');
    for (const book of books) await tagStore.setItemTags(book.id, [popular.id]);
    await tagStore.setItemTags(books[0]!.id, [popular.id, second.id]);
    for (let index = 0; index < 40; index += 1) await tagStore.createTag(`冷门${index}`);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    const navTags = Array.from(host.querySelectorAll<HTMLButtonElement>('.lightink-library-tag'));
    expect(navTags.map((button) => button.querySelector('.lightink-library-tag-name')?.textContent)).toEqual([
      '热门',
      '次热',
    ]);
    expandNavSection(host, 'tags');
    shownButtonWithText(host, '全部标签').click();
    const index = document.querySelector<HTMLElement>('[data-tag-index="page"]')!;
    expect(isShown(index)).toBe(true);
    const search = index.querySelector('input')!;
    search.value = '冷门7';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    const names = Array.from(index.querySelectorAll('.lightink-library-tag-name')).map(
      (node) => node.textContent,
    );
    expect(names).toEqual(['冷门7']);
    index.querySelector<HTMLButtonElement>('.lightink-library-tag')!.click();
    await settle();
    expect(host.querySelector('.lightink-library-tag-filter-banner')?.textContent).toContain('冷门7');
    expect(host.querySelector('[data-item-id]')).toBeNull();
    view.destroy();
  });

  it('explains a blank tag name and shows a string rename rejection', async () => {
    const book = localItem({
      id: 'local:/books/name.epub',
      title: '命名',
      localPath: '/books/name.epub',
    });
    const { deps, library, tagStore } = tagDependencies({ items: [book] });
    const scifi = await tagStore.createTag('科幻');
    await tagStore.setItemTags(book.id, [scifi.id]);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    host.querySelector<HTMLButtonElement>('.lightink-library-tag-add')!.click();
    await settle();
    let dialog = tagDialogOf();
    dialog.querySelector<HTMLInputElement>('input[name="tagName"]')!.value = '   ';
    dialog
      .querySelector('form')!
      .dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    await settle();
    expect(deps.notify).toHaveBeenCalledWith('标签名称长度必须为 1 至 80 个字符', 'error');
    expect(library.createTag).not.toHaveBeenCalled();
    dialog.querySelector<HTMLButtonElement>('[data-tag-editor-action="cancel"]')!.click();
    await settle();

    vi.mocked(library.renameTag!).mockRejectedValueOnce('标签名称已存在');
    expandNavSection(host, 'tags');
    shownButtonWithText(host, '全部标签').click();
    const index = document.querySelector<HTMLElement>('[data-tag-index="page"]')!;
    shownButtonWithText(index, '管理').click();
    shownButtonWithText(index, '重命名标签').click();
    await settle();
    dialog = tagDialogOf();
    dialog.querySelector<HTMLInputElement>('input[name="tagName"]')!.value = '历史';
    dialog
      .querySelector('form')!
      .dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    await settle();
    expect(deps.notify).toHaveBeenCalledWith('操作失败', 'error', '标签名称已存在');
    expect(tagNavButton(host, '科幻')).toBeTruthy();
    view.destroy();
  });
});

describe('LibraryView remove from library', () => {
  it('removes a local cover via 移出书库 using the same library.removeItem as the detail pane', async () => {
    const keep = localItem();
    const gone = localItem({
      id: 'local:/books/remove.epub',
      title: '待移出',
      localPath: '/books/remove.epub',
    });
    let shelf = [keep, gone];
    const removeItem = vi.fn(async (id: string) => {
      shelf = shelf.filter((item) => item.id !== id);
    });
    const base = dependencies();
    const deps = dependencies({
      library: {
        ...base.library,
        listItems: vi.fn(async () => shelf),
        removeItem,
      },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const menu = await openItemMenu(host, gone.id);
    expect(menu.textContent).toContain('移出书库');
    contextMenuItem('移出书库').click();
    await settle();
    const confirm = document.querySelector('.lightink-confirm-dialog');
    expect(confirm?.textContent).toContain('待移出');
    expect(confirm?.textContent).toContain('不改写原始文件');
    expect(removeItem).not.toHaveBeenCalled();
    await confirmRemoveDialog();

    expect(removeItem).toHaveBeenCalledWith(gone.id);
    expect(host.querySelector(`[data-item-id="${gone.id}"]`)).toBeNull();
    expect(itemRow(host, keep.id)).toBeTruthy();
    expect(isShown(host.querySelector('.lightink-library-detail'))).toBe(false);
    view.destroy();
  });

  it('does not flash a removed book when returning to the shelf before reload finishes', async () => {
    const keep = localItem();
    const gone = localItem({
      id: 'local:/books/remove-stale.epub',
      title: '待移出残留',
      localPath: '/books/remove-stale.epub',
    });
    let shelf = [keep, gone];
    let resolveReload: ((items: LibraryItem[]) => void) | undefined;
    const listItems = vi
      .fn()
      .mockResolvedValueOnce([keep, gone])
      .mockImplementation(
        () =>
          new Promise<LibraryItem[]>((resolve) => {
            resolveReload = resolve;
          }),
      );
    const removeItem = vi.fn(async (id: string) => {
      shelf = shelf.filter((item) => item.id !== id);
    });
    const base = dependencies();
    const deps = dependencies({
      library: {
        ...base.library,
        listItems,
        removeItem,
      },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openItemMenu(host, gone.id);
    contextMenuItem('移出书库').click();
    await confirmRemoveDialog();
    expect(host.querySelector(`[data-item-id="${gone.id}"]`)).toBeNull();

    await openCatalog(host);
    backToShelfControl(host).click();
    await waitForShown(
      () => libraryRoot(host).dataset.libraryNav === 'shelf',
      'catalog did not return to the shelf',
    );
    expect(host.querySelector(`[data-item-id="${gone.id}"]`)).toBeNull();
    expect(itemRow(host, keep.id)).toBeTruthy();

    resolveReload?.(shelf);
    await settle();
    expect(host.querySelector(`[data-item-id="${gone.id}"]`)).toBeNull();
    view.destroy();
  });

  it('offers 移出书库 on a managed cover and on the detail pane of an already-imported catalog book', async () => {
    const managed = localItem({
      id: 'managed:book-1',
      sourceKind: 'managed',
      blobHash: 'hash-1',
      title: '受管书',
    });
    const imported = localItem({ id: 'item-1', title: '已入库远程书' });
    let shelf = [managed, imported];
    const removeItem = vi.fn(async (id: string) => {
      shelf = shelf.filter((item) => item.id !== id);
    });
    const base = dependencies();
    const deps = dependencies({
      library: {
        ...base.library,
        listItems: vi.fn(async () => shelf),
        removeItem,
      },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const coverMenu = await openItemMenu(host, managed.id);
    expect(coverMenu.textContent).toContain('移出书库');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();

    await openCatalog(host);
    itemRow(host, 'item-1').click();
    await settle();
    const pane = host.querySelector('.lightink-library-detail');
    expect(pane instanceof HTMLElement && isShown(pane)).toBe(true);
    expect(detailShowsRemove(host)).toBe(true);
    shownButtonWithText(pane!, '移出书库').click();
    await settle();
    expect(document.querySelector('.lightink-confirm-dialog')?.textContent).toContain('远程漫画');
    expect(removeItem).not.toHaveBeenCalled();
    await confirmRemoveDialog();
    expect(removeItem).toHaveBeenCalledWith('item-1');
    expect(host.querySelector('[data-item-id="item-1"]')).toBeNull();
    view.destroy();
  });

  it('hides 移出书库 on remote and navigation catalog menus and details', async () => {
    const fiction = navigationEntry({
      id: 'nav-1',
      itemId: 'nav-item-1',
      title: '小说分类',
      navigationUrl: 'https://books.example/opds/fiction',
    });
    const browse = vi.fn(async (_sourceId: string, url?: string) =>
      url === undefined ? feed({ entries: [entry, fiction] }) : feed(),
    );
    const base = dependencies();
    const deps = dependencies({
      opds: { ...base.opds, browse },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openCatalog(host);
    itemRow(host, 'item-1').click();
    await settle();
    expect(isShown(host.querySelector('.lightink-library-detail'))).toBe(true);
    expect(detailShowsRemove(host)).toBe(false);
    expect(deps.library.removeItem).not.toHaveBeenCalled();

    const remoteMenu = await tryOpenItemMenu(host, 'item-1');
    expect(remoteMenu?.textContent ?? '').not.toContain('移出书库');

    const navNode = catalogTreeNode(host, '小说分类');
    navNode.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 8, clientY: 8 }),
    );
    await settle();
    const navMenu = document.querySelector('.lightink-context-menu');
    expect(navMenu?.textContent ?? '').not.toContain('移出书库');
    expect(deps.library.removeItem).not.toHaveBeenCalled();
    view.destroy();
  });
});

describe('LibraryView sidebar width', () => {
  it('drags the expanded sidebar, persists the width, and restores it after remount and collapse', async () => {
    const store: Record<string, string> = {};
    const themeStorage = {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => {
        store[key] = value;
      },
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies({ themeStorage }));
    await view.show();

    const root = libraryRoot(host);
    expect(root.dataset.libraryNavCollapsed).toBe('false');
    const handle = resizeHandle(host);
    const before = navWidthToken(host);
    dragNavResize(handle, 240, 360);
    await settle();

    const saved = navWidthToken(host);
    expect(saved).not.toBe('');
    expect(saved).not.toBe(before);
    expect(saved.endsWith('px')).toBe(true);
    const persisted = persistedNavWidth(store);
    expect(persisted).toMatch(/\d/);
    expect(store['lightink.library.navCollapsed']).toBeUndefined();

    view.destroy();
    const nextHost = document.createElement('div');
    document.body.appendChild(nextHost);
    const next = createLibraryView(nextHost, dependencies({ themeStorage }));
    await next.show();
    expect(navWidthToken(nextHost)).toBe(saved);
    expect(libraryRoot(nextHost).dataset.libraryNavCollapsed).toBe('false');

    const toggle = nextHost.querySelector<HTMLButtonElement>('.lightink-library-nav-collapse')!;
    toggle.click();
    expect(libraryRoot(nextHost).dataset.libraryNavCollapsed).toBe('true');
    toggle.click();
    expect(libraryRoot(nextHost).dataset.libraryNavCollapsed).toBe('false');
    expect(navWidthToken(nextHost)).toBe(saved);
    next.destroy();
  });
});

describe('LibraryView touch long-press', () => {
  function touchEvent(type: string, point: { clientX: number; clientY: number } | null): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    const points = point === null ? [] : [point];
    Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : points });
    Object.defineProperty(event, 'changedTouches', { value: points });
    return event;
  }

  it('keeps a plain tap opening the book (long-press not fired)', async () => {
    const novel = localItem();
    const { deps } = collectionDependencies({ items: [novel] });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const card = itemRow(host, novel.id);
    card.dispatchEvent(touchEvent('touchstart', { clientX: 20, clientY: 20 }));
    card.dispatchEvent(touchEvent('touchend', null));
    card.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle();
    expect(deps.onOpen).toHaveBeenCalled();
    expect(document.querySelector('.lightink-context-menu')).toBeNull();
    view.destroy();
  });

  it('holds .is-pressing while pressed and drops it when the long press fires (T3)', async () => {
    const novel = localItem();
    const { deps } = collectionDependencies({ items: [novel] });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const card = itemRow(host, novel.id);
    // 按住即挂反馈；500ms 计时到期触发长按（菜单渲染走既有入口），反馈随
    // onPressCancel 摘除——触发后行为与现状一致（菜单弹出、合成 click 被吞）。
    vi.useFakeTimers();
    card.dispatchEvent(touchEvent('touchstart', { clientX: 20, clientY: 20 }));
    expect(card.classList.contains('is-pressing')).toBe(true);
    vi.advanceTimersByTime(500);
    expect(document.querySelector('.lightink-context-menu')).not.toBeNull();
    expect(card.classList.contains('is-pressing')).toBe(false);
    vi.useRealTimers();
    card.dispatchEvent(touchEvent('touchend', null));
    expect(card.classList.contains('is-pressing')).toBe(false);
    expect(deps.onOpen).not.toHaveBeenCalled();
    document.querySelector('.lightink-context-menu')?.remove();
    view.destroy();
  });
});

describe('LibraryView mobile shelf', () => {
  it('replaces the drawer with a bottom tab bar gated to the ≤760px breakpoint', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/library/library.css'), 'utf-8');
    // The drawer backdrop belongs only to narrow desktops. Touch uses the tab bar.
    expect(css).not.toContain('lightink-library-nav-menu');
    expect(css).toMatch(/html:not\(\[data-android\]\):not\(\[data-touch-primary\]\) \.lightink-library-nav-backdrop/);
    expect(css).not.toContain('data-library-drawer');
    // Tab 栏只在移动 chrome + ≤760px 断点出现；宽视口触屏桌面保持桌面侧栏。
    expect(css).toMatch(/\.lightink-library-tabbar\s*\{\s*display:\s*none/);
    expect(css).toMatch(
      /@media \(max-width: 760px\)[\s\S]*:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-tabbar\s*\{[^}]*display:\s*grid/,
    );
    // 移动 chrome 窄屏下 body 纵向排布，导航成为页内区块而非 fixed 抽屉。
    expect(css).toMatch(
      /@media \(max-width: 760px\)[\s\S]*:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-body\s*\{[^}]*display:\s*flex[^}]*flex-direction:\s*column/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-cover-wall\s*\{[^}]*repeat\(\s*3,\s*minmax\(0,\s*1fr\)/,
    );
    expect(css).not.toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-cover-wall\s*\{[^}]*repeat\(\s*2,\s*minmax\(0,\s*1fr\)/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-cover-wall\s*\{[^}]*overflow-y:\s*auto/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-cover-wall\s*\{[^}]*-webkit-overflow-scrolling:\s*touch/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-workarea\s*\{[^}]*grid-template-rows:\s*minmax\(0,\s*1fr\)/,
    );
    expect(css).not.toMatch(/--lightink-library-cover-min:\s*0px/);
    expect(css).not.toMatch(/--lightink-library-cover-max:\s*1fr/);
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-header[\s\S]*?\{[^}]*--lightink-safe-top/,
    );
    expect(css).toMatch(
      /@media \(max-width: 760px\)[\s\S]*:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-header[\s\S]*?\{[^}]*flex-shrink:\s*0/,
    );
    expect(css).toMatch(
      /@media \(max-width: 760px\)[\s\S]*:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-header-main[\s\S]*?\{[^}]*display:\s*grid[^}]*grid-template-rows:\s*auto auto/,
    );
    expect(css).toMatch(
      /\[data-library-tab=['"]?shelf['"]?\][\s\S]*?\.lightink-library-header-main[\s\S]*?\{[^}]*grid-template-rows:\s*auto(?!\s+auto)/,
    );
    expect(css).toMatch(
      /\[data-library-tab=['"]?shelf['"]?\][\s\S]*?\.lightink-library-header[\s\S]*?h1\s*\{[^}]*display:\s*none/,
    );
    expect(css).toMatch(
      /\[data-library-tab=['"]?shelf['"]?\][\s\S]*?\.lightink-library-search[\s\S]*?\{[^}]*grid-row:\s*1/,
    );
    expect(css).toMatch(
      /\[data-library-nav-collapsed=['"]?true['"]?\]\s+\.lightink-library-header-main\s*\{[^}]*display:\s*grid/,
    );
    // 书架 Tab：页内导航整栏隐藏，封面落在 header 与底栏之间，不得再用 42vh 压在封面上。
    expect(css).toMatch(
      /\[data-library-nav=['"]?shelf['"]?\]\s+\.lightink-library-nav\s*\{[^}]*display:\s*none/,
    );
    expect(css).not.toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-nav\s*\{[^}]*max-height:\s*42vh/,
    );
    expect(css).toMatch(/\.lightink-library-shelf-chips\s*\{\s*display:\s*none/);
    expect(css).not.toMatch(
      /\[data-library-nav=['"]?shelf['"]?\]\s+\.lightink-library-shelf-chips\s*\{[^}]*flex-wrap:\s*nowrap/,
    );
    expect(css).not.toMatch(
      /\[data-library-nav=['"]?shelf['"]?\]\s+\.lightink-library-shelf-chips\s*\{[^}]*overflow-x:\s*auto/,
    );
    expect(css).not.toMatch(
      /@media \(max-width: 760px\)[\s\S]*\[data-library-nav=['"]?shelf['"]?\]\s+\.lightink-library-shelf-chips\s*\{[^}]*display:\s*flex[^}]*flex-wrap:\s*nowrap/,
    );
    expect(css).toMatch(
      /\[data-library-nav=['"]?shelf['"]?\]\s+(?:\[data-library-shelf-groups\]|\.lightink-library-shelf-groups)\s*\{[^}]*min-(?:width|height):\s*44px[^}]*min-(?:width|height):\s*44px/,
    );
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/文字…/);
    expect(css).not.toMatch(
      /\.lightink-library-shelf-(?:chip|filter-option|filter)\s*\{[^}]*text-overflow:\s*ellipsis/,
    );
    expect(css).toMatch(/\.lightink-library-groups-sheet-handle\s*\{/);
    expect(css).not.toMatch(
      /\.lightink-library-groups-sheet-handle\s*\{[^}]*pointer-events:\s*none/,
    );
    expect(css).not.toMatch(
      /\.lightink-library-shelf-filter-menu:not\(\[hidden\]\)[^}]*flex:\s*1\s*1\s*100%/,
    );
    expect(css).toMatch(
      /\[data-library-nav=['"]?shelf['"]?\]\s+\.lightink-library-shelf-toolbar\s*\{[^}]*flex-wrap:\s*nowrap/,
    );
    expect(css).toMatch(
      /\[data-library-nav=['"]?shelf['"]?\]\s+\.lightink-library-shelf-filter::after\s*\{/,
    );
    expect(css).toMatch(
      /\[data-library-nav=['"]?shelf['"]?\]\s+\.lightink-library-shelf-groups::after\s*\{/,
    );
    expect(css).toMatch(
      /\[data-library-nav=['"]?shelf['"]?\]\s+\.lightink-library-shelf-toolbar\s*\{[^}]*justify-content:\s*space-between/,
    );
    expect(css).not.toMatch(
      /\[data-library-nav=['"]?shelf['"]?\]\s+\.lightink-library-shelf-toolbar\s*\{[^}]*justify-content:\s*flex-start/,
    );
    expect(css).not.toMatch(
      /\.lightink-library-shelf-toolbar\s+\.lightink-library-shelf-groups\s*\{[^}]*margin:\s*0 0 0 auto/,
    );
    expect(css).toMatch(
      /\[data-library-tab='shelf'\][\s\S]*?\.lightink-library-header-main\s*\{[^}]*grid-auto-columns:\s*44px[^}]*grid-auto-flow:\s*column/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\)[^{]*\.lightink-library-header-actions > button\[class\]:not\(\[hidden\]\)\s*\{[^}]*width:\s*44px[^}]*grid-row:\s*1/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-search input\s*\{[^}]*line-height:\s*1\.25/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-tabbar\s*\{[^}]*padding:[^;]*--lightink-safe-bottom/,
    );
    // 书源/目录：nav 与封面墙各自 overflow-y:auto，外层 body overflow:hidden。
    expect(css).toMatch(
      /@media \(max-width: 760px\)[\s\S]*:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-body\s*\{[^}]*min-height:\s*0[^}]*overflow:\s*hidden/,
    );
    expect(css).toMatch(
      /@media \(max-width: 760px\)[\s\S]*:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-nav\s*\{[^}]*overflow-y:\s*auto/,
    );
    const itemsRule = css.match(/\.lightink-library-items\s*\{([^}]*)\}/);
    expect(itemsRule).not.toBeNull();
    expect(itemsRule![1]).toMatch(/overflow-y:\s*auto/);
    expect(css).not.toMatch(
      /\[data-library-nav=['"]?sources['"]?\]\s+\.lightink-library-nav\s*\{[^}]*display:\s*none/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\)[\s\S]*\[data-library-nav=['"]?catalog['"]?\]\s+\.lightink-library-nav\s*\{[^}]*display:\s*none/,
    );
    // 分类栏固定，长表单只在右侧内容区滚动。
    const managePanelRule = css.match(/\.lightink-library-manage-panel\s*\{([^}]*)\}/);
    expect(managePanelRule).not.toBeNull();
    expect(managePanelRule![1]).toMatch(/flex:\s*1/);
    expect(managePanelRule![1]).toMatch(/min-height:\s*0/);
    expect(managePanelRule![1]).toMatch(/overflow:\s*hidden/);
    expect(css).toMatch(/\.lightink-settings-stage\s*\{[^}]*min-height:\s*0;[^}]*overflow:\s*auto/);
    // 桌面双栏 grid 与无旗标路径保持不变。
    const bodyRule = css.match(/\.lightink-library-body\s*\{([^}]*)\}/);
    expect(bodyRule).not.toBeNull();
    expect(bodyRule![1]).toMatch(/display:\s*grid/);
    expect(bodyRule![1]).toMatch(/grid-template-columns/);
  });

  function cssRuleBodies(css: string, selector: RegExp): string[] {
    const bodies: string[] = [];
    const matcher = new RegExp(`${selector.source}\\s*\\{([^}]*)\\}`, selector.flags.includes('g') ? selector.flags : `${selector.flags}g`);
    for (const match of css.matchAll(matcher)) {
      bodies.push(match[1]);
    }
    return bodies;
  }

  function cssDeclaration(block: string, property: string): string | undefined {
    const match = block.match(new RegExp(`(?:^|[;\\s])${property}\\s*:\\s*([^;]+)`, 'i'));
    return match?.[1]?.trim();
  }

  function cssLengthPx(value: string | undefined): number[] {
    if (!value) return [];
    return [...value.matchAll(/(\d+(?:\.\d+)?)(px|rem)/g)].map((match) => {
      const amount = Number(match[1]);
      return match[2] === 'rem' ? amount * 16 : amount;
    });
  }

  function expectOverlayKeyboardInset(css: string, token: string): void {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    expect(css).toMatch(
      new RegExp(`${escaped}[^{}]*\\{[^{}]*--lightink-keyboard-inset`, 's'),
    );
  }

  it('spaces the continue banner and cover wall so the last row clears the tab bar', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/library/library.css'), 'utf-8');

    // 桌面规则保持：芯片隐藏、横幅单行、墙底 56px、封面–标题 10px。
    expect(css).toMatch(/\.lightink-library-shelf-chips\s*\{\s*display:\s*none/);
    expect(css).not.toMatch(
      /\[data-library-nav=['"]?shelf['"]?\]\s+\.lightink-library-shelf-chips\s*\{[^}]*flex-wrap:\s*nowrap/,
    );
    const desktopContinueTitle = cssRuleBodies(css, /\.lightink-library-continue-text strong/)[0];
    expect(desktopContinueTitle).toMatch(/white-space:\s*nowrap/);
    expect(desktopContinueTitle).not.toMatch(/-webkit-line-clamp/);
    const desktopWall = cssRuleBodies(css, /\.lightink-library-cover-wall/)[0];
    expect(desktopWall).toMatch(/repeat\(\s*auto-fill,\s*minmax\(180px,\s*1fr\)\)/);
    expect(desktopWall).toMatch(/padding:\s*8px var\(--lightink-library-pad-x\) 56px/);
    const desktopItem = cssRuleBodies(css, /\.lightink-library-item(?![\w-])/)[0];
    expect(cssLengthPx(cssDeclaration(desktopItem, 'gap'))[0]).toBe(10);
    const desktopContinue = cssRuleBodies(css, /\.lightink-library-continue(?![\w-\[])/)[0];
    expect(cssLengthPx(cssDeclaration(desktopContinue, 'padding'))[0]).toBe(6);
    expect(desktopContinue).toMatch(/max-width:\s*560px/);
    const desktopContinueCover =
      cssRuleBodies(css, /\.lightink-library-continue \.lightink-library-cover(?![\w-])/)[0] ?? '';
    expect(cssLengthPx(cssDeclaration(desktopContinueCover, 'width'))[0]).toBe(36);
    expect(cssLengthPx(cssDeclaration(desktopContinueCover, 'height'))[0]).toBe(52);

    const groupsEntryBlocks = cssRuleBodies(
      css,
      /\[data-library-nav=['"]?shelf['"]?\]\s+(?:\[data-library-shelf-groups\]|\.lightink-library-shelf-groups(?![\w-]))/,
    );
    const groupsEntry = groupsEntryBlocks[groupsEntryBlocks.length - 1] ?? '';
    expect(cssLengthPx(cssDeclaration(groupsEntry, 'min-width'))[0]).toBeGreaterThanOrEqual(44);
    expect(cssLengthPx(cssDeclaration(groupsEntry, 'min-height'))[0]).toBeGreaterThanOrEqual(44);
    expect(groupsEntry).toMatch(/background:\s*transparent/);
    expect(groupsEntry).not.toMatch(/color-mix\(in srgb, var\(--lightink-fg\) 7%/);
    expect(Number.parseInt(cssDeclaration(groupsEntry, 'font-weight') ?? '700', 10)).toBeLessThan(600);

    const filterEntryBlocks = cssRuleBodies(
      css,
      /\[data-library-nav=['"]?shelf['"]?\]\s+\.lightink-library-shelf-filter(?![\w:-])/,
    );
    const filterEntry = filterEntryBlocks[filterEntryBlocks.length - 1] ?? '';
    expect(cssLengthPx(cssDeclaration(filterEntry, 'min-width'))[0]).toBeGreaterThanOrEqual(44);
    expect(cssLengthPx(cssDeclaration(filterEntry, 'min-height'))[0]).toBeGreaterThanOrEqual(44);
    expect(filterEntry).toMatch(/background:\s*transparent/);
    expect(filterEntry).not.toMatch(/color-mix\(in srgb, var\(--lightink-fg\) 7%/);
    const filterWeight = Number.parseInt(cssDeclaration(filterEntry, 'font-weight') ?? '700', 10);
    expect(filterWeight).toBeGreaterThanOrEqual(500);
    expect(filterWeight).toBeLessThanOrEqual(650);

    const toolbarBlocks = cssRuleBodies(
      css,
      /\[data-library-nav=['"]?shelf['"]?\]\s+\.lightink-library-shelf-toolbar/,
    );
    const toolbarBlock = toolbarBlocks[toolbarBlocks.length - 1] ?? '';
    expect(toolbarBlock).not.toMatch(/min-height:\s*48px/);

    // 继续阅读是紧凑单行，不再用带边框抬升卡。
    const continueBlocks = cssRuleBodies(
      css,
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-continue/,
    );
    expect(continueBlocks.length).toBeGreaterThan(0);
    const continueBlock = continueBlocks[continueBlocks.length - 1] ?? '';
    const continuePadding = cssLengthPx(cssDeclaration(continueBlock, 'padding'));
    expect(Math.max(0, ...continuePadding)).toBeLessThanOrEqual(8);
    expect(continueBlock).not.toMatch(/border:\s*1px/);
    expect(continueBlock).not.toMatch(/--lightink-bg-elevated/);
    expect(continueBlock).toMatch(/background:\s*transparent/);
    expect(continueBlock).toMatch(/box-shadow:\s*none/);

    const touchContinueCoverBlocks = cssRuleBodies(
      css,
      /:is\(html\[data-android\], html\[data-touch-primary\]\)[\s\S]{0,80}?\.lightink-library-continue[\s\S]{0,40}?\.lightink-library-cover(?![\w-])/,
    );
    const touchContinueCover = touchContinueCoverBlocks[touchContinueCoverBlocks.length - 1] ?? '';
    expect(cssLengthPx(cssDeclaration(touchContinueCover, 'width'))[0]).toBe(36);
    expect(touchContinueCover).toMatch(/aspect-ratio:\s*2\s*\/\s*3/);
    const touchContinueOpenBlocks = cssRuleBodies(
      css,
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-continue-open/,
    );
    const touchContinueOpen = touchContinueOpenBlocks[touchContinueOpenBlocks.length - 1] ?? '';
    expect(cssLengthPx(cssDeclaration(touchContinueOpen, 'min-height'))[0]).toBe(48);

    const dismissBlocks = cssRuleBodies(
      css,
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-continue-dismiss/,
    );
    const dismissBlock = dismissBlocks[dismissBlocks.length - 1] ?? '';
    expect(cssLengthPx(cssDeclaration(dismissBlock, 'min-width'))[0]).toBeGreaterThanOrEqual(44);
    expect(cssLengthPx(cssDeclaration(dismissBlock, 'min-height'))[0]).toBeGreaterThanOrEqual(44);

    // 继续阅读标题单行省略；封面墙标题仍两行。
    const bannerTitleBlocks = cssRuleBodies(
      css,
      /:is\(html\[data-android\], html\[data-touch-primary\]\)[\s\S]{0,80}?\.lightink-library-continue-text strong/,
    );
    expect(bannerTitleBlocks.join('\n')).toMatch(/white-space:\s*nowrap/);
    expect(bannerTitleBlocks.join('\n')).not.toMatch(/-webkit-line-clamp:\s*2/);
    expect(bannerTitleBlocks.join('\n')).not.toMatch(/white-space:\s*normal/);
    expect(css).toMatch(/\.lightink-library-item-text strong\s*\{[^}]*-webkit-line-clamp:\s*2/);
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-item-text strong\s*\{[^}]*-webkit-line-clamp:\s*2/,
    );

    // 封面贴近标题；封面才是视觉主体。
    const itemBlocks = cssRuleBodies(
      css,
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-item(?![\w-])/,
    );
    const itemGap = cssLengthPx(cssDeclaration(itemBlocks[itemBlocks.length - 1] ?? '', 'gap'));
    expect(itemGap[0]).toBeGreaterThanOrEqual(6);
    expect(itemGap[0]).toBeLessThanOrEqual(10);
    const wallBlocks = cssRuleBodies(
      css,
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-cover-wall/,
    );
    const wallBlock = wallBlocks[wallBlocks.length - 1] ?? '';
    const wallColumnGap =
      cssLengthPx(cssDeclaration(wallBlock, 'column-gap'))[0] ??
      cssLengthPx(cssDeclaration(wallBlock, 'gap'))[1] ??
      cssLengthPx(cssDeclaration(wallBlock, 'gap'))[0];
    expect(wallColumnGap).toBeGreaterThan(12);

    // 墙底 padding ≥ 底栏 min-height 48px + safe-bottom，末行不被 Tab 挡住。
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-tabbar-tab\s*\{[^}]*min-height:\s*48px/,
    );
    const wallPad = cssDeclaration(wallBlock, 'padding-bottom') ?? cssDeclaration(wallBlock, 'padding') ?? '';
    expect(wallPad).toMatch(/48px/);
    expect(wallPad).toMatch(/--lightink-safe-bottom/);
    expect(wallPad).not.toMatch(/28px\s*\+\s*var\(--lightink-safe-bottom/);
  });

  it('fails if the phone wall stays two columns, the shelf wall loses auto-fill, or phone search stays 40px', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/library/library.css'), 'utf-8');

    const phoneWallBlocks = cssRuleBodies(
      css,
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-cover-wall/,
    );
    const phoneWall = phoneWallBlocks[phoneWallBlocks.length - 1] ?? '';
    expect(phoneWall).toMatch(/repeat\(\s*3,\s*minmax\(0,\s*1fr\)/);
    expect(phoneWall).not.toMatch(/repeat\(\s*2,\s*minmax\(0,\s*1fr\)/);
    expect(css).toMatch(/\.lightink-library-cover\s*\{[^}]*aspect-ratio:\s*2\s*\/\s*3/);

    const desktopWall = cssRuleBodies(css, /\.lightink-library-cover-wall/)[0] ?? '';
    expect(desktopWall).toMatch(/repeat\(\s*auto-fill,\s*minmax\(180px,\s*1fr\)\)/);
    expect(desktopWall).not.toMatch(/repeat\(\s*[23],\s*minmax\(0,\s*1fr\)/);
    const catalogWall =
      cssRuleBodies(
        css,
        /\.lightink-library\[data-library-nav=['"]catalog['"]\] \.lightink-library-cover-wall/,
      )[0] ?? '';
    expect(catalogWall).toMatch(
      /repeat\(\s*auto-fill,\s*minmax\(var\(--lightink-library-cover-min\),\s*var\(--lightink-library-cover-max\)\)/,
    );

    const searchBlocks = cssRuleBodies(
      css,
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-search(?![\w:-])/,
    );
    const searchBlock = searchBlocks[searchBlocks.length - 1] ?? '';
    const searchHeights = [
      ...cssLengthPx(cssDeclaration(searchBlock, 'min-height')),
      ...cssLengthPx(cssDeclaration(searchBlock, 'height')),
    ];
    expect(Math.max(0, ...searchHeights)).toBeGreaterThanOrEqual(44);
    expect(searchBlock).not.toMatch(/(?:^|[;\s])(?:min-)?height:\s*40px/);

    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-search\s*\{[^}]*background:\s*var\(--lightink-bg-sunken\)/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-tabbar\s*\{[^}]*position:\s*sticky[^}]*bottom:\s*0/,
    );
    expect(css).toMatch(
      /\.lightink-library-cover-wall[\s\S]{0,80}\.lightink-library-item--import\s*\{[^}]*order:\s*1/,
    );
    expect(css).toMatch(
      /\.lightink-library-cover--import\s*\{[^}]*border:\s*1\.5px dashed/,
    );
  });

  it('gives the manage dialogs near-full viewport width and compact UI type on phone chrome', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/library/library.css'), 'utf-8');
    // 分组/书源 dialog：移动断点下放宽宽度并接近全屏边距。
    expect(css).toMatch(
      /\.lightink-modal-overlay:is\(\.lightink-library-group-modal, \.lightink-library-source-modal\)\s*\{[^}]*position:\s*fixed[^}]*inset:\s*0[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/,
    );
    expect(css).toMatch(
      /\.lightink-library-membership-overlay\s*\{[^}]*position:\s*fixed[^}]*inset:\s*0/,
    );
    expect(css).toMatch(
      /\.lightink-modal-overlay\.lightink-library-cache-limit-modal\s*\{[^}]*position:\s*fixed[^}]*inset:\s*0/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\)\s*\{[^}]*--lightink-type-title:\s*1\.375rem[^}]*--lightink-type-body:\s*1rem[^}]*--lightink-type-ui:\s*0\.875rem[^}]*--lightink-type-caption:\s*0\.75rem/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\)\s*\.lightink-library-group-modal\s*\.lightink-modal-dialog,[\s\S]*?\.lightink-library-membership-dialog\s*\{[^}]*width:\s*calc\(100vw - 24px\)[^}]*max-width:\s*calc\(100vw - 24px\)[^}]*font-size:\s*var\(--lightink-type-ui\)/,
    );
    // 输入用 Material body-large（16px），避免 iOS 聚焦放大。
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-group-form input,[\s\S]*?\.lightink-library-cache-limit-form input\s*\{[^}]*min-height:\s*44px[^}]*font-size:\s*var\(--lightink-type-body\)/,
    );
    // dialog 按钮与 membership 选项行保持 ≥44px 触控目标。
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-group-form-actions button,[\s\S]*?\.lightink-library-membership-actions button\s*\{[^}]*min-height:\s*44px/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-membership-options label\s*\{[^}]*min-height:\s*44px/,
    );
    expectOverlayKeyboardInset(css, '.lightink-library-source-modal');
    expectOverlayKeyboardInset(css, '.lightink-library-group-modal');
    expectOverlayKeyboardInset(css, '.lightink-library-cache-limit-modal');
    expectOverlayKeyboardInset(css, '.lightink-library-membership-overlay');
    // 单一扣减（T4-A2）：membership dialog 的 max-height 不含 keyboard-inset 项，
    // inset 只由 overlay 的 padding-bottom 通道消费。
    expect(css).not.toMatch(
      /\.lightink-library-membership-dialog[^{}]*\{[^{}]*max-height\s*:[^;}]*--lightink-keyboard-inset/,
    );
  });

  it('lifts source/group/cache/membership overlays above the IME and still closes them at inset 0', async () => {
    const css = readFileSync(resolve(process.cwd(), 'src/library/library.css'), 'utf-8');
    expectOverlayKeyboardInset(css, '.lightink-library-source-modal');
    expectOverlayKeyboardInset(css, '.lightink-library-group-modal');
    expectOverlayKeyboardInset(css, '.lightink-library-cache-limit-modal');
    expectOverlayKeyboardInset(css, '.lightink-library-membership-overlay');

    const novel = localItem();
    const { deps, library } = collectionDependencies({ items: [novel] });
    await library.createGroup!('稍后读');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openSources(host);
    shownControl(host, '添加书库源').click();
    const sourceOverlay = document.querySelector<HTMLElement>('.lightink-library-source-modal')!;
    const sourceForm = sourceFormOf();
    expect(isShown(sourceOverlay)).toBe(true);
    const auth = sourceForm.elements.namedItem('auth') as HTMLSelectElement;
    auth.value = 'basic';
    auth.dispatchEvent(new Event('change', { bubbles: true }));
    const password = sourceForm.elements.namedItem('password') as HTMLInputElement;
    expect(password).toBeInstanceOf(HTMLInputElement);
    expect(password.hidden).toBe(false);
    password.focus();
    applyKeyboardInset(280);
    expect(document.documentElement.style.getPropertyValue('--lightink-keyboard-inset')).toBe(
      '280px',
    );
    expect(document.documentElement.hasAttribute('data-keyboard')).toBe(true);
    expect(isShown(sourceOverlay)).toBe(true);
    expect(isShown(password)).toBe(true);
    expect(isShown(sourceForm.querySelector('.lightink-library-primary'))).toBe(true);
    applyKeyboardInset(0);
    expect(document.documentElement.style.getPropertyValue('--lightink-keyboard-inset')).toBe('0px');
    expect(document.documentElement.hasAttribute('data-keyboard')).toBe(false);
    expect(isShown(sourceOverlay)).toBe(true);
    shownControl(sourceOverlay, '取消').click();
    expect(isShown(sourceOverlay)).toBe(false);

    await startCreateGroup(host);
    const groupOverlay = document.querySelector<HTMLElement>('.lightink-library-group-modal')!;
    expect(isShown(groupOverlay)).toBe(true);
    applyKeyboardInset(240);
    applyKeyboardInset(0);
    expect(isShown(groupOverlay)).toBe(true);
    shownControl(groupOverlay, '取消').click();
    expect(isShown(groupOverlay)).toBe(false);

    const card = itemCard(host, novel.id);
    card.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true, cancelable: true }));
    await settle();
    const membershipOverlay = document.querySelector<HTMLElement>(
      '.lightink-library-membership-overlay',
    )!;
    expect(isShown(membershipOverlay)).toBe(true);
    applyKeyboardInset(200);
    applyKeyboardInset(0);
    expect(isShown(membershipOverlay)).toBe(true);
    shownControl(membershipOverlay, '取消').click();
    expect(isShown(membershipOverlay)).toBe(false);

    await openManage(host);
    host.querySelector<HTMLButtonElement>('[aria-label="调整缓存上限"]')!.click();
    const cacheOverlay = document.querySelector<HTMLElement>('.lightink-library-cache-limit-modal')!;
    expect(isShown(cacheOverlay)).toBe(true);
    // 单一扣减（T4-A2）：bottom 通道完全交给 library.css 门控规则（内联
    // paddingBottom 会覆盖 sheet 的 max(safe-bottom, keyboard-inset) 通道）。
    expect(cacheOverlay.style.paddingBottom).toBe('');
    applyKeyboardInset(180);
    applyKeyboardInset(0);
    expect(isShown(cacheOverlay)).toBe(true);
    cacheOverlay.querySelector<HTMLButtonElement>('.lightink-library-cache-limit-cancel')!.click();
    expect(isShown(cacheOverlay)).toBe(false);
    view.destroy();
  });

  function tabButton(host: ParentNode, tab: string): HTMLButtonElement {
    const button = host.querySelector<HTMLButtonElement>(`[data-library-tab-item="${tab}"]`);
    if (!(button instanceof HTMLButtonElement)) throw new Error(`tab not found: ${tab}`);
    return button;
  }

  const SHELF_FILTER_LABELS = ['全部', '在读', '读完', '未读', '文字书', '漫画'] as const;

  function expectFullFilterLabels(labels: Array<string | undefined>): void {
    expect(labels).toEqual([...SHELF_FILTER_LABELS]);
    expect(labels.join('')).not.toContain('…');
    expect(labels).not.toContain('文字…');
  }

  function expectNoNowrapChipRow(host: ParentNode): void {
    const chips = libraryRoot(host).querySelector<HTMLElement>(
      '.lightink-library-content .lightink-library-shelf-chips',
    );
    if (chips instanceof HTMLElement) {
      expect(isMountedChrome(chips)).toBe(false);
    }
    const visibleChips = libraryRoot(host).querySelectorAll<HTMLButtonElement>(
      '.lightink-library-content .lightink-library-shelf-chip',
    );
    for (const chip of visibleChips) {
      expect(isMountedChrome(chip)).toBe(false);
    }
  }

  function shelfFilterEntry(host: ParentNode): HTMLButtonElement {
    const content =
      libraryRoot(host).querySelector('.lightink-library-content') ?? libraryRoot(host);
    const marked = content.querySelector<HTMLButtonElement>(
      '[data-library-shelf-filter], .lightink-library-shelf-filter',
    );
    if (marked instanceof HTMLButtonElement && isMountedChrome(marked)) {
      return marked;
    }
    const labeled = Array.from(content.querySelectorAll('button')).find((button) => {
      const text = button.textContent?.replace(/\s+/g, ' ').trim();
      const aria = button.getAttribute('aria-label')?.trim();
      return (
        (text === '筛选' ||
          aria === '筛选' ||
          aria === '打开筛选' ||
          aria?.startsWith('筛选:') === true ||
          aria?.startsWith('筛选：') === true) &&
        button.dataset.shelfGroup === undefined &&
        isMountedChrome(button)
      );
    });
    if (!(labeled instanceof HTMLButtonElement)) {
      throw new Error('shelf filter entry not found');
    }
    return labeled;
  }

  function shelfFilterOptionScope(host: ParentNode): ParentNode {
    const panel = document.querySelector(
      '[data-library-shelf-filters], .lightink-library-shelf-filters, .lightink-library-shelf-filter-menu, [data-library-filter-sheet], .lightink-library-filter-sheet',
    );
    if (panel instanceof HTMLElement) return panel;
    return libraryRoot(host).querySelector('.lightink-library-content') ?? libraryRoot(host);
  }

  function isShelfFilterOption(button: HTMLButtonElement): boolean {
    return (
      button.closest('.lightink-library-nav') === null &&
      button.closest('.lightink-library-shelf-chips') === null
    );
  }

  function shelfFilterButtons(host: ParentNode): HTMLButtonElement[] {
    return Array.from(
      shelfFilterOptionScope(host).querySelectorAll<HTMLButtonElement>('[data-shelf-group]'),
    ).filter((button) => isShelfFilterOption(button) && isMountedChrome(button));
  }

  function shelfFilterOptions(host: ParentNode): HTMLButtonElement[] {
    return Array.from(
      shelfFilterOptionScope(host).querySelectorAll<HTMLButtonElement>('[data-shelf-group]'),
    ).filter(isShelfFilterOption);
  }

  async function openShelfFilters(host: ParentNode): Promise<HTMLButtonElement[]> {
    let buttons = shelfFilterButtons(host);
    if (buttons.length === 0) {
      shelfFilterEntry(host).click();
      await waitForShown(
        () => shelfFilterButtons(host).length > 0,
        'shelf filters did not open',
      );
      buttons = shelfFilterButtons(host);
    }
    return buttons;
  }

  async function chooseShelfFilter(host: ParentNode, shelfGroup: string): Promise<void> {
    const buttons = await openShelfFilters(host);
    const target = buttons.find((button) => button.dataset.shelfGroup === shelfGroup);
    if (!(target instanceof HTMLButtonElement)) {
      throw new Error(`shelf filter not found: ${shelfGroup}`);
    }
    target.click();
    await settle();
  }

  function currentShelfFilters(host: ParentNode): string[] {
    const fromOptions = shelfFilterOptions(host).filter(
      (button) =>
        button.classList.contains('is-active') ||
        button.getAttribute('aria-current') !== null ||
        button.getAttribute('aria-checked') === 'true',
    );
    if (fromOptions.length > 0) {
      return fromOptions.map((button) => button.dataset.shelfGroup ?? '');
    }
    try {
      const entry = shelfFilterEntry(host);
      if (entry.dataset.shelfGroup) return [entry.dataset.shelfGroup];
    } catch {
      // Filter chrome may be closed after a selection; wall state is the source of truth.
    }
    return [];
  }

  function groupsSheetHandle(sheet: HTMLElement): HTMLElement {
    const handle = sheet.querySelector<HTMLElement>(
      '.lightink-library-groups-sheet-handle, [data-sheet-handle]',
    );
    if (!(handle instanceof HTMLElement)) {
      throw new Error('groups sheet handle not found');
    }
    return handle;
  }

  function expectPointerCapableHandle(handle: HTMLElement, sheet: HTMLElement): void {
    expect(handle, 'handle must be a child node, not the sheet ::after').not.toBe(sheet);
    expect(sheet.contains(handle)).toBe(true);
    expect(handle.hidden).toBe(false);
    const inline = handle.style.pointerEvents;
    if (inline) {
      expect(inline).not.toBe('none');
    }
  }

  /** 首页「分组」入口：筛选入口外侧独立控件，不是第六个 data-shelf-group。 */
  function shelfGroupsEntry(host: ParentNode): HTMLButtonElement {
    const content =
      libraryRoot(host).querySelector('.lightink-library-content') ?? libraryRoot(host);
    const marked = content.querySelector<HTMLButtonElement>(
      '[data-library-shelf-groups], .lightink-library-shelf-groups',
    );
    if (
      marked instanceof HTMLButtonElement &&
      isMountedChrome(marked) &&
      marked.dataset.shelfGroup === undefined
    ) {
      return marked;
    }
    const labeled = Array.from(content.querySelectorAll('button')).find((button) => {
      const text = button.textContent?.replace(/\s+/g, ' ').trim();
      const aria = button.getAttribute('aria-label')?.trim();
      return (
        (text === '分组' || aria === '分组' || aria?.startsWith('分组:') === true) &&
        button.dataset.shelfGroup === undefined &&
        isMountedChrome(button)
      );
    });
    if (!(labeled instanceof HTMLButtonElement)) {
      throw new Error('shelf groups entry not found');
    }
    return labeled;
  }

  function shelfGroupsSheetQuery(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[data-library-groups-sheet]');
  }

  function shelfGroupsSheet(): HTMLElement {
    const sheet = shelfGroupsSheetQuery();
    if (!(sheet instanceof HTMLElement) || !isShown(sheet)) {
      throw new Error('shelf groups sheet not found');
    }
    return sheet;
  }

  async function openShelfGroupsSheet(host: ParentNode): Promise<HTMLElement> {
    shelfGroupsEntry(host).click();
    await waitForShown(
      () => isShown(shelfGroupsSheetQuery()),
      'shelf groups sheet did not open',
    );
    return shelfGroupsSheet();
  }

  function sheetGroupButton(sheet: HTMLElement, name: string): HTMLButtonElement {
    const labeled = Array.from(sheet.querySelectorAll('button')).find((button) => {
      const text = button.textContent?.replace(/\s+/g, ' ').trim();
      return (
        (text === name || text?.endsWith(name) === true) &&
        button.dataset.shelfGroup === undefined &&
        isShown(button)
      );
    });
    if (!(labeled instanceof HTMLButtonElement)) {
      throw new Error(`groups sheet item not found: ${name}`);
    }
    return labeled;
  }

  it('renders the bottom tab bar instead of the hamburger drawer under mobile chrome', async () => {
    document.documentElement.setAttribute('data-android', '');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies());
    await view.show();

    const root = libraryRoot(host);
    expect(host.querySelector('.lightink-library-nav-menu')).toBeNull();
    expect(host.querySelector('.lightink-library-nav-backdrop')).toBeNull();
    expect(root.dataset.libraryDrawer).toBeUndefined();
    expect(root.dataset.libraryNav).toBe('shelf');
    expect(root.dataset.libraryTab).toBe('shelf');
    expect(host.querySelector('.lightink-library-header h1')?.textContent).toBe('书架');
    // jsdom 无 760 断点：flag 下 hidden 保持 false，标题由 CSS 在 ≤760 隐藏。
    expect(host.querySelector<HTMLElement>('.lightink-library-header h1')?.hidden).toBe(false);
    expect(isShown(host.querySelector('.lightink-library-cover-wall'))).toBe(true);
    expect(host.querySelector('.lightink-library-item--cover')).not.toBeNull();

    const tabbar = host.querySelector<HTMLElement>('.lightink-library-tabbar');
    expect(tabbar).not.toBeNull();
    const tabs = Array.from(
      tabbar!.querySelectorAll<HTMLButtonElement>('[data-library-tab-item]'),
    );
    expect(tabs.map((tab) => tab.dataset.libraryTabItem)).toEqual([
      'shelf',
      'sources',
      'manage',
    ]);
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual([
      '书架',
      '书源',
      '管理',
    ]);
    expect(tabButton(host, 'shelf').getAttribute('aria-current')).toBe('page');
    view.destroy();
  });

  it('opens a catalog from the sources tab and returns to the source list', async () => {
    document.documentElement.setAttribute('data-android', '');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies());
    await view.show();

    const root = libraryRoot(host);
    tabButton(host, 'manage').click();
    await waitForShown(
      () => root.dataset.libraryNav === 'manage',
      'manage section did not activate',
    );
    expect(root.dataset.libraryTab).toBe('manage');
    expect(host.querySelector('h1')?.textContent).toBe('管理');
    expect(isShown(host.querySelector('.lightink-library-manage-panel'))).toBe(true);
    expect(isShown(host.querySelector('.lightink-library-manage-row'))).toBe(true);
    expect(isShown(host.querySelector('.lightink-library-header-import'))).toBe(false);

    tabButton(host, 'sources').click();
    await waitForShown(
      () => root.dataset.libraryNav === 'sources',
      'sources tab did not land on the source list',
    );
    expect(root.dataset.libraryTab).toBe('sources');
    expect(host.querySelector('h1')?.textContent).toBe('书库源');
    expect(isShown(host.querySelector('.lightink-library-header-import'))).toBe(false);
    expect(host.querySelector('.lightink-library-catalog-hint')).toBeNull();
    expect(host.querySelector('.lightink-library-nav')).not.toBeNull();
    expect(host.querySelector('.lightink-library-sources')).not.toBeNull();

    shownButtonWithText(host, '测试书库').click();
    await waitForShown(
      () => root.dataset.libraryNav === 'catalog',
      'source catalog did not open',
    );
    expect(root.dataset.libraryTab).toBe('sources');
    expect(host.querySelector('h1')?.textContent).toBe('测试书库');
    expect(host.querySelector('.lightink-library-nav')).not.toBeNull();
    expect(host.querySelector('.lightink-library-items')).not.toBeNull();
    expect(host.querySelector('.lightink-library-back-to-shelf')?.textContent).toContain(
      '返回书源',
    );
    host.querySelector<HTMLButtonElement>('.lightink-library-back-to-shelf')!.click();
    await waitForShown(
      () => root.dataset.libraryNav === 'sources',
      'catalog back did not return to the source list',
    );
    expect(host.querySelector('h1')?.textContent).toBe('书库源');

    shownButtonWithText(host, '测试书库').click();
    await waitForShown(
      () => root.dataset.libraryNav === 'catalog',
      'source catalog did not reopen from the list',
    );

    tabButton(host, 'sources').click();
    await waitForShown(
      () => root.dataset.libraryNav === 'sources',
      'sources tab did not return to the source list',
    );
    expect(root.dataset.libraryTab).toBe('sources');
    expect(host.querySelector('h1')?.textContent).toBe('书库源');

    shownButtonWithText(host, '测试书库').click();
    await waitForShown(
      () => root.dataset.libraryNav === 'catalog',
      'source catalog did not reopen',
    );
    tabButton(host, 'shelf').click();
    await waitForShown(
      () => root.dataset.libraryNav === 'shelf',
      'shelf tab did not activate',
    );
    expect(root.dataset.libraryTab).toBe('shelf');
    expect(isShown(host.querySelector('.lightink-library-header-import'))).toBe(true);
    tabButton(host, 'sources').click();
    await waitForShown(
      () => root.dataset.libraryNav === 'sources',
      'sources tab did not reopen the source list after leaving a catalog',
    );
    expect(root.dataset.libraryTab).toBe('sources');
    expect(host.querySelector('h1')?.textContent).toBe('书库源');
    expect(host.querySelector('.lightink-library-sources')).not.toBeNull();
    view.destroy();
  });

  it('puts navigation folders in the mobile cover wall and names catalog search after the source', async () => {
    document.documentElement.setAttribute('data-android', '');
    const fiction = navigationEntry({
      id: 'nav-1',
      itemId: 'nav-item-1',
      title: '小说分类',
      navigationUrl: 'https://books.example/opds/fiction',
    });
    const browse = vi.fn(async (_sourceId: string, url?: string) => {
      if (url === fiction.navigationUrl) {
        return feed({
          title: '小说',
          entries: [{ ...entry, id: 'entry-2', itemId: 'item-2', title: '分类小说' }],
        });
      }
      return feed({ entries: [fiction] });
    });
    const base = dependencies();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies({ opds: { ...base.opds, browse } }));
    await view.show();

    tabButton(host, 'sources').click();
    await waitForShown(
      () => libraryRoot(host).dataset.libraryNav === 'sources',
      'sources tab did not open',
    );
    shownButtonWithText(host, '测试书库').click();
    await waitForShown(
      () => libraryRoot(host).dataset.libraryNav === 'catalog',
      'source catalog did not open',
    );

    const search = host.querySelector<HTMLInputElement>('.lightink-library-search input');
    expect(search?.placeholder).toBe('搜索 测试书库');
    await waitForShown(
      () => host.querySelector('.lightink-library-cover-wall .lightink-library-catalog-folder') !== null,
      'catalog folders did not appear in the cover wall',
    );
    expect(host.querySelector('.lightink-library-cover-wall .lightink-library-catalog-folder')?.textContent).toContain(
      '小说分类',
    );
    expect(host.textContent).not.toContain('暂无作品');
    expect(host.textContent).not.toContain('No books found');

    host.querySelector<HTMLButtonElement>('.lightink-library-catalog-folder')!.click();
    await settle();
    expect(browse).toHaveBeenCalledWith('source-1', fiction.navigationUrl);
    expect(host.textContent).toContain('分类小说');
    expect(host.querySelector('h1')?.textContent).toBe('小说分类');

    host.querySelector<HTMLButtonElement>('.lightink-library-back-to-shelf')!.click();
    await settle();
    expect(libraryRoot(host).dataset.libraryNav).toBe('catalog');
    expect(host.querySelector('.lightink-library-catalog-folder')?.textContent).toContain('小说分类');
    expect(host.querySelector('.lightink-library-back-to-shelf')?.textContent).toContain('返回书源');
    view.destroy();
  });

  it('closes the mobile book-details sheet with the close control, backdrop, and Escape', async () => {
    document.documentElement.setAttribute('data-android', '');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies());
    await view.show();

    await openCatalog(host);
    itemRow(host, 'item-1').click();
    await settle();
    const pane = host.querySelector<HTMLElement>('.lightink-library-detail');
    const backdrop = host.querySelector<HTMLElement>('.lightink-library-detail-backdrop');
    expect(pane instanceof HTMLElement && isShown(pane)).toBe(true);
    expect(backdrop instanceof HTMLElement && backdrop.hidden).toBe(false);
    expect(pane?.getAttribute('role')).toBe('dialog');
    expect(pane?.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(pane?.querySelector('.lightink-library-detail-close'));
    expect(pane?.querySelector('.lightink-library-detail-close')?.getAttribute('aria-label')).toBe(
      '关闭',
    );

    host.querySelector<HTMLButtonElement>('.lightink-library-detail-close')!.click();
    expect(isShown(pane)).toBe(false);
    expect(backdrop?.hidden).toBe(true);
    expect(document.activeElement).toBe(itemRow(host, 'item-1'));

    itemRow(host, 'item-1').click();
    await settle();
    expect(isShown(pane)).toBe(true);
    backdrop!.click();
    expect(isShown(pane)).toBe(false);

    itemRow(host, 'item-1').click();
    await settle();
    const consumed = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    libraryRoot(host).dispatchEvent(consumed);
    expect(consumed.defaultPrevented).toBe(true);
    expect(isShown(pane)).toBe(false);
    expect(libraryRoot(host).dataset.libraryNav).toBe('catalog');
    view.destroy();
  });

  it('opens the cache limit as a dialog that Escape (Android back) consumes', async () => {
    document.documentElement.setAttribute('data-android', '');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies());
    await view.show();

    const root = libraryRoot(host);
    tabButton(host, 'manage').click();
    await waitForShown(
      () => root.dataset.libraryNav === 'manage',
      'manage section did not activate',
    );

    host.querySelector<HTMLButtonElement>('[aria-label="调整缓存上限"]')!.click();
    const panel = host.querySelector<HTMLElement>('.lightink-library-manage-panel')!;
    const overlay = document.querySelector<HTMLElement>('.lightink-library-cache-limit-modal')!;
    expect(panel.dataset.managePage).toBe('cache-limit');
    expect(isShown(overlay)).toBe(true);
    expect(overlay.parentElement).toBe(document.body);
    expect(isShown(panel.querySelector('.lightink-library-manage-home'))).toBe(true);

    // 弹层打开时合成 Escape（Android 返回）被消费，关掉弹层。
    const input = overlay.querySelector<HTMLInputElement>('input[name="cacheLimitGiB"]')!;
    const consumed = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(consumed);
    expect(consumed.defaultPrevented).toBe(true);
    expect(panel.dataset.managePage).toBe('home');
    expect(isShown(overlay)).toBe(false);

    // 弹层未打开时不消费，交还分层链（书架顶层 → 系统默认）。
    const passthrough = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    panel.dispatchEvent(passthrough);
    expect(passthrough.defaultPrevented).toBe(false);

    // 取消按钮同样关掉弹层。
    host.querySelector<HTMLButtonElement>('[aria-label="调整缓存上限"]')!.click();
    expect(isShown(overlay)).toBe(true);
    overlay.querySelector<HTMLButtonElement>('.lightink-library-cache-limit-cancel')!.click();
    expect(isShown(overlay)).toBe(false);
    expect(isShown(panel.querySelector('.lightink-library-manage-home'))).toBe(true);
    view.destroy();
  });

  it('keeps custom and smart group names off the phone shelf filters', async () => {
    document.documentElement.setAttribute('data-android', '');
    const novel = localItem({
      id: 'local:/ebook/hell-01.epub',
      title: '地狱模式 - 01',
      authors: ['海猫'],
      localPath: '/ebook/文库版/地狱模式 - 01.epub',
      extension: 'epub',
    });
    const { deps, library } = collectionDependencies({ items: [novel] });
    await library.createGroup!('夏日书单');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expectNoNowrapChipRow(host);
    const filterButtons = await openShelfFilters(host);
    expectFullFilterLabels(
      filterButtons.map(
        (button) => button.querySelector('.lightink-library-group-label')?.textContent?.trim(),
      ),
    );
    const filterText = filterButtons.map((button) => button.textContent ?? '').join('');
    expect(filterText).not.toContain('夏日书单');
    expect(filterText).not.toContain('EPUB');
    expect(
      filterButtons.some(
        (button) =>
          button.matches('[data-library-group-id], [data-group-id], [data-smart-group-id]'),
      ),
    ).toBe(false);
    view.destroy();
  });

  it('exposes an independent Groups entry outside the shelf filter control', async () => {
    document.documentElement.setAttribute('data-android', '');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies());
    await view.show();

    expectNoNowrapChipRow(host);
    const filter = shelfFilterEntry(host);
    const entry = shelfGroupsEntry(host);
    const toolbar = libraryRoot(host).querySelector<HTMLElement>('.lightink-library-shelf-toolbar');
    expect(entry.dataset.shelfGroup).toBeUndefined();
    expect(entry.getAttribute('role')).not.toBe('radio');
    expect(filter.contains(entry)).toBe(false);
    expect(entry.contains(filter)).toBe(false);
    expect(entry.textContent?.replace(/\s+/g, ' ').trim() === '分组' || entry.getAttribute('aria-label') === '分组').toBe(
      true,
    );
    expect(entry.style.display).toBe('');
    expect(toolbar?.style.display).toBe('');
    view.destroy();
  });

  it('opens a custom group cover wall from the Groups bottom sheet', async () => {
    document.documentElement.setAttribute('data-android', '');
    const grouped = localItem({
      id: 'local:/books/grouped.epub',
      title: '分组小说',
      localPath: '/books/grouped.epub',
    });
    const other = localItem({
      id: 'local:/books/other.epub',
      title: '未分组小说',
      localPath: '/books/other.epub',
    });
    const { deps, library } = collectionDependencies({ items: [grouped, other] });
    const created = await library.createGroup!('夏日书单');
    await library.setGroupMember!(created.id, grouped.id, true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expectNoNowrapChipRow(host);
    const filterText = (await openShelfFilters(host)).map((button) => button.textContent ?? '').join('');
    expect(filterText).not.toContain('夏日书单');
    const sheet = await openShelfGroupsSheet(host);
    expect(sheet.textContent).toContain('夏日书单');
    expectPointerCapableHandle(groupsSheetHandle(sheet), sheet);
    expect(shelfFilterEntry(host).contains(sheetGroupButton(sheet, '夏日书单'))).toBe(false);

    sheetGroupButton(sheet, '夏日书单').click();
    await settle();
    expect(isShown(shelfGroupsSheetQuery())).toBe(false);
    expect(wallHeading(host).textContent).toBe('夏日书单 · 1');
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);
    expect(itemRow(host, grouped.id).textContent).toContain('分组小说');
    expect(host.querySelector(`[data-item-id="${other.id}"]`)).toBeNull();
    expect(currentShelfFilters(host)).toEqual([]);
    expect(shelfFilterEntry(host).textContent?.replace(/\s+/g, ' ').trim()).toBe('全部');
    expect(shelfGroupsEntry(host).textContent?.replace(/\s+/g, ' ').trim()).toBe('夏日书单');
    expect((await openShelfFilters(host)).map((button) => button.textContent ?? '').join('')).not.toContain(
      '夏日书单',
    );
    view.destroy();
  });

  it('styles the portaled Groups list as a 48px column without a library ancestor', async () => {
    const css = readFileSync(resolve(process.cwd(), 'src/library/library.css'), 'utf-8');
    const listBlocks = cssRuleBodies(
      css,
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-groups-sheet-list/,
    );
    const listBlock = listBlocks[listBlocks.length - 1] ?? '';
    expect(listBlock).toMatch(/flex-direction:\s*column/);
    expect(cssLengthPx(cssDeclaration(listBlock, 'gap'))[0]).toBeGreaterThanOrEqual(8);

    const itemBlocks = cssRuleBodies(
      css,
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-groups-sheet-item(?![\w-])/,
    );
    const itemBlock = itemBlocks[itemBlocks.length - 1] ?? '';
    expect(cssLengthPx(cssDeclaration(itemBlock, 'min-width'))[0]).toBeGreaterThanOrEqual(48);
    expect(cssLengthPx(cssDeclaration(itemBlock, 'min-height'))[0]).toBeGreaterThanOrEqual(48);
    expect(css).toMatch(/\.lightink-library-groups-sheet-handle\s*\{/);
    expect(css).not.toMatch(
      /\.lightink-library-groups-sheet-handle\s*\{[^}]*pointer-events:\s*none/,
    );

    document.documentElement.setAttribute('data-android', '');
    const grouped = localItem({
      id: 'local:/books/grouped-sheet.epub',
      title: '分组小说',
      localPath: '/books/grouped-sheet.epub',
    });
    const { deps, library } = collectionDependencies({ items: [grouped] });
    const created = await library.createGroup!('夏日书单');
    await library.setGroupMember!(created.id, grouped.id, true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const sheet = await openShelfGroupsSheet(host);
    expect(sheet.parentElement).toBe(document.body);
    expect(libraryRoot(host).contains(sheet)).toBe(false);
    expectPointerCapableHandle(groupsSheetHandle(sheet), sheet);
    const list = sheet.querySelector('.lightink-library-groups-sheet-list');
    expect(list).not.toBeNull();
    const item = sheetGroupButton(sheet, '夏日书单');
    expect(item.classList.contains('lightink-library-groups-sheet-item')).toBe(true);
    expect(list?.contains(item)).toBe(true);
    view.destroy();
  });

  it('keeps the current filter when the Groups sheet is empty or not used', async () => {
    document.documentElement.setAttribute('data-android', '');
    const unread = localItem();
    const novel = localItem({
      id: 'local:/books/c.epub',
      title: '续读小说',
      localPath: '/books/c.epub',
    });
    const getProgress = vi.fn((item: LibraryProgressQuery) => {
      if (item.id === unread.id) return { status: 'not-started' as const };
      return { status: 'in-progress' as const, unit: 'chapter' as const, index: 2, ratio: 0.4, percent: 21 };
    });
    const emptyHost = document.createElement('div');
    document.body.appendChild(emptyHost);
    const emptyView = createLibraryView(emptyHost, collectionDependencies({ items: [] }).deps);
    await emptyView.show();

    await openShelfFilters(emptyHost);
    expect(currentShelfFilters(emptyHost)).toEqual(['all']);
    const emptySheet = await openShelfGroupsSheet(emptyHost);
    expect(emptySheet.textContent).toMatch(/没有分组|No collections yet/);
    expectPointerCapableHandle(groupsSheetHandle(emptySheet), emptySheet);
    expect(currentShelfFilters(emptyHost)).toEqual(['all']);
    expect(isMountedChrome(shelfGroupsEntry(emptyHost))).toBe(true);
    emptyView.destroy();
    emptyHost.remove();

    const { deps } = collectionDependencies({ items: [unread, novel], getProgress });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await chooseShelfFilter(host, 'in-progress');
    expect(currentShelfFilters(host)).toEqual(['in-progress']);
    expect(wallHeading(host).textContent).toBe('在读 · 1');
    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);
    expect(itemRow(host, novel.id).textContent).toContain('续读小说');

    await openShelfGroupsSheet(host);
    expect(currentShelfFilters(host)).toEqual(['in-progress']);
    expect(itemRow(host, novel.id).textContent).toContain('续读小说');
    expect(host.querySelector(`[data-item-id="${unread.id}"]`)).toBeNull();
    view.destroy();
  });

  it('returns to All when the selected group is no longer available', async () => {
    document.documentElement.setAttribute('data-android', '');
    const grouped = localItem({
      id: 'local:/books/grouped.epub',
      title: '分组小说',
      localPath: '/books/grouped.epub',
    });
    const other = localItem({
      id: 'local:/books/other.epub',
      title: '未分组小说',
      localPath: '/books/other.epub',
    });
    const { deps, library } = collectionDependencies({ items: [grouped, other] });
    const created = await library.createGroup!('夏日书单');
    await library.setGroupMember!(created.id, grouped.id, true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const sheet = await openShelfGroupsSheet(host);
    sheetGroupButton(sheet, '夏日书单').click();
    await settle();
    expect(itemRow(host, grouped.id)).toBeTruthy();
    expect(host.querySelector(`[data-item-id="${other.id}"]`)).toBeNull();

    await library.deleteGroup!(created.id);
    await view.refresh();
    expect(isShown(shelfGroupsSheetQuery())).toBe(false);
    expect(currentShelfFilters(host)).toEqual(['all']);
    expect(itemRow(host, grouped.id)).toBeTruthy();
    expect(itemRow(host, other.id)).toBeTruthy();
    expect(() => collectionButton(host, '夏日书单')).toThrow(/collection button not found/);
    view.destroy();
  });

  it('hides the Groups entry when leaving the shelf tab', async () => {
    document.documentElement.setAttribute('data-android', '');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies());
    await view.show();

    expect(isMountedChrome(shelfGroupsEntry(host))).toBe(true);

    tabButton(host, 'manage').click();
    await waitForShown(
      () => libraryRoot(host).dataset.libraryNav === 'manage',
      'manage section did not activate',
    );
    expect(host.querySelector('.lightink-library-content .lightink-library-shelf-chips')).toBeNull();
    expect(isShown(host.querySelector('[data-library-shelf-groups], .lightink-library-shelf-groups'))).toBe(
      false,
    );
    expect(isShown(shelfGroupsSheetQuery())).toBe(false);

    tabButton(host, 'sources').click();
    await waitForShown(
      () => libraryRoot(host).dataset.libraryNav === 'sources',
      'sources tab did not activate',
    );
    expect(isShown(host.querySelector('[data-library-shelf-groups], .lightink-library-shelf-groups'))).toBe(
      false,
    );

    tabButton(host, 'shelf').click();
    await waitForShown(
      () => libraryRoot(host).dataset.libraryNav === 'shelf',
      'shelf tab did not activate',
    );
    expect(isMountedChrome(shelfGroupsEntry(host))).toBe(true);
    view.destroy();
  });

  it('does not mount the tab bar without the mobile chrome flags', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies());
    await view.show();

    expect(host.querySelector('.lightink-library-tabbar')).toBeNull();
    expect(host.querySelector('.lightink-library-nav-menu')).toBeNull();
    expect(host.querySelector('.lightink-library-content .lightink-library-shelf-chips')).toBeNull();
    expect(isShown(host.querySelector('[data-library-shelf-groups], .lightink-library-shelf-groups'))).toBe(
      false,
    );
    expect(isShown(shelfGroupsSheetQuery())).toBe(false);
    expect(isShown(host.querySelector('.lightink-library-nav'))).toBe(true);
    expect(host.querySelector('[data-shelf-group="all"]')).toBeTruthy();
    expect(libraryRoot(host).dataset.libraryNav).toBe('shelf');
    view.destroy();
  });

  it('does not promote the phone tab bar or chip strip as primary navigation beyond 760px', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/library/library.css'), 'utf-8');
    expect(css).toMatch(/\.lightink-library-tabbar\s*\{\s*display:\s*none/);
    expect(css).toMatch(/\.lightink-library-shelf-chips\s*\{\s*display:\s*none/);
    expect(css).toMatch(/\.lightink-library-shelf-groups\s*\{\s*display:\s*none/);
    expect(css).toMatch(/\.lightink-library-groups-sheet\s*\{\s*display:\s*none/);
    expect(css).toMatch(
      /@media \(max-width: 760px\)[\s\S]*:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-tabbar\s*\{[^}]*display:\s*grid/,
    );
    expect(css).not.toMatch(
      /@media \(max-width: 760px\)[\s\S]*\[data-library-nav=['"]?shelf['"]?\]\s+\.lightink-library-shelf-chips\s*\{[^}]*display:\s*flex[^}]*flex-wrap:\s*nowrap/,
    );
    expect(css).toMatch(
      /@media \(max-width: 760px\)[\s\S]*\[data-library-nav=['"]?shelf['"]?\]\s+\.lightink-library-shelf-groups\s*\{[^}]*display:\s*(?:flex|inline-flex|grid|block)/,
    );
    expect(css).toMatch(
      /@media \(max-width: 760px\)[\s\S]*\[data-library-nav=['"]?shelf['"]?\]\s+\.lightink-library-nav\s*\{[^}]*display:\s*none/,
    );
    const bodyRule = css.match(/\.lightink-library-body\s*\{([^}]*)\}/);
    expect(bodyRule).not.toBeNull();
    expect(bodyRule![1]).toMatch(/display:\s*grid/);
    expect(bodyRule![1]).toMatch(/grid-template-columns/);
  });

  it('styles touch-only sheet transitions, handle pseudo-bar, and long-press feedback (T3)', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/library/library.css'), 'utf-8');
    // sheet 开关过渡：data-open 驱动 dialog 滑入/滑出，全部触屏门控。
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-groups-sheet-dialog\s*\{[^}]*transition:\s*transform 220ms ease-out,\s*opacity 220ms ease-out/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\)\s*\.lightink-library-groups-sheet:not\(\[data-open\]\)\s*\.lightink-library-groups-sheet-dialog\s*\{[^}]*transform:\s*translateY\(100%\)[^}]*opacity:\s*0/,
    );
    // 把手伪条 ::before :active 加深（本体 scale 之外的伪条反馈）。
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\)\s*\.lightink-library-groups-sheet-handle:active::before\s*\{[^}]*color-mix\(in srgb, var\(--lightink-fg\) 36%, transparent\)/,
    );
    // 长按按住反馈：书架行/自定义分组行两处绑定点。
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-item--cover\.is-pressing,\s*:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-library-custom-group-row\.is-pressing\s*\{[^}]*transform:\s*scale\(0\.98\)[^}]*transition:\s*transform 100ms ease/,
    );
    // 筛选/分组入口休息态 hover 恢复（非展开/非激活态）。
    expect(css).toMatch(
      /\.lightink-library-shelf-filter:not\(\[aria-expanded='true'\]\):not\(\.is-active\):hover:not\(:active\)/,
    );
    expect(css).toMatch(
      /\.lightink-library-shelf-groups:not\(\[aria-expanded='true'\]\):not\(\.is-active\):hover:not\(:active\)/,
    );
    // detail-handle hover 驻留中和：恢复基础态 22%。
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\)\s*\.lightink-library-detail-handle:hover:not\(:disabled\):not\(:active\)\s*\{[^}]*color-mix\(in srgb, var\(--lightink-fg\) 22%, transparent\)/,
    );
    // Link and password forms share the keyboard-safe overlay in theme.css.
    expect(css).not.toMatch(
      /\.lightink-modal-overlay:has\(#lightink-archive-password\)\s*\{[^}]*--lightink-keyboard-inset/,
    );
  });

  it('drives the touch groups sheet through the data-open state machine (T3)', async () => {
    document.documentElement.setAttribute('data-android', '');
    const novel = localItem();
    const { deps } = collectionDependencies({ items: [novel] });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const sheet = await openShelfGroupsSheet(host);
    // 打开：容器挂 data-open（jsdom 无过渡样式，dialog 即时到位，与瞬跳等价）。
    expect(sheet.dataset.open).toBe('');

    // 关闭：摘 data-open；jsdom computed transition-duration 为 0 → hidden 同步落地。
    sheet.querySelector<HTMLElement>('.lightink-library-groups-sheet-backdrop')!.click();
    await settle();
    expect(sheet.dataset.open).toBeUndefined();
    expect(sheet.hidden).toBe(true);

    // 重开：data-open 回挂，无僵尸关闭态。
    const reopened = await openShelfGroupsSheet(host);
    expect(reopened.dataset.open).toBe('');
    view.destroy();
  });

  /** stub computed transition-duration 走异步退场分支（真机 220ms 过渡窗口）。 */
  function stubSheetTransitionDuration(): void {
    vi.spyOn(window, 'getComputedStyle').mockImplementation(
      () =>
        ({
          transitionDuration: '0.22s',
          getPropertyValue: () => '',
        }) as unknown as CSSStyleDeclaration,
    );
  }

  it('aria-expanded keeps the data-open truth through the conceal window (FB1)', async () => {
    document.documentElement.setAttribute('data-android', '');
    stubSheetTransitionDuration();
    try {
      const grouped = localItem({
        id: 'local:/books/grouped.epub',
        title: '分组小说',
        localPath: '/books/grouped.epub',
      });
      const other = localItem({
        id: 'local:/books/other.epub',
        title: '未分组小说',
        localPath: '/books/other.epub',
      });
      const { deps, library } = collectionDependencies({ items: [grouped, other] });
      const created = await library.createGroup!('夏日书单');
      await library.setGroupMember!(created.id, grouped.id, true);
      const host = document.createElement('div');
      document.body.appendChild(host);
      const view = createLibraryView(host, deps);
      await view.show();

      const entry = shelfGroupsEntry(host);
      const sheet = await openShelfGroupsSheet(host);
      expect(entry.getAttribute('aria-expanded')).toBe('true');

      // sheet 选项关闭链：selectShelfGroup → close → activateShelf（同步
      // syncPageChrome → syncMobileGroupsChrome）在退场窗口内重跑。
      sheetGroupButton(sheet, '夏日书单').click();
      // 退场窗口内：hidden 延迟落地、data-open 已摘；aria-expanded 不得被同步
      // 重跑重置回「展开」（旧实现用 !hidden 推导，触屏状态过期）。
      expect(sheet.dataset.open).toBeUndefined();
      expect(sheet.hidden).toBe(false);
      expect(entry.getAttribute('aria-expanded')).toBe('false');
      view.destroy();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('conceal 窗口内二次点击入口是重开而不是吞成二次 close（FB3）', async () => {
    document.documentElement.setAttribute('data-android', '');
    stubSheetTransitionDuration();
    try {
      const novel = localItem();
      const { deps } = collectionDependencies({ items: [novel] });
      const host = document.createElement('div');
      document.body.appendChild(host);
      const view = createLibraryView(host, deps);
      await view.show();

      const sheet = await openShelfGroupsSheet(host);
      expect(sheet.dataset.open).toBe('');
      expect(shelfGroupsEntry(host).getAttribute('aria-expanded')).toBe('true');

      // 关闭：退场窗口打开（hidden 延迟落地，data-open 已摘）。
      sheet.querySelector<HTMLElement>('.lightink-library-groups-sheet-backdrop')!.click();
      expect(sheet.dataset.open).toBeUndefined();
      expect(sheet.hidden).toBe(false);
      expect(shelfGroupsEntry(host).getAttribute('aria-expanded')).toBe('false');

      // 窗口内二次点击入口：开合口径与 aria-expanded/过渡状态机一致
      // （data-open 已摘 = 已收起），应重开而不是再一次 close。
      shelfGroupsEntry(host).click();
      expect(sheet.dataset.open).toBe('');
      expect(sheet.hidden).toBe(false);
      expect(shelfGroupsEntry(host).getAttribute('aria-expanded')).toBe('true');
      view.destroy();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('long-press rows gain .is-pressing while held and lose it on cancel (T3)', async () => {
    document.documentElement.setAttribute('data-android', '');
    const novel = localItem();
    const { deps } = collectionDependencies({ items: [novel] });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const touch = (type: string, point: { clientX: number; clientY: number } | null): Event => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      const points = point === null ? [] : [point];
      Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : points });
      Object.defineProperty(event, 'changedTouches', { value: points });
      return event;
    };

    const card = itemRow(host, novel.id);
    // 按住：反馈挂上（500ms 触发前）。
    card.dispatchEvent(touch('touchstart', { clientX: 20, clientY: 20 }));
    expect(card.classList.contains('is-pressing')).toBe(true);
    // 移动越界取消长按：反馈随 onPressCancel 摘除。
    card.dispatchEvent(touch('touchmove', { clientX: 45, clientY: 20 }));
    expect(card.classList.contains('is-pressing')).toBe(false);
    // 再次按住后提前抬手：普通点按路径同样收尾反馈。
    card.dispatchEvent(touch('touchstart', { clientX: 20, clientY: 20 }));
    expect(card.classList.contains('is-pressing')).toBe(true);
    card.dispatchEvent(touch('touchend', null));
    expect(card.classList.contains('is-pressing')).toBe(false);
    view.destroy();
  });
});

describe('LibraryView home visual system (R2)', () => {
  function ruleBodies(css: string, selector: RegExp): string[] {
    const matcher = new RegExp(
      `${selector.source}\\s*\\{([^}]*)\\}`,
      selector.flags.includes('g') ? selector.flags : `${selector.flags}g`,
    );
    const bodies: string[] = [];
    for (const match of css.matchAll(matcher)) {
      bodies.push(match[1] ?? '');
    }
    return bodies;
  }

  function relativeLuminance(hex: string): number {
    const channels = [1, 3, 5].map(
      (offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255,
    );
    const [r, g, b] = channels.map((channel) =>
      channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
    ) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function contrastRatio(foreground: string, background: string): number {
    const [high, low] = [relativeLuminance(foreground), relativeLuminance(background)].sort(
      (left, right) => right - left,
    ) as [number, number];
    return (high + 0.05) / (low + 0.05);
  }

  function homeCss(): string {
    return readFileSync(resolve(process.cwd(), 'src/library/library.css'), 'utf-8');
  }

  it('keeps ink, muted copy, and accent text readable in both theme families', () => {
    expect(LIBRARY_THEMES.map((theme) => theme.id)).toEqual([
      'gallery',
      'paper',
      'moss',
      'walnut',
      'ink',
    ]);
    expect(LIBRARY_THEMES.filter((theme) => theme.colorScheme === 'light').map((t) => t.id)).toEqual(
      ['gallery', 'paper', 'moss'],
    );
    expect(LIBRARY_THEMES.filter((theme) => theme.colorScheme === 'dark').map((t) => t.id)).toEqual([
      'walnut',
      'ink',
    ]);

    for (const theme of LIBRARY_THEMES) {
      // 正文与标题：AAA 正文对比度。
      expect(contrastRatio(theme.ink, theme.page), `${theme.id} ink/page`).toBeGreaterThanOrEqual(7);
      expect(
        contrastRatio(theme.ink, theme.elevated),
        `${theme.id} ink/elevated`,
      ).toBeGreaterThanOrEqual(7);
      // 次要文案（模块旁注、进度、作者）：至少 AA 小字号。
      expect(
        contrastRatio(theme.muted, theme.page),
        `${theme.id} muted/page`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(theme.muted, theme.elevated),
        `${theme.id} muted/elevated`,
      ).toBeGreaterThanOrEqual(4.5);
      // accentInk 是「可读的文字色」，也用作 hero 徽标的底色（其上放 page 色文字）。
      expect(
        contrastRatio(theme.accentInk, theme.page),
        `${theme.id} accentInk/page`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(theme.accentInk, theme.elevated),
        `${theme.id} accentInk/elevated`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(theme.accentInk, theme.accentSoft),
        `${theme.id} accentInk/accentSoft`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(theme.page, theme.accentInk),
        `${theme.id} page/accentInk`,
      ).toBeGreaterThanOrEqual(4.5);
      // 亮色 accent 只做填充/描边：非文字对比度至少 3:1。
      expect(
        contrastRatio(theme.accent, theme.page),
        `${theme.id} accent/page`,
      ).toBeGreaterThanOrEqual(3);
    }
  });

  it('keeps shelf tokens out of inline style so a custom sheet can override them', () => {
    const root = document.createElement('div');
    root.className = 'lightink-library';
    document.body.appendChild(root);
    applyLibraryTheme(root, 'gallery');
    expect(root.dataset.libraryTheme).toBe('gallery');
    expect(root.style.getPropertyValue('--lightink-bg')).toBe('');
    expect(root.style.getPropertyValue('--lightink-accent-ink')).toBe('');

    const custom = document.createElement('style');
    custom.id = 'lightink-custom-theme';
    custom.textContent = '.lightink-library { --lightink-bg: #123456; }';
    document.head.appendChild(custom);
    const painted = getComputedStyle(root).getPropertyValue('--lightink-bg').trim().toLowerCase();
    if (painted !== '') expect(painted).toBe('#123456');

    const overlay = document.createElement('div');
    adoptLibraryOverlayTheme(overlay, root);
    expect(overlay.dataset.libraryTheme).toBe('gallery');
    expect(overlay.style.getPropertyValue('--lightink-accent-ink').toLowerCase()).toBe('#17574c');
    expect(overlay.style.getPropertyValue('--lightink-border-strong').toLowerCase()).toBe('#bfcac3');
    expect(overlay.style.getPropertyValue('--lightink-shadow-strong')).toContain('rgba(17, 39, 31');
    custom.remove();
    root.remove();
  });

  it('fixes the continue-meter typo, removes ungated header !important and stiff jacket outline box', () => {
    const css = homeCss();
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
    // 拼写缺陷已修复，桌面继续阅读主卡的进度条完整撑满文字列。
    expect(stripped).not.toMatch(/\.lightink-library-meter(?![\w-])/);
    expect(stripped).toMatch(
      /html:not\(\[data-android\]\):not\(\[data-touch-primary\]\)\s+\.lightink-library\[data-library-nav='shelf'\]\s+\.lightink-library-continue\s+\.lightink-library-continue-meter\s*\{[^}]*width:\s*100%/,
    );
    // 封面纸光层不再带僵硬内缩双细线框。
    const glaze = ruleBodies(stripped, /\.lightink-library-cover-glaze(?![\w-])/);
    expect(glaze.length).toBeGreaterThan(0);
    for (const block of glaze) {
      expect(block).not.toMatch(/outline-offset:\s*-11px/);
      expect(block).not.toMatch(/outline:\s*1px solid/);
    }
    // 顶栏导入/AI 按钮不再使用无桌面门控的 display: inline-flex !important。
    expect(stripped).not.toMatch(
      /\.lightink-library-header-import,\s*\.lightink-library-header-assistant\s*\{[^}]*display:\s*inline-flex\s*!important/,
    );
  });

  it('prevents earlier !important rules from overriding narrow desktop header padding, wide desktop font-size, primary buttons, detail close radius, and sidebar hover', () => {
    const stripped = homeCss().replace(/\/\*[\s\S]*?\*\//g, '');

    // 1) 窄桌面（<=760px / 640px）顶栏导入与 AI 图标钮不得被前文 padding !important 裁切。
    const desktopHeaderActionBlocks = ruleBodies(
      stripped,
      /\.lightink-library-header-actions > button:not\(\[hidden\]\)/,
    );
    expect(desktopHeaderActionBlocks.length).toBeGreaterThan(0);
    for (const block of desktopHeaderActionBlocks) {
      expect(block).not.toMatch(/padding\s*:[^;]*!important/);
    }
    expect(stripped).toMatch(
      /@media \(max-width:\s*860px\)[\s\S]*?\.lightink-library-header-actions > button\[class\]:not\(\[hidden\]\)\s*\{[^}]*width:\s*36px[^}]*padding:\s*0/,
    );

    // 2) .lightink-library-icon-button 不再用 !important 锁死宽桌面 12.5px 字号或详情关闭钮圆角。
    const iconButtonBlocks = ruleBodies(stripped, /^\.lightink-library-icon-button(?![\w-])/m);
    expect(iconButtonBlocks.length).toBeGreaterThan(0);
    for (const block of iconButtonBlocks) {
      expect(block).not.toMatch(/padding\s*:[^;]*!important/);
      expect(block).not.toMatch(/border-radius\s*:[^;]*!important/);
      expect(block).not.toMatch(/font-size\s*:[^;]*!important/);
    }
    expect(stripped).toMatch(
      /\.lightink-library-header-actions > button:not\(\[hidden\]\)\s*\{[^}]*font-size:\s*13px/,
    );
    expect(stripped).toMatch(
      /html:not\(\[data-android\]\):not\(\[data-touch-primary\]\)\s+\.lightink-library-detail-close\s*\{[^}]*border-radius:\s*var\(--lightink-radius-pill\)/,
    );

    // 3) .lightink-library-primary 不得被前文黑白块 !important 覆盖，统一走主题强调色且悬停生效。
    expect(stripped).not.toMatch(
      /\.lightink-library-primary(?::hover)?[^{]*\{[^}]*background:\s*var\(--lightink-fg\)\s*!important/,
    );
    expect(stripped).not.toMatch(
      /\.lightink-library-primary(?::hover)?[^{]*\{[^}]*color:\s*var\(--lightink-bg\)\s*!important/,
    );
    expect(stripped).not.toMatch(
      /\.lightink-library-group-form-actions button[^{]*\{[^}]*background:\s*var\(--lightink-bg\)\s*!important/,
    );
    expect(stripped).toMatch(
      /\.lightink-library-primary,\s*\.lightink-library button\.lightink-library-primary\s*\{[^}]*background:\s*var\(--lightink-accent\)[^}]*color:\s*var\(--lightink-accent-contrast\)/,
    );
    expect(stripped).toMatch(
      /\.lightink-library-primary:hover:not\(:disabled\),\s*\.lightink-library button\.lightink-library-primary:hover:not\(:disabled\)/,
    );

    // 4) 桌面侧栏导航 hover 不再被前文 !important 压制，同时保留触屏中和规则。
    expect(stripped).not.toMatch(
      /\.lightink-library-nav-item:hover,\s*\.lightink-library-source:hover,\s*\.lightink-library-group:hover,\s*\.lightink-library-smart-group:hover\s*\{[^}]*!important/,
    );
    expect(stripped).toMatch(
      /html:not\(\[data-android\]\):not\(\[data-touch-primary\]\)\s+\.lightink-library-nav-item:not\(\.is-active\):hover,[\s\S]*?\{[^}]*background:\s*color-mix\(in srgb, var\(--lightink-bg-elevated\) 72%, transparent\)/,
    );
  });

  it('uses the same title-keyed jacket placeholder on the continue strip and the wall', async () => {
    const reading = localItem({
      id: 'local:/books/hero.epub',
      title: '无封面在读',
      localPath: '/books/hero.epub',
      authors: ['占位作者'],
    });
    const plain = localItem({
      id: 'local:/books/plain.epub',
      title: '无封面未读',
      localPath: '/books/plain.epub',
    });
    const getProgress = vi.fn((item: LibraryProgressQuery) =>
      item.id === reading.id
        ? {
            status: 'in-progress' as const,
            unit: 'chapter' as const,
            index: 1,
            ratio: 0.1,
            percent: 10,
            updatedAt: 100,
          }
        : { status: 'not-started' as const },
    );
    const base = dependencies();
    const deps = dependencies({
      getProgress,
      library: { ...base.library, listItems: vi.fn(async () => [reading, plain]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const heroCover = host.querySelector<HTMLElement>(
      '.lightink-library-continue .lightink-library-cover',
    )!;
    const wallCover = itemRow(host, plain.id).querySelector<HTMLElement>('.lightink-library-cover')!;
    for (const cover of [heroCover, wallCover]) {
      expect(cover).not.toBeNull();
      expect(cover.querySelector('img')).toBeNull();
      expect(cover.classList.contains('lightink-library-cover--jacket')).toBe(true);
    }
    expect(heroCover.style.getPropertyValue('--lightink-library-jacket-hue')).toBe(
      String(jacketHue('无封面在读')),
    );
    expect(wallCover.style.getPropertyValue('--lightink-library-jacket-hue')).toBe(
      String(jacketHue('无封面未读')),
    );
    expect(heroCover.querySelector('.lightink-library-cover-jacket-title')).toBeNull();
    expect(wallCover.querySelector('.lightink-library-cover-jacket-title')?.textContent).toBe('无封面未读');
    expect(host.querySelector('.lightink-library-continue')?.textContent).toContain('无封面在读');
    expect(itemRow(host, plain.id).textContent).toContain('无封面未读');
    expect(itemRow(host, plain.id).textContent?.match(/无封面未读/g)).toHaveLength(2);
    view.destroy();
  });

  it('reserves the cover ratio before artwork loads so images cannot shift the home layout', () => {
    const css = homeCss();
    const cover = ruleBodies(css, /^\.lightink-library-cover(?![\w-])/m)[0] ?? '';
    expect(cover).toMatch(/aspect-ratio:\s*2\s*\/\s*3/);
    expect(cover).toMatch(/overflow:\s*hidden/);
    const image = ruleBodies(css, /\.lightink-library-cover img/)[0] ?? '';
    expect(image).toMatch(/display:\s*block/);
    expect(image).toMatch(/width:\s*100%/);
    expect(image).toMatch(/height:\s*100%/);
    expect(image).toMatch(/object-fit:\s*cover/);
    const wall = ruleBodies(css, /^\.lightink-library-cover-wall(?![\w-])/m)[0] ?? '';
    expect(wall).toMatch(/repeat\(\s*auto-fill,\s*minmax\(180px,\s*1fr\)\)/);
    const shelfCard =
      ruleBodies(
        css,
        /\.lightink-library\[data-library-nav='shelf'\] \.lightink-library-cover-wall > \.lightink-library-item--import/,
      )[0] ?? '';
    expect(shelfCard).toMatch(/width:\s*100%/);
    expect(shelfCard).toMatch(/max-width:\s*180px/);
    expect(css).not.toMatch(/\.lightink-library-recent-list/);
  });

  it('lays out desktop continue reading as a subordinate strip beside the cover wall', () => {
    const css = homeCss();
    expect(css).not.toMatch(
      /html:not\(\[data-android\]\):not\(\[data-touch-primary\]\) \.lightink-library-continue(?![\w-])\s*\{[^}]*linear-gradient\(/,
    );
    expect(css).not.toMatch(
      /html:not\(\[data-android\]\):not\(\[data-touch-primary\]\) \.lightink-library-continue(?![\w-])\s*\{[^}]*max-width:\s*none/,
    );
    expect(css).not.toMatch(/width:\s*64px/);
    expect(css).not.toMatch(/height:\s*96px/);
    expect(css).not.toMatch(/\.lightink-library-home-module-title/);
    expect(css).not.toMatch(/@keyframes\s+lightink-library-home-enter/);

    const strip = ruleBodies(css, /\.lightink-library-continue(?![\w-\[])/)[0] ?? '';
    expect(strip).toMatch(/max-width:\s*560px/);
    expect(strip).toMatch(/color:\s*var\(--lightink-fg\)/);
    const desktopStrip =
      ruleBodies(
        css,
        /html:not\(\[data-android\]\):not\(\[data-touch-primary\]\) \.lightink-library-continue(?![\w-])/,
      )[0] ?? '';
    expect(desktopStrip).toMatch(/background:\s*var\(--lightink-bg-elevated\)/);
    expect(desktopStrip).not.toMatch(/max-width|padding|transform|box-shadow/);
    const desktopCue =
      ruleBodies(
        css,
        /html:not\(\[data-android\]\):not\(\[data-touch-primary\]\) \.lightink-library-continue-cue:hover:not\(:disabled\)/,
      )[0] ?? '';
    // 纸墨改版（§3.2）：「继续」主按钮 accent 实底 + accent-contrast 文字，
    // 悬停加深仍保持实底（base 规则不再是 accent-ink 反相）。
    const baseCue = ruleBodies(css, /\.lightink-library-continue-cue(?![\w-])/)[0] ?? '';
    expect(baseCue).toMatch(/background:\s*var\(--lightink-accent\)/);
    expect(baseCue).toMatch(/color:\s*var\(--lightink-accent-contrast/);
    expect(baseCue).toMatch(/min-height:\s*var\(--lightink-control-h/);
    expect(desktopCue).toMatch(/background:\s*color-mix/);
    expect(desktopCue).toMatch(/color:\s*var\(--lightink-accent-contrast/);
    const continueCover =
      ruleBodies(css, /\.lightink-library-continue \.lightink-library-cover(?![\w-])/)[0] ?? '';
    expect(continueCover).toMatch(/width:\s*36px/);
    expect(continueCover).toMatch(/height:\s*52px/);
    const title = ruleBodies(css, /\.lightink-library-continue-text strong/)[0] ?? '';
    expect(title).toMatch(/font-size:\s*14px/);
    expect(title).not.toMatch(/font-family:\s*var\(--lightink-font-serif/);
    const progress = ruleBodies(css, /\.lightink-library-continue-text span/)[0] ?? '';
    expect(progress).toMatch(/color:\s*var\(--lightink-muted\)/);
    const hover =
      ruleBodies(
        css,
        /html:not\(\[data-android\]\):not\(\[data-touch-primary\]\) \.lightink-library-continue-open:hover/,
      )[0] ?? '';
    expect(hover).toMatch(/transform:\s*translateY\(-1px\)/);
    expect(hover).toMatch(/box-shadow:/);
    expect(hover).not.toMatch(/(?:^|[;\s])(?:min-)?height\s*:/);
    expect(hover).not.toMatch(/padding\s*:/);
    expect(hover).not.toMatch(/margin\s*:/);

    const emptyHint = ruleBodies(css, /\.lightink-library-home-empty p/)[0] ?? '';
    expect(emptyHint).toMatch(/color:\s*var\(--lightink-muted\)/);
    const emptyTitle = ruleBodies(css, /\.lightink-library-home-empty h2/)[0] ?? '';
    expect(emptyTitle).toMatch(/color:\s*var\(--lightink-fg\)/);
  });

  it('keeps cover and continue hover to transform or shadow and drops motion on request', () => {
    const css = homeCss();
    expect(css).not.toMatch(/@keyframes\s+lightink-library-home-enter\s*\{/);
    expect(css).not.toMatch(/\.lightink-library-home-module/);
    const coverHover =
      css.match(
        /\.lightink-library-item:hover \.lightink-library-cover,[\s\S]{0,220}?\{([^}]*)\}/,
      )?.[1] ?? '';
    // 纸墨改版（§3.2）：hover 浮起收敛为 translateY(-2px) + shadow-pop。
    expect(coverHover).toMatch(/transform:\s*translateY\(-2px\)/);
    expect(coverHover).toMatch(/box-shadow:/);
    expect(coverHover).not.toMatch(/(?:^|[;\s])(?:min-)?height\s*:/);
    expect(coverHover).not.toMatch(/(?:^|[;\s])width\s*:/);
    expect(coverHover).not.toMatch(/margin\s*:/);
    expect(coverHover).not.toMatch(/padding\s*:/);

    const reduceStart = css.indexOf('@media (prefers-reduced-motion: reduce)');
    expect(reduceStart).toBeGreaterThanOrEqual(0);
    const reduceEnd = css.indexOf('/* ===== 360dp', reduceStart);
    const reduce = css.slice(reduceStart, reduceEnd === -1 ? undefined : reduceEnd);
    expect(reduce).not.toMatch(/\.lightink-library-home-module/);
    expect(reduce).not.toMatch(/\.lightink-library-recent-item/);
    expect(reduce).toMatch(
      /\.lightink-library-continue-open[\s\S]*?transition:\s*none\s*!important/,
    );
    expect(reduce).toMatch(
      /\.lightink-library-cover-wall \.lightink-library-cover[\s\S]*?transition:\s*none\s*!important/,
    );
    expect(reduce).toMatch(
      /\.lightink-library-cover-wall \.lightink-library-cover[\s\S]*?transform:\s*none\s*!important/,
    );
    expect(reduce).toMatch(/scroll-behavior:\s*auto\s*!important/);
  });

  it('keeps the whole home reachable by keyboard and returns home after opening a book', async () => {
    const reading = localItem({
      id: 'local:/books/kb-read.epub',
      title: '键盘续读',
      localPath: '/books/kb-read.epub',
    });
    const unread = localItem({
      id: 'local:/books/kb-new.epub',
      title: '键盘选书',
      localPath: '/books/kb-new.epub',
    });
    const getProgress = vi.fn((item: LibraryProgressQuery) =>
      item.id === reading.id
        ? {
            status: 'in-progress' as const,
            unit: 'chapter' as const,
            index: 1,
            ratio: 0.1,
            percent: 10,
            updatedAt: 300,
          }
        : { status: 'not-started' as const },
    );
    const base = dependencies();
    const deps = dependencies({
      getProgress,
      library: { ...base.library, listItems: vi.fn(async () => [reading, unread]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    // 进入首页：展示后焦点落在书架搜索框，键盘可直接开始操作。
    expect(document.activeElement).toBe(host.querySelector('.lightink-library-search input'));

    // 首页全部交互控件都是可聚焦按钮，且带可见焦点态。
    const focusables: HTMLElement[] = [
      host.querySelector('.lightink-library-continue-open')!,
      host.querySelector('.lightink-library-continue-dismiss')!,
      ...Array.from(
        host.querySelectorAll<HTMLElement>('.lightink-library-cover-wall .lightink-library-item--cover'),
      ),
    ];
    expect(host.querySelector(`.lightink-library-item[data-item-id="${reading.id}"]`)).toBeNull();
    expect(focusables.length).toBeGreaterThanOrEqual(3);
    for (const control of focusables) {
      expect(control).toBeInstanceOf(HTMLButtonElement);
      expect((control as HTMLButtonElement).tabIndex).toBe(0);
    }
    const css = homeCss();
    expect(css).toMatch(
      /\.lightink-library button:focus-visible,[\s\S]{0,400}?outline:\s*2px solid var\(--lightink-accent\)/,
    );
    expect(css).not.toMatch(/\.lightink-library-recent-item:focus-visible/);
    expect(css).not.toMatch(/\.lightink-library-home-group:focus-visible/);

    // 续读：hero 通过焦点 + 激活完成。
    const hero = host.querySelector<HTMLButtonElement>('.lightink-library-continue-open')!;
    hero.focus();
    expect(document.activeElement).toBe(hero);
    hero.click();
    await settle();
    expect(deps.onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ item: expect.objectContaining({ id: reading.id }) }),
      expect.anything(),
    );
    expect(view.visible).toBe(false);

    // 返回首页。
    await view.show();
    expect(view.visible).toBe(true);
    expect(host.querySelector('.lightink-library-home-modules')).toBeNull();
    expect(isShown(host.querySelector('.lightink-library-cover-wall'))).toBe(true);

    // 选择书籍：焦点在封面卡片上，Enter 打开。
    const card = itemRow(host, unread.id);
    card.focus();
    expect(document.activeElement).toBe(card);
    host.querySelector<HTMLElement>('.lightink-library-items')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    await settle();
    expect(deps.onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ item: expect.objectContaining({ id: unread.id }) }),
      expect.anything(),
    );
    expect(view.visible).toBe(false);
    view.destroy();
  });
});

describe('LibraryView 首次运行引导（R1）', () => {
  it('书架首渲且标记缺失时打开引导对话框；跳过后写标记', async () => {
    window.localStorage.removeItem(ONBOARDING_DONE_KEY);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies());
    await view.show();
    const overlay = document.querySelector<HTMLElement>('.lightink-onboarding-overlay');
    expect(overlay).not.toBeNull();
    expect(overlay?.querySelector('.lightink-onboarding')?.getAttribute('role')).toBe('dialog');
    expect(overlay?.textContent).toContain('欢迎使用轻墨');
    // 弹出引导不影响背景书架渲染。
    expect(isShown(host.querySelector('.lightink-library-cover-wall'))).toBe(true);
    expect(window.localStorage.getItem(ONBOARDING_DONE_KEY)).toBeNull();

    document.querySelector<HTMLButtonElement>('[data-onboarding-action="skip"]')?.click();
    expect(window.localStorage.getItem(ONBOARDING_DONE_KEY)).not.toBeNull();
    expect(document.querySelector('.lightink-onboarding-overlay')).toBeNull();
    view.destroy();
  });

  it('标记已存在时书架首渲不再弹出', async () => {
    // beforeEach 已写入 done 标记。
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies());
    await view.show();
    expect(document.querySelector('.lightink-onboarding-overlay')).toBeNull();
    view.destroy();
  });

  it('引导期间背景 inert，关闭后恢复且空书架引导卡不受影响', async () => {
    window.localStorage.removeItem(ONBOARDING_DONE_KEY);
    const base = dependencies();
    const onEnterEditor = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, {
      ...base,
      onEnterEditor,
      library: { ...base.library, listItems: vi.fn(async () => []) },
    });
    await view.show();
    expect(document.querySelector('.lightink-onboarding-overlay')).not.toBeNull();
    expect(isShown(host.querySelector('.lightink-library-home-empty'))).toBe(true);
    expect(host.inert).toBe(true);

    document.querySelector<HTMLButtonElement>('[data-onboarding-action="start"]')!.click();
    expect(onEnterEditor).toHaveBeenCalledOnce();
    expect(document.querySelector('.lightink-onboarding-overlay')).toBeNull();
    expect(host.inert).toBeFalsy();
    // 空书架引导卡（含导入磁贴语义）原样保留。
    const empty = host.querySelector('.lightink-library-home-empty');
    expect(isShown(empty)).toBe(true);
    expect(empty?.textContent).toContain('导入本地书籍');
    view.destroy();
  });

  it('「导入本地书籍」动作接线 onImportLocal 并写标记', async () => {
    window.localStorage.removeItem(ONBOARDING_DONE_KEY);
    const onImportLocal = vi.fn(async () => null);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies({ onImportLocal }));
    await view.show();
    document.querySelector<HTMLButtonElement>('[data-onboarding-action="import"]')?.click();
    expect(onImportLocal).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(ONBOARDING_DONE_KEY)).not.toBeNull();
    expect(document.querySelector('.lightink-onboarding-overlay')).toBeNull();
    view.destroy();
  });

  it('「添加书源」动作接线既有书源表单并写标记', async () => {
    window.localStorage.removeItem(ONBOARDING_DONE_KEY);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies());
    await view.show();
    document.querySelector<HTMLButtonElement>('[data-onboarding-action="add-source"]')?.click();
    await waitForShown(
      () => {
        const sourceModal = document.querySelector<HTMLElement>('.lightink-library-source-modal');
        return sourceModal !== null && !sourceModal.hidden;
      },
      'source form not opened from onboarding',
    );
    expect(window.localStorage.getItem(ONBOARDING_DONE_KEY)).not.toBeNull();
    view.destroy();
  });

  it('存储写入失败时按未引导处理，但会话内最多自动弹一次', async () => {
    window.localStorage.removeItem(ONBOARDING_DONE_KEY);
    const originalSetItem = Storage.prototype.setItem;
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(
      function setItem(this: Storage, key: string, value: string): void {
        if (key === ONBOARDING_DONE_KEY) throw new Error('quota exceeded');
        originalSetItem.call(this, key, value);
      },
    );
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies());
    try {
      await view.show();
      expect(document.querySelector('.lightink-onboarding-overlay')).not.toBeNull();
      document.querySelector<HTMLButtonElement>('[data-onboarding-action="skip"]')?.click();
      expect(document.querySelector('.lightink-onboarding-overlay')).toBeNull();

      await view.show();
      // 会话内兜底：标记写不进去也不重复弹出。
      expect(document.querySelector('.lightink-onboarding-overlay')).toBeNull();
    } finally {
      setItemSpy.mockRestore();
      view.destroy();
    }
  });

  it('openOnboarding() 从帮助菜单事件路径重开（标记存在也打开）', () => {
    // beforeEach 已写入 done 标记。
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies());
    view.openOnboarding();
    const overlay = document.querySelector<HTMLElement>('.lightink-onboarding-overlay');
    expect(overlay).not.toBeNull();
    expect(overlay?.textContent).toContain('欢迎使用轻墨');
    view.destroy();
  });

  it('语言切换时打开中的引导按 LABELS 重渲染（retranslate 覆盖）', () => {
    let locale: 'en' | 'zh-CN' = 'zh-CN';
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, dependencies({ getLocale: () => locale }));
    view.openOnboarding();
    const overlay = document.querySelector<HTMLElement>('.lightink-onboarding-overlay');
    expect(overlay?.textContent).toContain('欢迎使用轻墨');

    locale = 'en';
    view.retranslate();
    expect(overlay?.textContent).toContain('Welcome to LightInk');
    expect(overlay?.textContent).not.toContain('欢迎使用轻墨');
    view.destroy();
  });
});

describe('LibraryView R1: sorting, compact list view, search shortcut, and active filter chips', () => {
  it('sorts across 5 keys, toggles asc/desc, switches grid/list view, and persists preferences', async () => {
    const storageData = new Map<string, string>();
    const themeStorage = {
      getItem: (key: string) => storageData.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storageData.set(key, value);
      },
    };
    const bookA = localItem({
      id: 'local:/books/a.epub',
      title: 'Zeta Book',
      authors: ['Alice'],
      series: 'Star Saga',
      updatedAt: 100,
    });
    const bookB = localItem({
      id: 'local:/books/b.epub',
      title: 'Alpha Book',
      authors: ['Zoe'],
      updatedAt: 300,
    });
    const bookC = localItem({
      id: 'local:/books/c.epub',
      title: 'Middle Book',
      authors: [],
      updatedAt: 200,
    });
    const getProgress = vi.fn((item: LibraryProgressQuery) => {
      if (item.id === bookA.id) {
        return {
          status: 'in-progress' as const,
          unit: 'chapter' as const,
          index: 4,
          ratio: 0.5,
          percent: 55,
          updatedAt: 50,
        };
      }
      if (item.id === bookB.id) {
        return {
          status: 'finished' as const,
          unit: 'chapter' as const,
          index: 10,
          ratio: 1,
          percent: 100,
          updatedAt: 400,
        };
      }
      return { status: 'not-started' as const };
    });
    const deps = dependencies({
      library: { ...dependencies().library, listItems: vi.fn(async () => [bookA, bookB, bookC]) },
      getProgress,
      themeStorage,
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const orderedIds = (): string[] =>
      Array.from(host.querySelectorAll<HTMLElement>('.lightink-library-item')).map(
        (row) => row.dataset.itemId ?? '',
      );

    // Sort by title ascending (natural default for title)
    const sortSelect = host.querySelector<HTMLSelectElement>('[data-library-sort]')!;
    sortSelect.value = 'title';
    sortSelect.dispatchEvent(new Event('change', { bubbles: true }));
    expect(orderedIds()).toEqual([bookB.id, bookC.id]); // bookA is in continue hero

    // Flip to descending
    const sortDir = host.querySelector<HTMLButtonElement>('[data-library-sort-dir]')!;
    sortDir.click();
    expect(sortDir.dataset.librarySortDir).toBe('desc');
    expect(orderedIds()).toEqual([bookC.id, bookB.id]);

    // Sort by author ascending -> missing author (bookC) sinks to bottom
    sortSelect.value = 'author';
    sortSelect.dispatchEvent(new Event('change', { bubbles: true }));
    expect(orderedIds()).toEqual([bookB.id, bookC.id]);

    // Switch to compact list view
    const listBtn = host.querySelector<HTMLButtonElement>('[data-view-mode="list"]')!;
    listBtn.click();
    const itemList = host.querySelector<HTMLElement>('.lightink-library-items')!;
    expect(itemList.dataset.viewMode).toBe('list');
    expect(host.querySelectorAll('.lightink-library-item--list').length).toBeGreaterThan(0);
    view.destroy();

    // Reloading with same storage restores sort key, direction, and list view
    const host2 = document.createElement('div');
    document.body.appendChild(host2);
    const view2 = createLibraryView(host2, deps);
    await view2.show();
    expect(host2.querySelector<HTMLSelectElement>('[data-library-sort]')!.value).toBe('author');
    expect(host2.querySelector<HTMLElement>('.lightink-library-items')!.dataset.viewMode).toBe(
      'list',
    );
    view2.destroy();
  });

  it('persists combinations, re-evaluates membership and refuses to broaden missing references', async () => {
    const items = [localItem({ id: 'one', title: 'Dune' }), localItem({ id: 'two', title: 'Dune II' })];
    const { deps, tagStore } = tagDependencies({ items });
    const groups = createGroupStore();
    const group = await groups.createGroup('收藏');
    const tag = await tagStore.createTag('科幻');
    await tagStore.setItemTags('one', [tag.id]);
    await tagStore.setItemTags('two', [tag.id]);
    await groups.setGroupMember(group.id, 'one', true);
    const saved = new Map<string, string>();
    const themeStorage = {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => { saved.set(key, value); },
    };
    const config = { ...deps, themeStorage, library: { ...deps.library, ...groups } };
    const host = document.createElement('div');
    document.body.append(host);
    let view = createLibraryView(host, config);
    const click = (selector: string) => host.querySelector<HTMLButtonElement>(selector)!.click();
    const submit = (name: string) => {
      const form = document.querySelector<HTMLFormElement>('.lightink-library-filter-editor form')!;
      form.querySelector<HTMLInputElement>('[name=filterName]')!.value = name;
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    };
    try {
      await view.show();
      collectionButton(host, '收藏').click();
      tagNavButton(host, '科幻').click();
      const search = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
      search.value = 'Dune';
      search.dispatchEvent(new Event('input'));
      await settle();
      click('.lightink-library-save-filter');
      expect(document.querySelector('.lightink-library-filter-editor p')?.textContent).toBe('收藏 · 科幻 · Dune');
      submit('   ');
      expect(document.querySelector('.lightink-library-filter-editor [role=alert]')?.textContent).toContain('名称');
      submit('Dune');
      click('.lightink-library-save-filter');
      submit('dune');
      expect(document.querySelector('.lightink-library-filter-editor [role=alert]')?.textContent).toContain('已使用');
      submit('Home');
      click('.lightink-library-active-filters-clear');
      await settle();
      view.destroy();
      view = createLibraryView(host, config);
      await view.show();
      click('.lightink-library-saved-open');
      await settle();
      expect(host.querySelectorAll('.lightink-library-item')).toHaveLength(1);
      await groups.setGroupMember(group.id, 'two', true);
      await view.refresh();
      expect(host.querySelectorAll('.lightink-library-item')).toHaveLength(2);
      await groups.deleteGroup(group.id);
      await view.refresh();
      expect(host.querySelectorAll('.lightink-library-item')).toHaveLength(0);
      expect(host.querySelector<HTMLButtonElement>('[data-library-select-toggle]')!.disabled).toBe(true);
      expect(host.querySelector('.lightink-library-active-filters')?.textContent).toContain('已失效');
      click('.lightink-library-active-filters-clear');
      await settle();
      tagNavButton(host, '科幻').click();
      click('.lightink-library-saved-edit');
      document.querySelector<HTMLInputElement>('.lightink-library-filter-editor [type=checkbox]')!.click();
      submit('新条件');
      click('.lightink-library-saved-open');
      await settle();
      expect(host.querySelector('.lightink-library-saved-open')?.textContent).toBe('新条件');
      expect(host.querySelectorAll('.lightink-library-item')).toHaveLength(2);
      click('.lightink-library-saved-edit');
      shownButtonWithText(document, '删除筛选').click();
      shownButtonWithText(document, '确定删除').click();
      expect(host.querySelectorAll('.lightink-library-saved-open')).toHaveLength(1);
      expect(host.querySelectorAll('.lightink-library-item')).toHaveLength(2);
    } finally {
      view.destroy();
    }
  });

  it('preserves the active shelf query when saving fails, and restores focus after reading', async () => {
    const book = localItem({ title: 'Dune' });
    const host = document.createElement('div');
    document.body.append(host);
    const view = createLibraryView(host, dependencies({
      library: { ...dependencies().library, listItems: async () => [book] },
      themeStorage: { getItem: () => null, setItem: () => { throw new Error('quota'); } },
    }));
    try {
      await view.show();
      const search = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
      search.value = 'Dune';
      search.dispatchEvent(new Event('input'));
      await settle();
      host.querySelector<HTMLButtonElement>('.lightink-library-save-filter')!.click();
      const form = document.querySelector<HTMLFormElement>('.lightink-library-filter-editor form')!;
      form.querySelector<HTMLInputElement>('[name=filterName]')!.value = 'book';
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      expect(form.querySelector('[role=alert]')?.textContent).toContain('失败');
      shownButtonWithText(form, '取消').click();
      itemRow(host, book.id).click();
      await settle();
      await view.show();
      expect(search.value).toBe('Dune');
      expect(document.activeElement).toBe(itemRow(host, book.id));
    } finally {
      view.destroy();
    }
  });

  it('focuses search on / and Ctrl+F, searches series, and manages active filter chips individually and in one click', async () => {
    const book1 = localItem({
      id: 'local:/books/dune1.epub',
      title: 'Dune',
      authors: ['Frank Herbert'],
      series: 'Arrakis Chronicles',
      updatedAt: 200,
    });
    const book2 = localItem({
      id: 'local:/books/other.epub',
      title: 'Other Story',
      authors: ['Someone'],
      updatedAt: 100,
    });
    const { deps, tagStore } = tagDependencies({ items: [book1, book2] });
    const scifi = await tagStore.createTag('科幻');
    await tagStore.setItemTags(book1.id, [scifi.id]);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const searchInput = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    searchInput.blur();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(searchInput);

    searchInput.blur();
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }),
    );
    expect(document.activeElement).toBe(searchInput);

    // Combine tag filter + series search query
    tagNavButton(host, '科幻').click();
    await settle();
    searchInput.value = 'Arrakis';
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();

    expect(itemRow(host, book1.id)).toBeTruthy();
    expect(host.querySelector(`[data-item-id="${book2.id}"]`)).toBeNull();

    const activeBar = host.querySelector<HTMLElement>('.lightink-library-active-filters')!;
    expect(activeBar.hidden).toBe(false);
    expect(activeBar.querySelector('[data-filter-chip="tag"]')?.textContent).toContain('科幻');
    expect(activeBar.querySelector('[data-filter-chip="search"]')?.textContent).toContain('Arrakis');
    expect(activeBar.querySelector('.lightink-library-active-filters-count')?.textContent).toContain(
      '1',
    );

    // Removing only search chip keeps tag filter active
    activeBar
      .querySelector<HTMLButtonElement>('[data-filter-chip="search"] .lightink-library-active-filter-remove')!
      .click();
    await settle();
    expect(searchInput.value).toBe('');
    expect(activeBar.querySelector('[data-filter-chip="tag"]')).not.toBeNull();
    expect(activeBar.querySelector('[data-filter-chip="search"]')).toBeNull();

    // Clear all restores full shelf
    activeBar.querySelector<HTMLButtonElement>('.lightink-library-active-filters-clear')!.click();
    await settle();
    expect(activeBar.hidden).toBe(true);
    expect(itemRow(host, book2.id)).toBeTruthy();
    view.destroy();
  });
});

describe('LibraryView R2: multi-select, fault-tolerant batch operations, and remove sync', () => {
  it('supports toggle/Shift range selection, Esc priority exit, and resets multi-select on filter switch', async () => {
    const b1 = localItem({ id: 'local:/books/1.epub', title: 'Book 1', updatedAt: 300 });
    const b2 = localItem({ id: 'local:/books/2.epub', title: 'Book 2', updatedAt: 200 });
    const b3 = localItem({ id: 'local:/books/3.epub', title: 'Book 3', updatedAt: 100 });
    const deps = dependencies({
      library: { ...dependencies().library, listItems: vi.fn(async () => [b1, b2, b3]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    // Enter multi-select via Ctrl+Click on b1, then Shift+Click on b3 -> selects all 3
    itemRow(host, b1.id).dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }),
    );
    expect(deps.onOpen).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLElement>('.lightink-library-batch-bar')?.hidden).toBe(false);
    expect(host.querySelector('.lightink-library-batch-count')?.textContent).toContain('1');

    itemRow(host, b3.id).dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }),
    );
    expect(host.querySelector('.lightink-library-batch-count')?.textContent).toContain('3');

    // Escape exits multi-select cleanly
    host
      .querySelector('.lightink-library')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(host.querySelector<HTMLElement>('.lightink-library-batch-bar')?.hidden).toBe(true);

    // Enter multi-select via button and switch preset filter -> multi-select resets
    host.querySelector<HTMLButtonElement>('[data-library-select-toggle]')!.click();
    itemRow(host, b1.id).click();
    expect(host.querySelector('.lightink-library-batch-count')?.textContent).toContain('1');
    groupButton(host, '未读').click();
    await settle();
    expect(host.querySelector<HTMLElement>('.lightink-library-batch-bar')?.hidden).toBe(true);
    view.destroy();
  });

  it('keeps the focused option while selecting with Space and Enter, and restores the batch menu trigger', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const deps = dependencies();
    const view = createLibraryView(host, deps);
    await view.show();
    host.querySelector<HTMLButtonElement>('[data-library-select-toggle]')!.click();
    const row = host.querySelector<HTMLButtonElement>('.lightink-library-item[data-item-id]')!;
    const press = (key: string): void => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    };
    row.focus();
    press(' ');
    expect(document.activeElement).toBe(row);
    expect(row.getAttribute('aria-selected')).toBe('true');
    press('Enter');
    expect(row.getAttribute('aria-selected')).toBe('false');
    expect(document.activeElement).toBe(row);
    press('Enter');
    expect(deps.onOpen).not.toHaveBeenCalled();
    const more = host.querySelector<HTMLButtonElement>('.lightink-library-batch-more')!;
    more.click();
    expect(more.getAttribute('aria-expanded')).toBe('true');
    const menu = document.querySelector<HTMLElement>('.lightink-context-menu')!;
    const enabled = menu.querySelectorAll<HTMLButtonElement>('button:enabled');
    expect(document.activeElement).toBe(enabled[0]);
    press('ArrowUp');
    expect(document.activeElement).toBe(enabled[enabled.length - 1]);
    press('Home');
    expect(document.activeElement).toBe(enabled[0]);
    press('Escape');
    expect(document.activeElement).toBe(more);
    expect(menu.isConnected).toBe(false);
    expect(row.getAttribute('aria-selected')).toBe('true');
    press('Escape');
    expect(document.activeElement).toBe(host.querySelector('[data-library-select-toggle]'));
    view.destroy();
  });

  it('executes fault-tolerant batch offline/remove with partial failure summary and retains failed selection', async () => {
    const managedOk = localItem({
      id: 'managed:ok',
      sourceKind: 'managed',
      blobHash: 'hash-ok',
      availability: 'local',
      offlinePinned: false,
      title: 'Managed OK',
      updatedAt: 300,
    });
    const externalBook = localItem({
      id: 'local:/books/ext.epub',
      sourceKind: 'local',
      title: 'External Book',
      updatedAt: 200,
    });
    const managedFail = localItem({
      id: 'managed:fail',
      sourceKind: 'managed',
      blobHash: 'hash-fail',
      availability: 'local',
      offlinePinned: false,
      title: 'Managed Fail',
      updatedAt: 100,
    });
    const setOfflinePinned = vi.fn(async (id: string) => {
      if (id === managedFail.id) throw new Error('storage locked');
    });
    const removeItemMock = vi.fn(async (id: string) => {
      if (id === managedFail.id) throw new Error('db busy');
    });
    const notify = vi.fn();
    const deps = dependencies({
      library: {
        ...dependencies().library,
        listItems: vi.fn(async () => [managedOk, externalBook, managedFail]),
        setOfflinePinned,
        removeItem: removeItemMock,
      },
      notify,
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    // Enter multi-select and select all 3
    host.querySelector<HTMLButtonElement>('[data-library-select-toggle]')!.click();
    host.querySelector<HTMLButtonElement>('[data-batch-action="select-all"]')!.click();
    expect(host.querySelector('.lightink-library-batch-count')?.textContent).toContain('3');

    // Batch Keep Offline: 1 succeeded, 1 skipped (external), 1 failed -> failed stays selected
    host.querySelector<HTMLButtonElement>('[data-batch-action="offline"]')!.click();
    await settle();
    expect(setOfflinePinned).toHaveBeenCalledWith(managedOk.id, true);
    expect(setOfflinePinned).toHaveBeenCalledWith(managedFail.id, true);
    expect(setOfflinePinned).not.toHaveBeenCalledWith(externalBook.id, expect.anything());
    expect(notify).toHaveBeenLastCalledWith(
      expect.stringContaining('成功 1 本'),
      'warning',
      expect.stringContaining('storage locked'),
    );
    const lastNotify = notify.mock.calls[notify.mock.calls.length - 1];
    expect(lastNotify?.[0]).toContain('跳过 1 本');
    expect(lastNotify?.[0]).toContain('失败 1 本');
    // Failed item stays selected in multi-select for retry
    expect(host.querySelector<HTMLElement>('.lightink-library-batch-bar')?.hidden).toBe(false);
    expect(host.querySelector('.lightink-library-batch-count')?.textContent).toContain('1');
    expect(itemRow(host, managedFail.id).classList.contains('is-checked')).toBe(true);

    expect(document.activeElement).toBe(itemRow(host, managedFail.id));
    expect(host.querySelector('[data-batch-action="offline"]')?.textContent).toContain('重试');
    host.querySelector<HTMLButtonElement>('[data-batch-action="offline"]')!.click();
    await settle();
    expect(setOfflinePinned.mock.calls.map(([id]) => id)).toEqual([managedOk.id, managedFail.id, managedFail.id]);
    // Now select managedOk + externalBook and confirm batch remove -> both removed cleanly
    host.querySelector<HTMLButtonElement>('[data-batch-action="exit"]')!.click();
    host.querySelector<HTMLButtonElement>('[data-library-select-toggle]')!.click();
    itemRow(host, managedOk.id).click();
    itemRow(host, externalBook.id).click();
    host.querySelector<HTMLButtonElement>('[data-batch-action="remove"]')!.click();
    await settle();
    const confirmDialog = document.querySelector<HTMLElement>('.lightink-confirm-dialog');
    expect(confirmDialog?.textContent).toContain('2');
    confirmDialog?.querySelector<HTMLButtonElement>('.lightink-modal-btn--danger')!.click();
    await settle();

    expect(removeItemMock).toHaveBeenCalledWith(managedOk.id);
    expect(removeItemMock).toHaveBeenCalledWith(externalBook.id);
    expect(host.querySelector(`[data-item-id="${managedOk.id}"]`)).toBeNull();
    expect(host.querySelector(`[data-item-id="${externalBook.id}"]`)).toBeNull();
    expect(itemRow(host, managedFail.id)).toBeTruthy();
    view.destroy();
  });

  it('syncs group memberships, smart groups, and continue card when a single item is removed', async () => {
    const book = localItem({
      id: 'local:/books/solo.epub',
      title: 'Solo Book',
      extension: 'epub',
      updatedAt: 200,
    });
    const other = localItem({
      id: 'local:/books/pdf.pdf',
      title: 'Other PDF',
      extension: 'pdf',
      updatedAt: 100,
    });
    const getProgress = vi.fn((item: LibraryProgressQuery) =>
      item.id === book.id
        ? {
            status: 'in-progress' as const,
            unit: 'chapter' as const,
            index: 1,
            ratio: 0.3,
            percent: 30,
            updatedAt: 500,
          }
        : { status: 'not-started' as const },
    );
    const { deps, library } = collectionDependencies({
      items: [book, other],
      getProgress,
    });
    const group = await library.createGroup!('收藏');
    await library.setItemGroups!(book.id, [group.id]);

    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(true);
    // Open detail from continue card menu and remove it
    host.querySelector<HTMLButtonElement>('.lightink-library-continue .lightink-library-item-menu')!.click();
    contextMenuItem('作品详情').click();
    await settle();
    host.querySelector<HTMLButtonElement>('.lightink-library-detail .lightink-library-danger')!.click();
    await settle();
    document.querySelector<HTMLButtonElement>('.lightink-confirm-dialog .lightink-modal-btn--danger')!.click();
    await settle();

    expect(isShown(host.querySelector('.lightink-library-continue'))).toBe(false);
    // Group now has 0 books after membership cleanup
    collectionButton(host, '收藏').click();
    await settle();
    expect(wallHeading(host).textContent).toBe('收藏 · 0');
    view.destroy();
  });
});

describe('LibraryView R3: local/managed book metadata editing in detail panel', () => {
  it('edits title, authors, and cleared series (sending empty string for Rust COALESCE) and syncs shelf & smart groups', async () => {
    const book1 = localItem({
      id: 'local:/books/t1.epub',
      title: 'Old Title',
      authors: ['Author Old'],
      series: 'Old Series',
      updatedAt: 200,
    });
    const book2 = localItem({
      id: 'local:/books/t2.epub',
      title: 'Companion',
      authors: ['Author New'],
      series: 'Old Series',
      updatedAt: 100,
    });
    const upsertItem = vi.fn(async (_item: LibraryItem) => undefined);
    const onLocalChange = vi.fn();
    const deps = dependencies({
      library: {
        ...dependencies().library,
        listItems: vi.fn(async () => [book1, book2]),
        upsertItem,
      },
      onLocalChange,
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openItemMenu(host, book1.id);
    contextMenuItem('作品详情').click();
    await settle();

    const editBtn = host.querySelector<HTMLButtonElement>('[data-detail-action="edit-meta"]')!;
    expect(editBtn).not.toBeNull();
    editBtn.click();

    const form = host.querySelector<HTMLFormElement>('.lightink-library-detail-edit-form')!;
    const titleInput = form.querySelector<HTMLInputElement>('input[name="metaTitle"]')!;
    const authorsInput = form.querySelector<HTMLInputElement>('input[name="metaAuthors"]')!;
    const seriesInput = form.querySelector<HTMLInputElement>('input[name="metaSeries"]')!;

    // Blank title is blocked with inline validation error
    titleInput.value = '   ';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    expect(upsertItem).not.toHaveBeenCalled();
    expect(
      form.querySelector<HTMLElement>('.lightink-library-detail-edit-error')?.hidden,
    ).toBe(false);

    // Valid edit with cleared series -> sends explicit '' so Rust COALESCE overwrites old series
    titleInput.value = 'New Title';
    authorsInput.value = 'Author New，Second Author';
    seriesInput.value = '';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();

    expect(upsertItem).toHaveBeenCalledTimes(1);
    const savedArg = upsertItem.mock.calls[0]?.[0];
    expect(savedArg).toBeDefined();
    expect(savedArg?.title).toBe('New Title');
    expect(savedArg?.authors).toEqual(['Author New', 'Second Author']);
    expect(savedArg?.series).toBe('');
    expect(onLocalChange).toHaveBeenCalled();

    // Shelf card, detail panel, and dynamic author smart group immediately reflect changes
    expect(itemRow(host, book1.id).textContent).toContain('New Title');
    expect(host.querySelector('.lightink-library-detail h3')?.textContent).toBe('New Title');
    expect(host.querySelector('.lightink-library-detail-authors')?.textContent).toBe(
      'Author New, Second Author',
    );
    expect(host.querySelector('.lightink-library-detail')?.textContent).not.toContain('Old Series');
    expandSmartGroupTypes(host);
    expect(smartGroupButton(host, '作者：Author New')).toBeTruthy();
    view.destroy();
  });

  it('preserves user draft on save failure, cancels on Esc without saving, and hides edit button on remote catalog items', async () => {
    const book = localItem({
      id: 'local:/books/retry.epub',
      title: 'Original',
      authors: ['Writer'],
      updatedAt: 200,
    });
    const upsertItem = vi.fn(async () => {
      throw new Error('permission denied');
    });
    const remoteEntry: OpdsEntry = {
      id: 'remote-1',
      title: 'Remote OPDS Book',
      authors: ['Remote Author'],
      links: [
        {
          href: 'https://books.example/remote.epub',
          rel: 'http://opds-spec.org/acquisition',
          mediaType: 'application/epub+zip',
          acquisition: true,
        },
      ],
    };
    const deps = dependencies({
      library: {
        ...dependencies().library,
        listItems: vi.fn(async () => [book]),
        upsertItem,
      },
      opds: {
        ...dependencies().opds,
        listSources: vi.fn(async () => [source]),
        browse: vi.fn(async () => feed({ entries: [remoteEntry] })),
      },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    await openItemMenu(host, book.id);
    contextMenuItem('作品详情').click();
    await settle();

    host.querySelector<HTMLButtonElement>('[data-detail-action="edit-meta"]')!.click();
    const form = host.querySelector<HTMLFormElement>('.lightink-library-detail-edit-form')!;
    const titleInput = form.querySelector<HTMLInputElement>('input[name="metaTitle"]')!;
    titleInput.value = 'Edited Draft';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();

    // Failure keeps form open with user's draft intact
    expect(host.querySelector('.lightink-library-detail-edit-form')).not.toBeNull();
    expect(titleInput.value).toBe('Edited Draft');
    expect(form.querySelector<HTMLElement>('.lightink-library-detail-edit-error')?.hidden).toBe(
      false,
    );

    // Escape exits edit form without closing detail drawer or changing original title
    titleInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    expect(host.querySelector('.lightink-library-detail-edit-form')).toBeNull();
    expect(host.querySelector<HTMLElement>('.lightink-library-detail')?.hidden).toBe(false);
    expect(host.querySelector('.lightink-library-detail h3')?.textContent).toBe('Original');

    // Open remote catalog -> local sort/select controls are absent and remote item detail is read-only
    host.querySelector<HTMLButtonElement>(`[data-source-id="${source.id}"]`)!.click();
    await settle();
    expect(isShown(host.querySelector('.lightink-library-shelf-controls'))).toBe(false);
    const remoteCard = host.querySelector<HTMLButtonElement>('.lightink-library-item')!;
    remoteCard.click();
    await settle();
    expect(host.querySelector('[data-detail-action="edit-meta"]')).toBeNull();
    view.destroy();
  });

  it('supports batch add-to-group, batch tag assignment, and batch mark finished/reading', async () => {
    const b1 = localItem({ id: 'local:/books/bg1.epub', title: 'Batch One', localPath: '/books/bg1.epub', updatedAt: 200 });
    const b2 = localItem({ id: 'local:/books/bg2.epub', title: 'Batch Two', localPath: '/books/bg2.epub', updatedAt: 100 });
    const progressData = new Map<string, string>();
    const progressStorage: ProgressStorage = {
      getItem: (key) => progressData.get(key) ?? null,
      setItem: (key, value) => {
        progressData.set(key, value);
      },
      removeItem: (key) => {
        progressData.delete(key);
      },
    };
    saveReadingProgress(progressStorage, '/books/bg1.epub', {
      version: 2,
      kind: 'flow',
      index: 2,
      ratio: 0.4,
      total: 10,
      updatedAt: 500,
    });
    const { deps, library } = collectionDependencies({
      items: [b1, b2],
      getProgress: bindLibraryProgress(progressStorage),
    });
    const tagList: LibraryTag[] = [{ id: 'tag-1', name: '经典', createdAt: 1, updatedAt: 1 }];
    const tagMem: LibraryTagMembership[] = [];
    const setItemTags = vi.fn(async (itemId: string, tagIds: readonly string[]) => {
      for (let i = tagMem.length - 1; i >= 0; i -= 1) {
        if (tagMem[i]?.itemId === itemId) tagMem.splice(i, 1);
      }
      for (const tagId of tagIds) tagMem.push({ itemId, tagId });
    });
    const mergedDeps: LibraryViewDependencies = {
      ...deps,
      progressStorage,
      library: {
        ...deps.library,
        listTags: vi.fn(async () => [...tagList]),
        listTagMemberships: vi.fn(async () => [...tagMem]),
        setItemTags,
      },
    };
    const grp = await library.createGroup!('待读');

    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, mergedDeps);
    await view.show();

    // Batch add to group
    host.querySelector<HTMLButtonElement>('[data-library-select-toggle]')!.click();
    host.querySelector<HTMLButtonElement>('[data-batch-action="select-all"]')!.click();
    host.querySelector<HTMLButtonElement>('[data-batch-action="group"]')!.click();
    const grpBox = document.querySelector<HTMLInputElement>(
      `.lightink-library-membership-options input[value="${grp.id}"]`,
    )!;
    grpBox.checked = true;
    document
      .querySelector<HTMLFormElement>('.lightink-library-membership-dialog')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    expect(library.setGroupMember).toHaveBeenCalledWith(grp.id, b1.id, true);
    expect(library.setGroupMember).toHaveBeenCalledWith(grp.id, b2.id, true);

    // Batch tags
    host.querySelector<HTMLButtonElement>('[data-library-select-toggle]')!.click();
    host.querySelector<HTMLButtonElement>('[data-batch-action="select-all"]')!.click();
    host.querySelector<HTMLButtonElement>('[data-batch-action="tags"]')!.click();
    const tagBox = document.querySelector<HTMLInputElement>(
      '.lightink-library-tag-options input[value="tag-1"]',
    )!;
    tagBox.checked = true;
    tagBox.dispatchEvent(new Event('change', { bubbles: true }));
    document
      .querySelector<HTMLFormElement>('.lightink-library-tag-form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    expect(setItemTags).toHaveBeenCalledWith(b1.id, ['tag-1']);
    expect(setItemTags).toHaveBeenCalledWith(b2.id, ['tag-1']);

    // Batch mark finished (b1 has progress -> succeeds; b2 unread -> skipped)
    host.querySelector<HTMLButtonElement>('[data-library-select-toggle]')!.click();
    host.querySelector<HTMLButtonElement>('[data-batch-action="select-all"]')!.click();
    host.querySelector<HTMLButtonElement>('[data-batch-action="mark-finished"]')!.click();
    await settle();
    expect(loadReadingProgress(progressStorage, '/books/bg1.epub')?.status).toBe('finished');
    view.destroy();
  });

  it('uses tri-state common/partial/remove semantics in batch group editor without clobbering partial memberships', async () => {
    const b1 = localItem({ id: 'local:/books/tri1.epub', title: 'Tri One', updatedAt: 200 });
    const b2 = localItem({ id: 'local:/books/tri2.epub', title: 'Tri Two', updatedAt: 100 });
    const { deps, library } = collectionDependencies({ items: [b1, b2] });
    const g1 = await library.createGroup!('共有组');
    const g2 = await library.createGroup!('部分组');
    const g3 = await library.createGroup!('新增组');
    await library.setItemGroups!(b1.id, [g1.id, g2.id]);
    await library.setItemGroups!(b2.id, [g1.id]);
    vi.mocked(library.setGroupMember!).mockClear();

    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    host.querySelector<HTMLButtonElement>('[data-library-select-toggle]')!.click();
    host.querySelector<HTMLButtonElement>('[data-batch-action="select-all"]')!.click();
    host.querySelector<HTMLButtonElement>('[data-batch-action="group"]')!.click();

    const box1 = document.querySelector<HTMLInputElement>(
      `.lightink-library-membership-options input[value="${g1.id}"]`,
    )!;
    const box2 = document.querySelector<HTMLInputElement>(
      `.lightink-library-membership-options input[value="${g2.id}"]`,
    )!;
    const box3 = document.querySelector<HTMLInputElement>(
      `.lightink-library-membership-options input[value="${g3.id}"]`,
    )!;

    expect(box1.checked).toBe(true);
    expect(box1.indeterminate).toBe(false);
    expect(box1.dataset.mixed).toBe('false');
    expect(box2.checked).toBe(false);
    expect(box2.indeterminate).toBe(true);
    expect(box2.dataset.mixed).toBe('true');
    expect(box3.checked).toBe(false);
    expect(box3.indeterminate).toBe(false);
    expect(box3.dataset.mixed).toBe('false');

    // Uncheck g1 (remove from both), check g3 (add to both), leave g2 mixed (untouched)
    box1.checked = false;
    box1.dispatchEvent(new Event('change', { bubbles: true }));
    box3.checked = true;
    box3.dispatchEvent(new Event('change', { bubbles: true }));
    document
      .querySelector<HTMLFormElement>('.lightink-library-membership-dialog')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();

    expect(library.setGroupMember).toHaveBeenCalledWith(g1.id, b1.id, false);
    expect(library.setGroupMember).toHaveBeenCalledWith(g1.id, b2.id, false);
    expect(library.setGroupMember).toHaveBeenCalledWith(g3.id, b1.id, true);
    expect(library.setGroupMember).toHaveBeenCalledWith(g3.id, b2.id, true);
    expect(library.setGroupMember).not.toHaveBeenCalledWith(g2.id, expect.anything(), expect.anything());

    // Partial group g2 still contains b1 and not b2
    collectionButton(host, '部分组').click();
    await settle();
    expect(itemRow(host, b1.id)).toBeTruthy();
    expect(host.querySelector(`[data-item-id="${b2.id}"]`)).toBeNull();
    view.destroy();
  });

  it('exposes focusSearch() for host capture-phase Ctrl+F delegation and respects active section, modals, and visibility', async () => {
    const book = localItem({ id: 'local:/books/focus.epub', title: 'Focus Book', updatedAt: 100 });
    const deps = dependencies({
      library: { ...dependencies().library, listItems: vi.fn(async () => [book]) },
      opds: {
        ...dependencies().opds,
        listSources: vi.fn(async () => [source]),
        browse: vi.fn(async () => feed({ entries: [] })),
      },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);

    // Hidden before show() -> returns false
    expect(view.focusSearch()).toBe(false);

    await view.show();
    const searchInput = host.querySelector<HTMLInputElement>('.lightink-library-search input')!;
    searchInput.value = 'abc';
    searchInput.blur();
    expect(view.focusSearch()).toBe(true);
    expect(document.activeElement).toBe(searchInput);
    expect(searchInput.selectionStart).toBe(0);
    expect(searchInput.selectionEnd).toBe(3);

    // Open modal overlay -> returns false
    host.querySelector<HTMLButtonElement>('.lightink-library-group-add')!.click();
    expect(view.focusSearch()).toBe(false);
    document
      .querySelector<HTMLElement>('.lightink-library-group-modal')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    // Search the current surface even when the shelf is hidden.
    host.querySelector<HTMLButtonElement>('[data-library-nav-item="manage"]')!.click();
    await settle();
    expect(view.focusSearch()).toBe(true);
    expect(document.activeElement).toBe(host.querySelector('[data-manage-search]'));

    // Remote catalog -> returns false
    host.querySelector<HTMLButtonElement>(`[data-source-id="${source.id}"]`)!.click();
    await settle();
    expect(view.focusSearch()).toBe(false);

    view.destroy();
  });

  it('removes cover-wall class in compact list mode and keeps desktop/touch list CSS cascade intact', async () => {
    const book = localItem({
      id: 'local:/books/list-css.epub',
      title: 'List CSS Book',
      authors: ['Author'],
      updatedAt: 100,
    });
    const deps = dependencies({
      library: { ...dependencies().library, listItems: vi.fn(async () => [book]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const itemList = host.querySelector<HTMLElement>('.lightink-library-items')!;
    expect(itemList.classList.contains('lightink-library-cover-wall')).toBe(true);

    host.querySelector<HTMLButtonElement>('[data-view-mode="list"]')!.click();
    expect(itemList.dataset.viewMode).toBe('list');
    expect(itemList.classList.contains('lightink-library-cover-wall')).toBe(false);

    host.querySelector<HTMLButtonElement>('[data-view-mode="grid"]')!.click();
    expect(itemList.dataset.viewMode).toBe('grid');
    expect(itemList.classList.contains('lightink-library-cover-wall')).toBe(true);

    const css = readFileSync(resolve(process.cwd(), 'src/library/library.css'), 'utf-8');
    // .lightink-library-item !important rules must exempt list rows
    expect(css).toMatch(/\.lightink-library-item:not\(\.lightink-library-item--list\)\s*\{[^}]*padding:\s*0 !important/);
    // Both desktop and touch override shelf home-books grid for list mode
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\)\s*\.lightink-library\[data-library-nav='shelf'\]\s*\.lightink-library-home-books\s*\.lightink-library-items\[data-view-mode='list'\][\s\S]*?display:\s*flex;\s*flex-direction:\s*column;/,
    );
    // High-specificity shell layout rule only overrides layout (no border/background),
    // so .lightink-library-item-shell--list.is-checked wins cleanly on desktop & touch.
    const highSpecShellMatch = css.match(
      /html:not\(\[data-android\]\):not\(\[data-touch-primary\]\)\s*\.lightink-library\[data-library-nav='shelf'\]\s*\.lightink-library-items\[data-view-mode='list'\]\s*>\s*\.lightink-library-item-shell--list,[\s\S]*?\{([^}]*)\}/,
    );
    expect(highSpecShellMatch).not.toBeNull();
    expect(highSpecShellMatch?.[1]).toMatch(/flex-direction:\s*row;/);
    expect(highSpecShellMatch?.[1]).toMatch(/max-width:\s*none;/);
    expect(highSpecShellMatch?.[1]).not.toMatch(/background\s*:/);
    expect(highSpecShellMatch?.[1]).not.toMatch(/border\s*:/);
    expect(css).toMatch(
      /\.lightink-library-item-shell--list\.is-checked\s*\{[^}]*background:\s*var\(--lightink-accent-soft\)/,
    );
    // Desktop list menu stays visible (out-specifying desktop opacity: 0)
    expect(css).toMatch(
      /html:not\(\[data-android\]\):not\(\[data-touch-primary\]\)\s*\.lightink-library-item-shell--list\s*\.lightink-library-item-menu[\s\S]*?opacity:\s*1;/,
    );
    // Desktop & touch thumb dimensions are qualified with [data-library-nav='shelf'] to beat (0,4,0) cover rule
    expect(css).toMatch(
      /html:not\(\[data-android\]\):not\(\[data-touch-primary\]\)\s*\.lightink-library\[data-library-nav='shelf'\]\s*\.lightink-library-item--list\s*\.lightink-library-cover--thumb,[\s\S]*?:is\(html\[data-android\], html\[data-touch-primary\]\)\s*\.lightink-library\[data-library-nav='shelf'\]\s*\.lightink-library-item--list\s*\.lightink-library-cover--thumb[\s\S]*?width:\s*34px;\s*height:\s*48px;/,
    );
    // List title single-line ellipsis is qualified with [data-library-nav='shelf'] to beat 2-line clamp
    expect(css).toMatch(
      /\.lightink-library\[data-library-nav='shelf'\]\s*\.lightink-library-item--list\s*\.lightink-library-item-text\s*>\s*strong\s*\{[^}]*display:\s*block;[^}]*-webkit-line-clamp:\s*unset;[^}]*white-space:\s*nowrap;/,
    );
    view.destroy();
  });

  it('renders a shelf header command palette trigger with shortcut tooltip when onOpenCommandPalette is wired', async () => {
    const onOpenCommandPalette = vi.fn();
    let locale: 'en' | 'zh-CN' = 'zh-CN';
    const host = document.createElement('div');
    document.body.appendChild(host);

    const view = createLibraryView(
      host,
      dependencies({
        getLocale: () => locale,
        onOpenCommandPalette,
        formatShortcut: (combo) => combo.replace('Ctrl+', '⌘'),
      }),
    );
    await view.show();

    const trigger = host.querySelector<HTMLButtonElement>('.lightink-library-header-palette');
    expect(trigger).not.toBeNull();
    expect(trigger?.hidden).toBe(false);
    expect(trigger?.title).toContain('命令面板');
    expect(trigger?.title).toContain('⌘Shift+P');
    expect(trigger?.getAttribute('aria-label')).toBe(trigger?.title);

    trigger!.click();
    expect(onOpenCommandPalette).toHaveBeenCalledTimes(1);

    locale = 'en';
    view.retranslate();
    expect(trigger?.title).toContain('Command palette');
    expect(trigger?.title).toContain('⌘Shift+P');

    // Hidden outside shelf tab (e.g. Manage).
    host.querySelector<HTMLButtonElement>('.lightink-library-manage-entry')!.click();
    expect(trigger?.hidden).toBe(true);
    view.destroy();

    // Omitted/hidden when onOpenCommandPalette is not wired.
    const hostWithout = document.createElement('div');
    document.body.appendChild(hostWithout);
    const viewWithout = createLibraryView(hostWithout, dependencies());
    await viewWithout.show();
    expect(
      hostWithout.querySelector<HTMLButtonElement>('.lightink-library-header-palette')?.hidden,
    ).toBe(true);
    viewWithout.destroy();
  });

  it('keeps desktop shelf header search flexible without vw overflow over actions and hides cover kind badge in multi-select', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/library/library.css'), 'utf-8');
    const stripped = css.replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '');

    const desktopSearch = stripped.match(
      /\.lightink-library-header \.lightink-library-search\s*\{([^}]*)\}/,
    )?.[1] ?? '';
    expect(desktopSearch).toMatch(/width:\s*100%/);
    expect(desktopSearch).toMatch(/max-width:\s*24rem/);
    expect(desktopSearch).toMatch(/min-width:\s*0/);
    expect(desktopSearch).not.toMatch(/\d+vw/);
    expect(stripped).toMatch(/\.lightink-library-header-actions\s*\{[^}]*flex:\s*0 0 auto/);
    expect(stripped).toMatch(/\.lightink-library-search:focus-within:not\(\[data-passive-focus\]\)/);

    // Multi-select hides top-left cover kind badge so it never overlaps .lightink-library-select-check.
    expect(stripped).toMatch(
      /\.lightink-library\[data-library-multi-select='true'\]\s+\.lightink-library-cover-kind\s*\{[^}]*display:\s*none/,
    );
  });

  it('extracts meaningful cover initials by skipping leading book brackets and punctuation', () => {
    expect(extractCoverInitial('《偷香高手》（校对版全本）')).toBe('偷');
    expect(extractCoverInitial('「異世界」')).toBe('異');
    expect(extractCoverInitial('[轻小说] 沙丘')).toBe('轻');
    expect(extractCoverInitial('  "dune" ')).toBe('D');
    expect(extractCoverInitial('   ')).toBe('?');
    expect(extractCoverInitial('《》')).toBe('《');
  });

  it('uses meaningful cover monogram and renders progress percentage on continue-reading card', async () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    };
    const book = localItem({
      id: 'local:/books/touxiang.txt',
      title: '《偷香高手》（校对版全本）',
      localPath: '/books/touxiang.txt',
    });
    saveLibraryProgressAlias(storage, book.id, book.localPath!);
    storage.setItem(
      `lightink.reader.progress.${book.localPath}`,
      JSON.stringify({
        version: 2,
        kind: 'flow',
        index: 27,
        ratio: 0.4,
        total: 100,
        updatedAt: Date.now(),
      }),
    );
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(
      host,
      dependencies({
        library: {
          ...dependencies().library,
          listItems: vi.fn(async () => [book]),
        },
        getProgress: bindLibraryProgress(storage),
        progressStorage: storage,
      }),
    );
    await view.show();

    const cover = host.querySelector<HTMLElement>('.lightink-library-continue .lightink-library-cover');
    expect(cover?.dataset.coverInitial).toBe('偷');
    const percent = host.querySelector<HTMLElement>('.lightink-library-continue-percent');
    expect(percent?.textContent).toBe('27%');
    view.destroy();
  });

  it('qualifies shelf & manage control selectors above base reset, unifies shelf header row, and avoids duplicate smart-group chevrons', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/library/library.css'), 'utf-8');
    const stripped = css.replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '');

    expect(stripped).toMatch(/\.lightink-library\s+select\.lightink-library-sort-select\s*\{[^}]*border:\s*1px solid/);
    expect(stripped).toMatch(/\.lightink-library\s+button\.lightink-library-sort-dir,[^{}]*\{[^}]*min-height:\s*var\(--shelf-control\)/);
    expect(stripped).toMatch(/\.lightink-library\s+button\.lightink-library-view-mode-btn\s*\{[^}]*min-height:\s*24px/);
    expect(stripped).toMatch(/\.lightink-library\s+button\.lightink-library-select-toggle\s*\{[^}]*border:\s*1px solid/);
    expect(stripped).toMatch(/\.lightink-library\s+input\.lightink-library-manage-search\s*\{[^}]*border:\s*1px solid/);
    expect(stripped).toMatch(/\.lightink-settings-sidebar\s+button\.lightink-library-manage-anchor[^{]*\{[^}]*min-height:\s*max\(42px, var\(--settings-control-height\)\)/);
    expect(stripped).toMatch(
      /\.lightink-library\[data-library-nav='shelf'\]\s+\.lightink-library-home-books\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto/,
    );
    expect(stripped).toMatch(
      /\.lightink-library\[data-library-nav='shelf'\]\s+\.lightink-library-continue\s*\{[^}]*max-width:\s*none/,
    );
    expect(stripped).not.toMatch(/\.lightink-library-smart-type-heading::after/);
  });

  it('supports reading-desk quick actions, collapsed-rail quick filters, I-key detail toggle, and 2D grid arrow navigation', async () => {
    const b1 = localItem({ id: 'local:/books/b1.txt', title: '第一本.txt', authors: ['甲'], localPath: '/books/b1.txt' });
    const b2 = localItem({ id: 'local:/books/b2.txt', title: '第二本.azw3', authors: ['乙'], localPath: '/books/b2.azw3' });
    const b3 = localItem({ id: 'local:/books/b3.epub', title: '第三本', localPath: '/books/b3.epub' });
    const b4 = localItem({ id: 'local:/books/b4.epub', title: '第四本', localPath: '/books/b4.epub' });
    const b5 = localItem({ id: 'local:/books/b5.epub', title: '第五本', localPath: '/books/b5.epub' });
    const getProgress = vi.fn((item: LibraryProgressQuery) => {
      if (item.id === b1.id) {
        return { status: 'in-progress' as const, unit: 'chapter' as const, index: 4, ratio: 0.3, percent: 30, updatedAt: 500 };
      }
      if (item.id === b2.id) {
        return { status: 'in-progress' as const, unit: 'chapter' as const, index: 1, ratio: 0.1, percent: 10, updatedAt: 300 };
      }
      return { status: 'not-started' as const };
    });
    const base = dependencies();
    const deps = dependencies({
      getProgress,
      library: { ...base.library, listItems: vi.fn(async () => [b1, b2, b3, b4, b5]) },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    expect(host.querySelector('.lightink-library-shelf-head-title')?.textContent).toBe('其他书籍');
    expect(host.querySelector('.lightink-library-shelf-head-count')?.textContent).toBe('4');
    // Reading desk quick details opens the right-hand detail panel for the hero book
    const heroDetails = host.querySelector<HTMLButtonElement>('.lightink-library-continue-details');
    expect(heroDetails).not.toBeNull();
    heroDetails!.click();
    await settle();
    expect(isShown(host.querySelector('.lightink-library-detail'))).toBe(true);
    expect(host.querySelector('.lightink-library-detail h3')?.textContent).toBe('第一本');

    // Reading desk multi-book in-progress button jumps to the in-progress filter
    const readingAll = host.querySelector<HTMLButtonElement>('.lightink-library-continue-reading-all');
    expect(readingAll?.textContent).toBe('在读 · 2');
    readingAll!.click();
    await settle();
    expect(wallHeading(host).textContent).toBe('在读 · 2');
    expect(itemRow(host, b2.id).querySelector('strong')?.textContent).toBe('第二本');

    // Quick filter pill switches back to all books
    const quickAll = host.querySelector<HTMLButtonElement>('.lightink-library-quick-filter-btn[data-quick-shelf-group="all"]');
    expect(quickAll).not.toBeNull();
    quickAll!.click();
    await settle();
    expect(wallHeading(host).hidden).toBe(true);

    // Pressing 'i' on a focused cover card toggles the detail panel
    const card2 = host.querySelector<HTMLButtonElement>(`.lightink-library-item[data-item-id="${b2.id}"]`)!;
    card2.focus();
    card2.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', bubbles: true, cancelable: true }));
    await settle();
    expect(isShown(host.querySelector('.lightink-library-detail'))).toBe(true);
    expect(host.querySelector('.lightink-library-detail h3')?.textContent).toBe('第二本');
    card2.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', bubbles: true, cancelable: true }));
    await settle();
    expect(isShown(host.querySelector('.lightink-library-detail'))).toBe(false);

    // 2D grid ArrowDown / ArrowUp jumps vertically across laid-out grid rows
    const cards = Array.from(host.querySelectorAll<HTMLButtonElement>('.lightink-library-item'));
    expect(cards).toHaveLength(4);
    const fakeRects = [
      { left: 0, top: 0, width: 160, height: 240 },
      { left: 180, top: 0, width: 160, height: 240 },
      { left: 0, top: 260, width: 160, height: 240 },
      { left: 180, top: 260, width: 160, height: 240 },
    ];
    cards.forEach((el, idx) => {
      const box = fakeRects[idx]!;
      el.getBoundingClientRect = () =>
        ({ ...box, x: box.left, y: box.top, right: box.left + box.width, bottom: box.top + box.height, toJSON: () => ({}) }) as DOMRect;
    });
    cards[0]!.focus();
    const listEl = host.querySelector<HTMLElement>('.lightink-library-items')!;
    listEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(cards[2]);
    listEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(cards[0]);

    view.destroy();
  });
});

describe('shelf editorial covers, book detail stats/actions, and settings mode (R2/R4)', () => {
  it('renders 4 editorial coverless motifs with spine and no LIGHTINK watermark, plus command ⌘ icon', async () => {
    const books = ['活着', '三体', '红楼梦', '围城'].map((title, idx) =>
      localItem({
        id: `local:/books/editorial-${idx}.epub`,
        title,
        authors: ['作者'],
        localPath: `/books/editorial-${idx}.epub`,
        updatedAt: 2_000 - idx,
      }),
    );
    const base = dependencies();
    const deps = dependencies({
      library: { ...base.library, listItems: vi.fn(async () => books) },
      onOpenCommandPalette: vi.fn(),
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const jackets = Array.from(
      host.querySelectorAll<HTMLElement>('.lightink-library-cover-wall .lightink-library-cover--jacket'),
    );
    expect(jackets).toHaveLength(4);
    for (const jacket of jackets) {
      expect(['band', 'split', 'frame', 'seal']).toContain(jacket.dataset.jacketMotif);
      expect(['0', '1', '2', '3', '4', '5', '6', '7']).toContain(jacket.dataset.jacketPalette);
      expect(jacket.querySelector('.lightink-library-cover-spine')).not.toBeNull();
      expect(jacket.querySelector('.lightink-library-cover-imprint')).toBeNull();
      expect(jacket.textContent).not.toContain('LIGHTINK');
    }
    const paletteSvg = host.querySelector('.lightink-library-header-palette svg')?.innerHTML ?? '';
    expect(paletteSvg).not.toContain('M4 17l6-5-6-5');
    expect(paletteSvg).toContain('M18 3a3 3 0 0 0-3 3v12');
    view.destroy();
  });

  it('shows reading stats strip (progress, total+today time, clickable annotations) and separates danger zone in book detail', async () => {
    const book = localItem({
      id: 'local:/books/detail-stats.epub',
      title: '深入理解纸墨',
      authors: ['林墨'],
      localPath: '/books/detail-stats.epub',
      updatedAt: 5_000,
    });
    const onOpenBookAnnotations = vi.fn();
    const base = dependencies();
    const deps = dependencies({
      library: { ...base.library, listItems: vi.fn(async () => [book]) },
      getProgress: () => ({
        status: 'in-progress',
        ratio: 0.42,
        percent: 42,
        index: 5,
        unit: 'chapter',
        updatedAt: Date.now(),
        readingMs: 90 * 60 * 1000,
      }),
      getBookTodayReadingMs: () => 25 * 60 * 1000,
      getBookAnnotationSummary: () => ({ annotations: 7, bookmarks: 3 }),
      onOpenBookAnnotations,
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();

    const heroDetails = host.querySelector<HTMLButtonElement>('.lightink-library-continue-details')!;
    heroDetails.click();
    await settle();

    const detail = host.querySelector<HTMLElement>('.lightink-library-detail')!;
    expect(isShown(detail)).toBe(true);
    const stats = detail.querySelector<HTMLElement>('[data-detail-stats="true"]')!;
    expect(stats).not.toBeNull();
    const readAction = detail.querySelector('.lightink-library-detail-actions-primary')!;
    expect(readAction.nextElementSibling).toBe(stats);
    expect(detail.textContent?.match(/42%/g)).toHaveLength(1);
    expect(detail.textContent?.match(/累计阅读/g)).toHaveLength(1);
    expect(stats.querySelector('[role="meter"]')?.getAttribute('aria-valuenow')).toBe('42');
    expect(stats.querySelector('[data-detail-stat="progress"]')?.textContent).toContain('42%');
    expect(stats.querySelector('[data-detail-stat="readingTime"]')?.textContent).toContain('今日');
    const annBtn = stats.querySelector<HTMLButtonElement>('[data-detail-stat="annotations"]')!;
    expect(annBtn.textContent).toContain('10');
    expect(annBtn.textContent).toContain('7 标注 · 3 书签');
    annBtn.click();
    expect(onOpenBookAnnotations).toHaveBeenCalledWith(book);

    expect(detail.querySelector('.lightink-library-detail-actions-primary .lightink-library-primary')).not.toBeNull();
    expect(detail.querySelector('.lightink-library-detail-actions-organize')).not.toBeNull();
    expect(detail.querySelector('.lightink-library-detail-actions-danger .lightink-library-danger')).not.toBeNull();
    view.destroy();
  });

  it('opens settings directly to a section via openSettings() and invokes onSettingsBack', async () => {
    const onSettingsBack = vi.fn();
    const deps = dependencies({ onSettingsBack });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = createLibraryView(host, deps);
    await view.show();
    expect(view.isSettingsOpen()).toBe(false);

    await view.openSettings('updates');
    expect(view.isSettingsOpen()).toBe(true);
    expect(libraryRoot(host).classList.contains('is-settings-mode')).toBe(true);
    expect(host.querySelector<HTMLElement>('.lightink-library-nav')?.hidden).toBe(true);
    expect(host.querySelector<HTMLElement>('[data-manage-group="updates"]')?.hidden).toBe(false);

    host.querySelector<HTMLButtonElement>('[data-settings-back="true"]')!.click();
    expect(onSettingsBack).toHaveBeenCalledTimes(1);

    // Silent close (returning to editor/reader) exits settings mode without reloading shelf items.
    const listItemsMock = deps.library.listItems as ReturnType<typeof vi.fn>;
    const callsBeforeClose = listItemsMock.mock.calls.length;
    await view.closeSettings({ reloadShelf: false });
    expect(view.isSettingsOpen()).toBe(false);
    expect(libraryRoot(host).classList.contains('is-settings-mode')).toBe(false);
    expect(listItemsMock.mock.calls.length).toBe(callsBeforeClose);
    view.destroy();
  });

  it('auto-collapses desktop shelf nav on narrow viewports (<=720px) without clobbering wide-window preference', async () => {
    let narrow = true;
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) => ({
        matches: query.includes('max-width: 720px') ? narrow : false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
    const store: Record<string, string> = {};
    const themeStorage = {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
    };
    try {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const view = createLibraryView(host, dependencies({ themeStorage }));
      await view.show();

      const root = libraryRoot(host);
      const navPane = host.querySelector<HTMLElement>('.lightink-library-nav')!;
      // 不在 navPane 上硬编码内联 position，避免盖掉 @media (max-width: 720px) 展开抽屉的 position: absolute
      expect(navPane.style.position).toBe('');
      // 窄窗默认自动折叠，不污染宽窗持久化偏好
      expect(root.dataset.libraryNavCollapsed).toBe('true');
      expect(store['lightink.library.navCollapsed']).toBeUndefined();

      // 用户可点击折叠钮按需展开/收起覆层抽屉，同样不覆盖宽窗偏好
      const toggle = host.querySelector<HTMLButtonElement>('.lightink-library-nav-collapse')!;
      toggle.click();
      expect(root.dataset.libraryNavCollapsed).toBe('false');
      expect(navPane.style.position).toBe('');
      expect(store['lightink.library.navCollapsed']).toBeUndefined();
      toggle.click();
      expect(root.dataset.libraryNavCollapsed).toBe('true');

      // Escape and clicking outside dismiss the temporary drawer without writing the wide preference.
      const backdrop = host.querySelector<HTMLElement>('.lightink-library-nav-backdrop')!;
      toggle.click();
      expect(backdrop.hidden).toBe(false);
      expect(host.querySelector<HTMLElement>('.lightink-library-content')?.inert).toBe(true);
      store['lightink.library.navCollapsed'] = '1';
      view.refreshNavigationPreference();
      expect(backdrop.hidden).toBe(false);
      delete store['lightink.library.navCollapsed'];
      view.refreshNavigationPreference();
      toggle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      expect(backdrop.hidden).toBe(true);
      expect(document.activeElement).toBe(toggle);
      toggle.click();
      backdrop.click();
      expect(root.dataset.libraryNavCollapsed).toBe('true');
      expect(host.querySelector<HTMLElement>('.lightink-library-content')?.inert).toBe(false);
      expect(store['lightink.library.navCollapsed']).toBeUndefined();

      // 拉回宽窗 (>720px) 后自动恢复宽窗展开偏好
      narrow = false;
      window.dispatchEvent(new Event('resize'));
      expect(root.dataset.libraryNavCollapsed).toBe('false');

      // 宽窗下显式折叠则会持久化
      toggle.click();
      expect(root.dataset.libraryNavCollapsed).toBe('true');
      expect(store['lightink.library.navCollapsed']).toBe('1');
      view.destroy();
    } finally {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        value: originalMatchMedia,
      });
    }
  });

  it('refreshDetail(itemId) skips stale items and preserves active metadata edits', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const items: LibraryItem[] = [
      localItem({ id: 'local:/books/a.epub', title: 'Book A', blobHash: 'aaaa1111bbbb2222', updatedAt: 200 }),
      localItem({ id: 'local:/books/b.epub', title: 'Book B', blobHash: 'cccc3333dddd4444', updatedAt: 100 }),
    ];
    let countsByBook: Record<string, { annotations: number; bookmarks: number } | null> = {
      'local:/books/a.epub': { annotations: 0, bookmarks: 0 },
      'local:/books/b.epub': { annotations: 0, bookmarks: 0 },
    };
    const baseDeps = dependencies();
    const view = createLibraryView(
      host,
      dependencies({
        library: {
          ...baseDeps.library,
          listItems: vi.fn(async () => items),
          upsertItem: vi.fn(async (_item: LibraryItem) => undefined),
        },
        getBookAnnotationSummary: (item) => countsByBook[item.id] ?? null,
      }),
    );
    await view.show();

    // Open Book A detail
    await openItemMenu(host, 'local:/books/a.epub');
    contextMenuItem('作品详情').click();
    await settle();
    expect(host.querySelector('.lightink-library-detail h3')?.textContent).toContain('Book A');

    // Enter metadata editing mode on Book A and modify the title draft
    const editBtn = host.querySelector<HTMLButtonElement>('[data-detail-action="edit-meta"]')!;
    expect(editBtn).not.toBeNull();
    editBtn.click();
    const titleInput = host.querySelector<HTMLInputElement>('.lightink-library-detail input[type="text"]');
    expect(titleInput).not.toBeNull();
    titleInput!.value = 'Draft Title In Progress';

    // Hydration completes while editing: must NOT tear down the form
    countsByBook = {
      'local:/books/a.epub': { annotations: 3, bookmarks: 1 },
      'local:/books/b.epub': { annotations: 0, bookmarks: 0 },
    };
    view.refreshDetail?.('local:/books/a.epub');
    window.dispatchEvent(new Event('resize'));
    expect(host.querySelector('.lightink-library-detail input[type="text"]')).toBe(titleInput);
    expect(host.querySelector<HTMLInputElement>('.lightink-library-detail input[type="text"]')?.value).toBe(
      'Draft Title In Progress',
    );

    // Switch to Book B; stale refresh for Book A must NOT re-render Book B
    await openItemMenu(host, 'local:/books/b.epub');
    contextMenuItem('作品详情').click();
    await settle();
    expect(host.querySelector('.lightink-library-detail h3')?.textContent).toContain('Book B');
    const titleElBefore = host.querySelector('.lightink-library-detail h3');
    view.refreshDetail?.('local:/books/a.epub');
    expect(host.querySelector('.lightink-library-detail h3')).toBe(titleElBefore);

    // Hydration must leave the focused button connected so Escape still works.
    const close = host.querySelector<HTMLButtonElement>('.lightink-library-detail-close')!;
    close.focus();
    countsByBook['local:/books/b.epub'] = { annotations: 5, bookmarks: 2 };
    view.refreshDetail?.('local:/books/b.epub');
    expect(host.querySelector('.lightink-library-detail')?.textContent).toContain('5 标注 · 2 书签');
    expect(document.activeElement).toBe(close);
    close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(host.querySelector<HTMLElement>('.lightink-library-detail')?.hidden).toBe(true);
    expect(host.querySelector<HTMLElement>('.lightink-library-detail-backdrop')?.hidden).toBe(true);
    view.destroy();
  });
});
