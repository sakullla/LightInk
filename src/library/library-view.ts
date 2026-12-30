import { createIcon, ICONS } from '../ui/icons.js';
import type {
  AcquisitionLink,
  LibraryClient,
  LibraryGroup,
  LibraryGroupMembership,
  LibraryItem,
  LibraryTag,
  LibraryTagMembership,
} from './library-client.js';
import {
  canPlaceGroup,
  customGroupTree,
  itemIdsForGroup,
  keyboardGroupPlacement,
  type GroupKeyboardMove,
  type LibraryGroupNode,
} from './library-group-tree.js';
import {
  dynamicAuthorAndSeriesGroups,
  dynamicSourceAndFormatGroups,
  isPerSourceSmartGroup,
  SMART_GROUP_DEFINITIONS,
  SMART_GROUP_TYPE_ORDER,
  smartGroupFromRecord,
  smartGroupMatches,
  smartGroupTypeId,
  type SmartGroupDefinition,
  type SmartGroupTypeId,
} from './library-smart-groups.js';
import { classifyLibraryKind } from './library-kind.js';
import {
  createSearchBusyReveal,
  isAbortError,
  liveSearchMinChars,
  observeLoadMore,
} from '../reader/search-panel.js';
import {
  createLibraryTabbar,
  type LibraryTabbarLabels,
  type LibraryTabId,
} from './library-tabbar.js';
import { isShelfCoverUrl } from './local-book-meta.js';
import {
  bytesLabel,
  createLibraryManage,
  type ConcealManageDeps,
  type LibraryManageLabels,
  type SettingsAppearanceDeps,
  type SettingsEditorDeps,
  type SettingsGeneralDeps,
  type SettingsSectionId,
  type SettingsUpdatesDeps,
} from './library-manage.js';
import { invokeAiGetConfig, READER_AI_CONFIGURED_EVENT } from './ai-config-shared.js';
import { aiWizardLabels, openAiConfigWizard } from '../assistant/ai-config-wizard.js';
import {
  openOnboardingGuide,
  readOnboardingDone,
  type OnboardingGuideHandle,
  type OnboardingGuideLabels,
} from './onboarding-guide.js';
import { translate, type MessageKey } from '../i18n/messages.js';
import type { BookTranslationController } from './book-translation/controller.js';
import type { BookTranslationStatus } from './book-translation/types.js';
import {
  bookTranslationPhaseIsRunning,
  bookTranslationSupported,
} from './book-translation/support.js';
import {
  coverProgressFillPercent,
  formatLibraryReadingDuration,
  libraryProgressReadingMs,
  setLibraryProgressStatus,
  type LibraryProgress,
  type LibraryProgressQuery,
  type ProjectLibraryProgressOptions,
} from './library-progress.js';
import {
  libraryRemoteSourceOf,
  type LibraryRemoteSource,
  type OpdsClient,
  type OpdsEntry,
  type OpdsFeed,
  type OpdsLink,
  type OpdsSource,
  type OpdsSourceInput,
} from './opds-client.js';
import { type ProgressStorage } from '../reader/reading-progress.js';
import type { ReaderPrefsStorage } from '../reader/reader-prefs.js';
import { createContextMenu, type MenuItem } from '../ui/context-menu.js';
import {
  editSavedFilter,
  filterLabels,
  loadSavedFilters,
  type SavedFilter,
  type ShelfFilter,
  type ShelfGroup,
} from './saved-filters.js';
import { showConfirmDialog } from '../ui/confirm-dialog.js';
import { containTabKey, labelModal } from '../ui/modal-focus.js';
import { beginOpenProgress } from '../ui/open-progress.js';
import { bindLongPress } from '../ui/touch/long-press.js';
import { bindSheetDrag } from '../ui/touch/sheet-drag.js';
import { concealSheet, revealSheet } from '../ui/touch/sheet-transition.js';
import type { WebDavSourceClient } from './webdav-source-client.js';
import { createBookSourcePanel, type BookSourcePanel } from './book-source-panel.js';
import type { BookSourceClient } from './book-source-client.js';
import {
  applyLibraryTheme,
  loadLibraryTheme,
  mountLibraryOverlay,
  type LibraryThemeId,
  type LibraryThemeStorage,
} from './library-theme.js';
import { createTagEditor, type TagEditor } from './tag-editor.js';
import { projectLibraryHomeReading } from './library-home.js';
import {
  compareShelfDisplayItems,
  defaultSortDirectionFor,
  loadShelfViewState,
  normalizeBookMetadataEdit,
  saveShelfSortDirection,
  saveShelfSortKey,
  saveShelfViewMode,
  SHELF_SORT_KEYS,
  type ShelfSortDirection,
  type ShelfSortKey,
  type ShelfViewMode,
} from './library-shelf-state.js';
import {
  formatBatchSummary,
  pruneSelectionIds,
  runBatchOperation,
  selectRangeIds,
  toggleSelectionId,
} from './library-batch.js';

type Locale = 'en' | 'zh-CN';
type LibrarySection = 'shelf' | 'sources' | 'manage';

interface Labels {
  library: string;
  brand: string;
  myBooks: string;
  otherBooks: string;
  manage: string;
  backToShelf: string;
  groups: string;
  filter: string;
  all: string;
  inReading: string;
  finished: string;
  unread: string;
  textBooks: string;
  comics: string;
  sources: string;
  addSource: string;
  editSource: string;
  sourceKind: string;
  opdsSource: string;
  webdavSource: string;
  webdavUrl: string;
  webdavSync: string;
  editWebDav: string;
  testConnection: string;
  testConnectionOk: string;
  httpNotAllowed: string;
  importLocal: string;
  assistantEntry: string;
  commandPalette: string;
  /** R7：通用书源（下载来源）管理入口。 */
  bookSources: string;
  search: string;
  searchPlaceholder: string;
  searchCatalogPlaceholder: string;
  clear: string;
  empty: string;
  emptyCatalog: string;
  emptySearch: string;
  emptyFilter: string;
  emptyFilterHint: string;
  emptySources: string;
  loading: string;
  searching: string;
  loadMore: string;
  opening: string;
  downloading: string;
  retry: string;
  open: string;
  cacheBook: string;
  caching: string;
  downloadBook: string;
  downloadingBook: string;
  keepOffline: string;
  removeOffline: string;
  keepGroupOffline: string;
  removeGroupOffline: string;
  remove: string;
  /** Names the book and says the original file is left untouched. */
  removeConfirm: string;
  clearCache: string;
  cacheUsage: string;
  cacheLimit: string;
  changeCacheLimit: string;
  apply: string;
  title: string;
  url: string;
  allowHttp: string;
  auth: string;
  none: string;
  keepAuth: string;
  basic: string;
  bearer: string;
  username: string;
  password: string;
  token: string;
  save: string;
  cancel: string;
  deleteSource: string;
  /** Names the source and says imported books stay in the library. */
  deleteSourceConfirm: string;
  prev: string;
  next: string;
  noAcquisition: string;
  offline: string;
  /** R4：失败通知的通用主文案；原始错误只进可展开技术详情。 */
  operationFailed: string;
  /** OPDS/WebDAV source list failed. Not a local-library or catalog failure. */
  sourceListFailed: string;
  /** Local library failed to load. Not a catalog-source connection error. */
  libraryLoadFailed: string;
  details: string;
  closeDetails: string;
  local: string;
  series: string;
  number: string;
  volume: string;
  pages: string;
  direction: string;
  directionLtr: string;
  directionRtl: string;
  coverPage: string;
  notStarted: string;
  continueReading: string;
  /** 「继续」主按钮短文案（§3.2 hero 唯一实底按钮；eyebrow 标签用 continueReading）。 */
  continueShort: string;
  dismissContinue: string;
  homeEmptyTitle: string;
  homeEmptyHint: string;
  homeAddSource: string;
  addToGroup: string;
  markdownEditor: string;
  readPercent: string;
  pageProgress: string;
  chapterProgress: string;
  position: string;
  progress: string;
  lastRead: string;
  readingTime: string;
  markFinished: string;
  markInProgress: string;
  newGroup: string;
  addChildGroup: string;
  renameGroup: string;
  deleteGroup: string;
  deleteGroupConfirm: string;
  groupNameRequired: string;
  groupName: string;
  groupParent: string;
  rootGroup: string;
  moveUp: string;
  moveDown: string;
  outdent: string;
  indent: string;
  editGroup: string;
  itemMenu: string;
  organizeBook: string;
  saveGroups: string;
  noCustomGroups: string;
  invalidGroupMove: string;
  smartGroups: string;
  smartTypeFixed: string;
  smartTypeFormat: string;
  smartTypeAuthor: string;
  smartTypeSeries: string;
  collapse: string;
  expand: string;
  filterGroups: string;
  filterSmartGroups: string;
  filterSources: string;
  noMatch: string;
  emptyGroups: string;
  managedBooks: string;
  remoteBooks: string;
  epubBooks: string;
  pdfBooks: string;
  authorGroup: string;
  seriesGroup: string;
  sourceGroup: string;
  formatGroup: string;
  libraryTheme: string;
  libraryThemeHint: string;
  appearance: string;
  readingGroup: string;
  readerPrefsHint: string;
  showProgressBar: string;
  pageTurnStyle: string;
  pageTurnStyleAuto: string;
  pageTurnStyleSlide: string;
  pageTurnStyleFade: string;
  pageTurnStyleCurl: string;
  pageTurnStyleNone: string;
  storageGroup: string;
  syncGroup: string;
  otherGroup: string;
  backToManage: string;
  themePaper: string;
  themeGallery: string;
  themeMoss: string;
  themeWalnut: string;
  themeInk: string;
  collapseNav: string;
  expandNav: string;
  resizeNav: string;
  tabNavigation: string;
  tabShelf: string;
  tabSources: string;
  backToSources: string;
  importShort: string;
  tags: string;
  allTags: string;
  filterTags: string;
  newTag: string;
  renameTag: string;
  deleteTag: string;
  deleteTagConfirm: string;
  tagName: string;
  tagNameInvalid: string;
  saveTags: string;
  manageTags: string;
  removeTag: string;
  noTags: string;
  tagsOverflow: string;
  onboardingTitle: string;
  onboardingIntro: string;
  onboardingCapabilitiesTitle: string;
  onboardingCapabilityImport: string;
  onboardingCapabilitySources: string;
  onboardingCapabilityEdit: string;
  onboardingCapabilityRead: string;
  onboardingCapabilityExport: string;
  onboardingCapabilityStealth: string;
  onboardingAddSource: string;
  onboardingSkip: string;
  onboardingStart: string;
  sortBy: string;
  sortRecent: string;
  sortTitle: string;
  sortAuthor: string;
  sortUpdated: string;
  sortProgress: string;
  sortAscending: string;
  sortDescending: string;
  viewMode: string;
  viewGrid: string;
  viewList: string;
  activeFiltersCount: string;
  clearFilters: string;
  removeFilter: string;
  multiSelect: string;
  exitMultiSelect: string;
  selectedCount: string;
  selectAll: string;
  deselectAll: string;
  batchActions: string;
  batchAddToGroup: string;
  batchManageTags: string;
  batchMarkFinished: string;
  batchMarkReading: string;
  batchKeepOffline: string;
  batchRemoveOffline: string;
  batchOfflineManagedOnly: string;
  batchRemove: string;
  batchRemoveConfirm: string;
  batchSucceeded: string;
  batchSkipped: string;
  batchFailed: string;
  batchFailedReason: string;
  batchNothingChanged: string;
  batchGroupTitle: string;
  batchTagsTitle: string;
  editMetadata: string;
  metaTitle: string;
  metaAuthors: string;
  metaAuthorsHint: string;
  metaSeries: string;
  metaTitleRequired: string;
}

const LABELS: Record<Locale, Labels> = {
  en: {
    library: 'Library',
    brand: 'LightInk',
    myBooks: 'My books',
    otherBooks: 'Other books',
    manage: 'Manage',
    backToShelf: 'Back to shelf',
    groups: 'Collections',
    filter: 'Filter',
    all: 'All',
    inReading: 'Reading',
    finished: 'Finished',
    unread: 'Unread',
    textBooks: 'Text',
    comics: 'Comics',
    sources: 'Sources',
    addSource: 'Add library source',
    editSource: 'Edit OPDS source',
    sourceKind: 'Source type',
    opdsSource: 'OPDS',
    webdavSource: 'WebDAV',
    webdavUrl: 'WebDAV URL',
    webdavSync: 'WebDAV sync',
    editWebDav: 'Edit WebDAV',
    testConnection: 'Test connection',
    testConnectionOk: 'Connection succeeded',
    httpNotAllowed: 'HTTP addresses require Allow HTTP/LAN.',
    importLocal: 'Import local book',
    assistantEntry: 'AI assistant',
    commandPalette: 'Command palette',
    bookSources: 'Book sources',
    search: 'Search',
    searchPlaceholder: 'Search this library',
    searchCatalogPlaceholder: 'Search {name}',
    clear: 'Clear',
    empty: 'No books found',
    emptyCatalog: 'No books in this folder. Search, or open a folder.',
    emptySearch: 'No matching books',
    emptyFilter: 'Nothing in this view',
    emptyFilterHint: 'Try a different group or tag, or clear the filter.',
    emptySources: 'No library sources yet. Use + to add one.',
    loading: 'Loading…',
    searching: 'Searching…',
    loadMore: 'Load more',
    opening: 'Opening…',
    downloading: 'Downloading…',
    retry: 'Retry',
    open: 'Open',
    cacheBook: 'Cache book',
    caching: 'Caching…',
    downloadBook: 'Download book',
    downloadingBook: 'Downloading…',
    keepOffline: 'Keep offline',
    removeOffline: 'Remove offline copy',
    keepGroupOffline: 'Keep group offline',
    removeGroupOffline: 'Stop keeping group offline',
    remove: 'Remove from library',
    removeConfirm:
      'Remove “{name}” from the library? This removes the library entry and its groups, tags, and progress. The original file is not changed.',
    clearCache: 'Clear cache',
    cacheUsage: '{used} of {limit}',
    cacheLimit: 'Cache limit (GiB)',
    changeCacheLimit: 'Change cache limit',
    apply: 'Apply',
    title: 'Name',
    url: 'Catalog URL',
    allowHttp: 'Allow HTTP/LAN source',
    auth: 'Authentication',
    none: 'None',
    keepAuth: 'Keep current authentication',
    basic: 'Basic',
    bearer: 'Bearer',
    username: 'Username',
    password: 'Password',
    token: 'Token',
    save: 'Save',
    cancel: 'Cancel',
    deleteSource: 'Remove source',
    deleteSourceConfirm: 'Remove the source “{name}”? Books already imported stay in the library.',
    prev: 'Previous',
    next: 'Next',
    noAcquisition: 'No supported acquisition link',
    offline: 'Could not reach this source.',
    operationFailed: 'Operation failed',
    sourceListFailed: 'Could not open the source list.',
    libraryLoadFailed: 'Could not open the library.',
    details: 'Book details',
    closeDetails: 'Close',
    local: 'Local',
    series: 'Series',
    number: 'Number',
    volume: 'Volume',
    pages: 'Pages',
    direction: 'Reading direction',
    directionLtr: 'Left to right',
    directionRtl: 'Right to left',
    coverPage: 'Cover page',
    notStarted: 'Not started',
    continueReading: 'Continue reading',
    continueShort: 'Continue',
    dismissContinue: 'Hide until you read again',
    homeEmptyTitle: 'Your library is empty',
    homeEmptyHint: 'Start with an EPUB, PDF, text file or comic. You can also connect an online library.',
    homeAddSource: 'Add a library source',
    addToGroup: 'Add to group',
    markdownEditor: 'Markdown editor',
    readPercent: '{percent}% read',
    pageProgress: 'Page {current}',
    chapterProgress: 'Chapter {current}',
    position: 'Position',
    progress: 'Progress',
    lastRead: 'Last read',
    readingTime: 'Time spent',
    markFinished: 'Mark as finished',
    markInProgress: 'Mark as reading',
    newGroup: 'New group',
    addChildGroup: 'Add child group',
    renameGroup: 'Rename group',
    deleteGroup: 'Delete group',
    deleteGroupConfirm:
      'Delete “{name}”? Its child groups will move up one level. Books stay in the library.',
    groupNameRequired: 'Enter a group name.',
    groupName: 'Group name',
    groupParent: 'Parent group',
    rootGroup: 'Top level',
    moveUp: 'Move up',
    moveDown: 'Move down',
    outdent: 'Move out one level',
    indent: 'Move into previous group',
    editGroup: 'Group actions',
    itemMenu: 'Book actions',
    organizeBook: 'Organize into groups',
    saveGroups: 'Save groups',
    noCustomGroups: 'Create a custom group first.',
    invalidGroupMove: 'Groups cannot form a cycle or exceed 8 levels.',
    smartGroups: 'Smart groups',
    smartTypeFixed: 'Fixed',
    smartTypeFormat: 'Format',
    smartTypeAuthor: 'Author',
    smartTypeSeries: 'Series',
    managedBooks: 'Managed books',
    remoteBooks: 'Remote books',
    epubBooks: 'EPUB books',
    pdfBooks: 'PDF books',
    authorGroup: 'Author: {name}',
    seriesGroup: 'Series: {name}',
    sourceGroup: 'Source: {name}',
    formatGroup: 'Format: {name}',
    collapse: 'Collapse',
    expand: 'Expand',
    filterGroups: 'Filter collections…',
    filterSmartGroups: 'Filter smart groups…',
    filterSources: 'Filter sources…',
    noMatch: 'No matches',
    emptyGroups: 'No collections yet. Use + to create one.',
    libraryTheme: 'Shelf theme',
    libraryThemeHint: 'Choose a shelf theme. The reader and editor have independent colors.',
    appearance: 'Appearance',
    readingGroup: 'Reading preferences',
    readerPrefsHint: 'Choose how to show reading progress and turn pages.',
    showProgressBar: 'Show progress bar',
    pageTurnStyle: 'Page-turn animation',
    pageTurnStyleAuto: 'Auto (follow system)',
    pageTurnStyleSlide: 'Slide',
    pageTurnStyleFade: 'Fade',
    pageTurnStyleCurl: 'Page curl',
    pageTurnStyleNone: 'None',
    storageGroup: 'Storage & cache',
    syncGroup: 'Sync',
    otherGroup: 'Other',
    backToManage: 'Back',
    themePaper: 'Paper',
    themeGallery: 'Gallery',
    themeMoss: 'Moss',
    themeWalnut: 'Walnut',
    themeInk: 'Ink',
    collapseNav: 'Collapse sidebar',
    expandNav: 'Expand sidebar',
    resizeNav: 'Resize sidebar',
    tabNavigation: 'Library navigation',
    tabShelf: 'Shelf',
    tabSources: 'Sources',
    backToSources: 'Back to sources',
    importShort: 'Import',
    tags: 'Tags',
    allTags: 'All tags',
    filterTags: 'Filter tags…',
    newTag: 'New tag',
    renameTag: 'Rename tag',
    deleteTag: 'Delete tag',
    deleteTagConfirm: 'Delete “{name}”? Books stay in the library; only the tag links are removed.',
    tagName: 'Tag name',
    tagNameInvalid: 'Tag names must be 1 to 80 characters.',
    saveTags: 'Save tags',
    manageTags: 'Edit tags',
    removeTag: 'Remove tag',
    noTags: 'No tags yet. Create one below.',
    tagsOverflow: '{count} more tags',
    onboardingTitle: 'Welcome to LightInk',
    onboardingIntro:
      'Keep your books, notes and writing together. Where would you like to start?',
    onboardingCapabilitiesTitle: 'Explore features',
    onboardingCapabilityImport: 'Read local EPUB, PDF, TXT and CBZ files',
    onboardingCapabilitySources: 'Browse OPDS, WebDAV and custom sources',
    onboardingCapabilityEdit: 'Draft and edit Markdown documents',
    onboardingCapabilityRead: 'Save your place, customize the page and ask AI',
    onboardingCapabilityExport: 'Export books and annotations to HTML or PDF',
    onboardingCapabilityStealth: 'Hide the shelf with a quick shortcut',
    onboardingAddSource: 'Add source',
    onboardingSkip: 'Go to library',
    onboardingStart: 'Open editor',
    sortBy: 'Sort by',
    sortRecent: 'Recent activity',
    sortTitle: 'Title',
    sortAuthor: 'Author',
    sortUpdated: 'Date updated',
    sortProgress: 'Reading progress',
    sortAscending: 'Sort ascending',
    sortDescending: 'Sort descending',
    viewMode: 'View mode',
    viewGrid: 'Cover wall',
    viewList: 'Compact list',
    activeFiltersCount: '{count} books',
    clearFilters: 'Clear filters',
    removeFilter: 'Remove filter',
    multiSelect: 'Select',
    exitMultiSelect: 'Done',
    selectedCount: '{count} selected',
    selectAll: 'Select all',
    deselectAll: 'Deselect all',
    batchActions: 'Batch actions',
    batchAddToGroup: 'Add to groups',
    batchManageTags: 'Tags',
    batchMarkFinished: 'Mark finished',
    batchMarkReading: 'Mark reading',
    batchKeepOffline: 'Keep offline',
    batchRemoveOffline: 'Remove offline',
    batchOfflineManagedOnly: 'Only managed books support offline pinning',
    batchRemove: 'Remove',
    batchRemoveConfirm:
      'Remove {count} selected books from the library? This removes their library entries, groups, tags, and progress. Original files on disk are not deleted.',
    batchSucceeded: '{count} updated',
    batchSkipped: '{count} skipped',
    batchFailed: '{count} failed',
    batchFailedReason: '{reason}',
    batchNothingChanged: 'no books changed',
    batchGroupTitle: 'Add {count} selected books to groups',
    batchTagsTitle: 'Edit tags for {count} selected books',
    editMetadata: 'Edit info',
    metaTitle: 'Title',
    metaAuthors: 'Authors',
    metaAuthorsHint: 'Separate multiple authors with commas',
    metaSeries: 'Series',
    metaTitleRequired: 'Title cannot be empty.',
  },
  'zh-CN': {
    library: '书库',
    brand: '轻墨',
    myBooks: '我的书',
    otherBooks: '其他书籍',
    manage: '管理',
    backToShelf: '返回书架',
    groups: '分组',
    filter: '筛选',
    all: '全部',
    inReading: '在读',
    finished: '读完',
    unread: '未读',
    textBooks: '文字书',
    comics: '漫画',
    sources: '书库源',
    addSource: '添加书库源',
    editSource: '编辑 OPDS 源',
    sourceKind: '源类型',
    opdsSource: 'OPDS',
    webdavSource: 'WebDAV',
    webdavUrl: 'WebDAV 地址',
    webdavSync: 'WebDAV 同步',
    editWebDav: '编辑 WebDAV',
    testConnection: '测试连接',
    testConnectionOk: '连接成功',
    httpNotAllowed: 'HTTP 地址需要勾选允许 HTTP/LAN',
    importLocal: '导入本地书籍',
    assistantEntry: 'AI 助手',
    commandPalette: '命令面板',
    bookSources: '书源',
    search: '搜索',
    searchPlaceholder: '搜索当前书库',
    searchCatalogPlaceholder: '搜索 {name}',
    clear: '清除',
    empty: '暂无作品',
    emptyCatalog: '此目录没有书籍。可以搜索，或打开文件夹。',
    emptySearch: '没有匹配的作品',
    emptyFilter: '这一组还没有作品',
    emptyFilterHint: '换个分组或标签试试，或清除筛选。',
    emptySources: '还没有书库源，点 + 添加。',
    loading: '正在加载…',
    searching: '正在搜索…',
    loadMore: '加载更多',
    opening: '正在打开…',
    downloading: '正在下载…',
    retry: '重试',
    open: '打开阅读',
    cacheBook: '缓存整本',
    caching: '正在缓存…',
    downloadBook: '下载正文',
    downloadingBook: '正在下载…',
    keepOffline: '保留离线',
    removeOffline: '取消离线保留',
    keepGroupOffline: '整组保留离线',
    removeGroupOffline: '取消整组离线保留',
    remove: '移出书库',
    removeConfirm:
      '将“{name}”移出书库？移出的是书库条目及其分组、标签和进度，不改写原始文件。',
    clearCache: '清理缓存',
    cacheUsage: '已用 {used} / {limit}',
    cacheLimit: '缓存上限（GiB）',
    changeCacheLimit: '调整缓存上限',
    apply: '应用',
    title: '名称',
    url: '目录地址',
    allowHttp: '允许 HTTP/LAN 源',
    auth: '鉴权',
    none: '无',
    keepAuth: '保留现有鉴权',
    basic: 'Basic',
    bearer: 'Bearer',
    username: '用户名',
    password: '密码',
    token: '令牌',
    save: '保存',
    cancel: '取消',
    deleteSource: '删除源',
    deleteSourceConfirm: '移除书源“{name}”？已入库的书籍仍保留在书库。',
    prev: '上一页',
    next: '下一页',
    noAcquisition: '没有可用的获取链接',
    offline: '无法连接此书库源。',
    operationFailed: '操作失败',
    sourceListFailed: '无法打开书源列表。',
    libraryLoadFailed: '无法打开书库。',
    details: '作品详情',
    closeDetails: '关闭',
    local: '本地',
    series: '系列',
    number: '序号',
    volume: '卷',
    pages: '页数',
    direction: '阅读方向',
    directionLtr: '从左到右',
    directionRtl: '从右到左',
    coverPage: '封面页',
    notStarted: '未开始',
    continueReading: '继续阅读',
    continueShort: '继续',
    dismissContinue: '暂时隐藏续读卡片',
    homeEmptyTitle: '书库还是空的',
    homeEmptyHint: '导入 EPUB、PDF、TXT 或漫画，\n也可以连接在线书库。',
    homeAddSource: '添加书源',
    addToGroup: '加入分组',
    markdownEditor: 'Markdown 编辑',
    readPercent: '已读 {percent}%',
    pageProgress: '第 {current} 页',
    chapterProgress: '第 {current} 章',
    position: '当前位置',
    progress: '阅读进度',
    lastRead: '最近阅读',
    readingTime: '累计阅读',
    markFinished: '标为读完',
    markInProgress: '标为在读',
    newGroup: '新建分组',
    addChildGroup: '新建子组',
    renameGroup: '重命名分组',
    deleteGroup: '删除分组',
    deleteGroupConfirm: '删除“{name}”？其子组将提升一级，书仍留在书库。',
    groupNameRequired: '请填写分组名称。',
    groupName: '分组名称',
    groupParent: '上级分组',
    rootGroup: '顶层',
    moveUp: '上移',
    moveDown: '下移',
    outdent: '提升一级',
    indent: '移入上一个分组',
    editGroup: '分组操作',
    itemMenu: '书籍操作',
    organizeBook: '整理到分组',
    saveGroups: '保存分组',
    noCustomGroups: '请先创建自定义分组。',
    invalidGroupMove: '分组不能形成循环或超过 8 层。',
    smartGroups: '智能分组',
    smartTypeFixed: '固定',
    smartTypeFormat: '格式',
    smartTypeAuthor: '作者',
    smartTypeSeries: '系列',
    managedBooks: '受管书籍',
    remoteBooks: '远程书籍',
    epubBooks: 'EPUB',
    pdfBooks: 'PDF',
    authorGroup: '作者：{name}',
    seriesGroup: '系列：{name}',
    sourceGroup: '来源：{name}',
    formatGroup: '格式：{name}',
    collapse: '折叠',
    expand: '展开',
    filterGroups: '筛选分组…',
    filterSmartGroups: '筛选智能分组…',
    filterSources: '筛选书库源…',
    noMatch: '无匹配项',
    emptyGroups: '还没有分组，点 + 新建。',
    libraryTheme: '书架主题',
    libraryThemeHint: '选择书架主题，编辑器和阅读器可单独设置。',
    appearance: '外观',
    readingGroup: '阅读偏好',
    readerPrefsHint: '设置底部进度条的显示方式和翻页效果。',
    showProgressBar: '显示进度条',
    pageTurnStyle: '翻页动画',
    pageTurnStyleAuto: '自动（跟随系统）',
    pageTurnStyleSlide: '滑动',
    pageTurnStyleFade: '淡入',
    pageTurnStyleCurl: '仿真翻页',
    pageTurnStyleNone: '无',
    storageGroup: '存储与缓存',
    syncGroup: '同步',
    otherGroup: '其他',
    backToManage: '返回',
    themePaper: '纸书',
    themeGallery: '展厅',
    themeMoss: '苔绿',
    themeWalnut: '胡桃',
    themeInk: '墨黑',
    collapseNav: '收起导航',
    expandNav: '展开导航',
    resizeNav: '调整侧栏宽度',
    tabNavigation: '书库导航',
    tabShelf: '书架',
    tabSources: '书源',
    backToSources: '返回书源',
    importShort: '导入',
    tags: '标签',
    allTags: '全部标签',
    filterTags: '筛选标签…',
    newTag: '新建标签',
    renameTag: '重命名标签',
    deleteTag: '删除标签',
    deleteTagConfirm: '删除“{name}”？书籍仍保留在书库，仅移除标签关系。',
    tagName: '标签名称',
    tagNameInvalid: '标签名称长度必须为 1 至 80 个字符',
    saveTags: '保存标签',
    manageTags: '编辑标签',
    removeTag: '移除标签',
    noTags: '还没有标签，可在下方新建。',
    tagsOverflow: '另有 {count} 个标签',
    onboardingTitle: '欢迎使用轻墨',
    onboardingIntro:
      '在这里读书、做笔记，也可以随时写下自己的想法。',
    onboardingCapabilitiesTitle: '了解更多功能',
    onboardingCapabilityImport: '阅读本地 EPUB、PDF、TXT 和 CBZ 书籍',
    onboardingCapabilitySources: '浏览 OPDS、WebDAV 和自定义书源',
    onboardingCapabilityEdit: '用 Markdown 写作和整理笔记',
    onboardingCapabilityRead: '自动记住进度，自选主题，随时向 AI 提问',
    onboardingCapabilityExport: '将书籍和批注导出为 HTML 或 PDF',
    onboardingCapabilityStealth: '用快捷键隐藏窗口或切换至伪装书架',
    onboardingAddSource: '添加书源',
    onboardingSkip: '先看书架',
    onboardingStart: '打开编辑器',
    sortBy: '排序方式',
    sortRecent: '最近活动',
    sortTitle: '书名',
    sortAuthor: '作者',
    sortUpdated: '加入/更新时间',
    sortProgress: '阅读进度',
    sortAscending: '升序排列',
    sortDescending: '降序排列',
    viewMode: '视图切换',
    viewGrid: '封面墙',
    viewList: '紧凑列表',
    activeFiltersCount: '共 {count} 本',
    clearFilters: '清除筛选',
    removeFilter: '移除筛选',
    multiSelect: '多选',
    exitMultiSelect: '退出多选',
    selectedCount: '已选 {count} 本',
    selectAll: '全选',
    deselectAll: '取消全选',
    batchActions: '批量操作',
    batchAddToGroup: '加入分组',
    batchManageTags: '管理标签',
    batchMarkFinished: '标为读完',
    batchMarkReading: '标为在读',
    batchKeepOffline: '保留离线',
    batchRemoveOffline: '取消离线',
    batchOfflineManagedOnly: '仅受管书籍支持离线保留',
    batchRemove: '移出书库',
    batchRemoveConfirm:
      '将选中的 {count} 本书移出书库？这会移除书库条目及其分组、标签和进度，不会删除磁盘上的原始文件。',
    batchSucceeded: '成功 {count} 本',
    batchSkipped: '跳过 {count} 本',
    batchFailed: '失败 {count} 本',
    batchFailedReason: '{reason}',
    batchNothingChanged: '未变更任何书籍',
    batchGroupTitle: '将已选 {count} 本书加入分组',
    batchTagsTitle: '批量编辑 {count} 本书的标签',
    editMetadata: '编辑信息',
    metaTitle: '书名',
    metaAuthors: '作者',
    metaAuthorsHint: '多位作者可用逗号或顿号分隔',
    metaSeries: '系列',
    metaTitleRequired: '书名不能为空。',
  },
};

export interface LibraryOpenProgress {
  readonly phase: 'download' | 'open';
  readonly loaded?: number;
  readonly total?: number;
}

export interface LibraryOpenRequest {
  readonly item: LibraryItem;
  readonly acquisition?: AcquisitionLink;
  readonly source?: LibraryRemoteSource;
  readonly onProgress?: (progress: LibraryOpenProgress) => void;
}

export interface LibraryViewDependencies {
  readonly opds: Pick<
    OpdsClient,
    'addSource' | 'listSources' | 'removeSource' | 'browse' | 'search'
  >;
  readonly library: Pick<
    LibraryClient,
    | 'listItems'
    | 'listAcquisitionLinks'
    | 'removeItem'
    | 'clearCache'
    | 'setCacheLimit'
    | 'cacheStats'
  > &
    Partial<
      Pick<
        LibraryClient,
        | 'listGroups'
        | 'createGroup'
        | 'updateGroup'
        | 'moveGroup'
        | 'deleteGroup'
        | 'listGroupMemberships'
        | 'setGroupMember'
        | 'setItemGroups'
        | 'setOfflinePinned'
        | 'listTags'
        | 'listTagMemberships'
        | 'createTag'
        | 'renameTag'
        | 'deleteTag'
        | 'setItemTags'
        | 'upsertItem'
      >
    >;
  readonly getLocale: () => Locale;
  readonly onOpen: (request: LibraryOpenRequest, signal?: AbortSignal) => Promise<void>;
  readonly onCache: (request: LibraryOpenRequest, signal?: AbortSignal) => Promise<void>;
  /** Download a synced managed book body and return its local materialized path. */
  readonly onDownload?: (item: LibraryItem, signal?: AbortSignal) => Promise<string | void>;
  readonly onImportLocal: () => Promise<LibraryItem | null>;
  /**
   * R4：`message` 必须是本地化主文案；原始错误信息放 `detail`，
   * 由宿主接线渲染为 toast 的可展开「技术详情」。
   */
  readonly notify: (message: string, kind?: 'error' | 'warning', detail?: string) => void;
  /** Schedule the debounced snapshot sync after a library metadata mutation. */
  readonly onLocalChange?: () => void;
  readonly onVisibilityChange?: (visible: boolean) => void;
  /** Shelf projection. Catalog rows pass `{ catalogEntry: true }`. */
  readonly getProgress?: (
    item: LibraryProgressQuery,
    options?: ProjectLibraryProgressOptions,
  ) => LibraryProgress | null;
  /** Workspace travel control owned by the app shell (「编辑」). */
  readonly workspaceTravel?: HTMLElement;
  /** Fill missing local EPUB/CBZ title and cover after import or cold start. */
  readonly enrichLocalItem?: (item: LibraryItem) => Promise<LibraryItem>;
  readonly confirmGroupDelete?: (group: LibraryGroup, message: string) => Promise<boolean>;
  /** Persist dismissed continue-reading fingerprints. */
  readonly progressStorage?: ProgressStorage | null;
  /** Open the Markdown editor from Manage. */
  readonly onEnterEditor?: () => void;
  /**
   * 首页 header 助手入口（R3）。缺省（测试/降级）不渲染按钮；
   * 提供时在书架分区显示，点击交给宿主唤起书库助手。
   */
  readonly onOpenAssistant?: () => void;
  /** R6：首页 header 命令面板入口（缺省时不渲染按钮，保持既有布局与测试契约）。 */
  readonly onOpenCommandPalette?: () => void;
  readonly onToggleShelfTheme?: () => void;
  /** Optional shortcut formatter for header tooltips (e.g. macOS ⌘ vs Ctrl). */
  readonly formatShortcut?: (combo: string) => string;
  /**
   * R7：通用书源管理面板客户端。缺省（测试/降级未接线）不渲染入口；
   * 书源是书架共享能力，桌面与移动 sources 分区均可达（命令同为 Tauri IPC），
   * 面板逻辑全部收敛在 book-source-panel.ts。
   */
  readonly bookSources?: Pick<
    BookSourceClient,
    | 'listSources'
    | 'upsertSource'
    | 'removeSource'
    | 'setSourceEnabled'
    | 'importSources'
    | 'exportSources'
    | 'selfCheck'
    | 'builtins'
    | 'search'
  >;
  readonly webdavSource?: Pick<
    WebDavSourceClient,
    'addSource' | 'listSources' | 'removeSource' | 'browse' | 'test'
  >;
  readonly onOpenSyncPanel?: () => void;
  /**
   * 摸鱼设置段（R2/R5–R10/R13）。缺省（Android R12 / 测试降级）整段不
   * 渲染；透传给 library-manage。
   */
  readonly concealManage?: ConcealManageDeps;
  /** Persists the shelf chrome theme; never the editor or reader keys. */
  readonly themeStorage?: LibraryThemeStorage | null;
  /** Persists reader chrome prefs such as the bottom progress bar. */
  readonly readerPrefsStorage?: ReaderPrefsStorage | null;
  /**
   * 整本翻译编排器（R4；main.ts 装配注入）。缺省时书架详情不显示整本翻译
   * 入口（测试/降级环境安全缺省）。
   */
  readonly bookTranslation?: BookTranslationController;
  /** 统一设置中心扩展接线（通用/外观/编辑/更新与关于/返回回调/Android 判定）。 */
  readonly settingsGeneral?: SettingsGeneralDeps;
  readonly settingsAppearance?: SettingsAppearanceDeps;
  readonly settingsEditor?: SettingsEditorDeps;
  readonly settingsUpdates?: SettingsUpdatesDeps;
  readonly onSettingsBack?: () => void;
  readonly isAndroid?: () => boolean;
  /** R4/R8：返回某本书的今日阅读时长（毫秒）。缺省时尝试读 lightink.reader.dailyStats.v1。 */
  readonly getBookTodayReadingMs?: (item: LibraryItem) => number;
  /** R4/R8：返回某本书的标注与书签统计（点击可直达该书标注面板）。 */
  readonly getBookAnnotationSummary?: (
    item: LibraryItem,
  ) => { readonly annotations: number; readonly bookmarks: number } | null;
  /** R4/R8：点击作品详情统计区标注/书签计数时直达该书标注面板。 */
  readonly onOpenBookAnnotations?: (item: LibraryItem) => void;
}

export const CONTINUE_DISMISS_KEY = 'lightink.library.continueDismissed';
export const CONTINUE_LAST_OPENED_KEY = 'lightink.library.lastOpenedItemId';

export interface LibraryHideOptions {
  /** When false, conceal the shelf without leaving the reader workspace. */
  readonly notifyVisibility?: boolean;
}

export interface LibraryView {
  readonly element: HTMLElement;
  readonly visible: boolean;
  show(): Promise<void>;
  hide(options?: LibraryHideOptions): void;
  toggle(): Promise<void>;
  refresh(): Promise<void>;
  retranslate(): void;
  /** R1：聚焦并选中本地书架搜索框（供宿主捕获态 Ctrl/Cmd+F 委派）；不可用时返回 false。 */
  focusSearch(): boolean;
  /** R1：重开首次运行引导（帮助菜单事件路径；不检查 done 标记）。 */
  openOnboarding(): void;
  /** Jump from the usage guide straight to a new catalog connection. */
  openSourceSetup(): Promise<void>;
  /** R2：一步直达统一设置中心（可选定位分类）。 */
  openSettings(sectionId?: SettingsSectionId): Promise<void>;
  /** R2：从设置中心返回书架主页；`reloadShelf: false` 仅退出设置态，不触发书架重载。 */
  closeSettings(options?: { readonly reloadShelf?: boolean }): Promise<void>;
  /** 标注数懒加载完成时，仅更新当前详情中相符书籍的计数，保留焦点及编辑内容。 */
  refreshDetail?(itemId?: string): void;
  /** R11：远端偏好合并后重新加载并渲染已保存筛选。 */
  refreshSavedFilters(): void;
  /** Apply a synced wide-window preference without closing a temporary drawer. */
  refreshNavigationPreference(): void;
  /** 当前是否处于设置中心模式。 */
  isSettingsOpen(): boolean;
  destroy(): void;
}

type CatalogSourceKind = 'opds' | 'webdav';

interface CatalogSource extends OpdsSource {
  readonly kind: CatalogSourceKind;
}

function asCatalogSources(
  kind: CatalogSourceKind,
  list: readonly OpdsSource[],
): CatalogSource[] {
  return list.map((source) => ({ ...source, kind }));
}

function withoutCatalogKind(source: CatalogSource): LibraryRemoteSource {
  return libraryRemoteSourceOf(source);
}

function httpRequiresAllow(url: string): boolean {
  try {
    return new URL(url).protocol === 'http:';
  } catch {
    return false;
  }
}

interface DisplayItem {
  readonly item: LibraryItem;
  readonly entry?: OpdsEntry;
  readonly links: readonly AcquisitionLink[];
  readonly catalogGroupKey?: string;
  readonly catalogGroupTitle?: string;
}

function acquisitionFromOpds(itemId: string, link: OpdsLink): AcquisitionLink {
  return {
    itemId,
    href: link.href,
    rel: link.rel,
    mediaType: link.mediaType,
    extension: link.extension,
    size: link.size,
  };
}

/** Shelf rows persist the primary download on the item, not in `links`. */
function acquisitionFromItem(item: LibraryItem): AcquisitionLink | undefined {
  if (item.acquisitionUrl == null || item.acquisitionUrl === '') {
    return undefined;
  }
  return {
    itemId: item.id,
    href: item.acquisitionUrl,
    rel: 'http://opds-spec.org/acquisition',
    mediaType: item.mediaType,
    extension: item.extension,
    size: item.size,
  };
}

function displayFromPersistedItem(item: LibraryItem): DisplayItem {
  const fallback = acquisitionFromItem(item);
  return { item, links: fallback === undefined ? [] : [fallback] };
}

function itemFromEntry(
  sourceId: string,
  entry: OpdsEntry,
  sourceKind: LibraryItem['sourceKind'] = 'opds',
): DisplayItem {
  const itemId = entry.itemId ?? `${sourceKind}:${sourceId}:${entry.id}`;
  const links = entry.links
    .filter((link) => link.acquisition)
    .map((link) => acquisitionFromOpds(itemId, link));
  const primary = links[0];
  return {
    item: {
      id: itemId,
      sourceId,
      sourceKind,
      title: entry.title,
      authors: entry.authors,
      coverUrl: entry.coverUrl,
      subjects: entry.subjects,
      series: entry.series,
      acquisitionUrl: primary?.href,
      mediaType: primary?.mediaType,
      extension: primary?.extension,
      size: primary?.size,
      updatedAt: Date.now(),
    },
    entry,
    links,
  };
}

function itemsFromFeed(
  sourceId: string,
  feed: OpdsFeed,
  sourceKind: LibraryItem['sourceKind'] = 'opds',
): DisplayItem[] {
  const displays = feed.entries.map((entry) => itemFromEntry(sourceId, entry, sourceKind));
  for (const [index, group] of (feed.groups ?? []).entries()) {
    const entries = [...(group.publications ?? []), ...group.navigation];
    for (const entry of entries) {
      displays.push({
        ...itemFromEntry(sourceId, entry, sourceKind),
        catalogGroupKey: `opds-group-${index}`,
        catalogGroupTitle: group.title,
      });
    }
  }
  return displays;
}

function isNavigationDisplay(display: DisplayItem): boolean {
  return display.entry?.kind === 'navigation';
}

function publicationsFromFeed(
  sourceId: string,
  feed: OpdsFeed,
  sourceKind: LibraryItem['sourceKind'] = 'opds',
): DisplayItem[] {
  return itemsFromFeed(sourceId, feed, sourceKind).filter(
    (display) => !isNavigationDisplay(display),
  );
}

function navigationFromFeed(
  sourceId: string,
  feed: OpdsFeed,
  sourceKind: LibraryItem['sourceKind'] = 'opds',
): DisplayItem[] {
  const seen = new Set<string>();
  const navigations: DisplayItem[] = [];
  for (const display of itemsFromFeed(sourceId, feed, sourceKind)) {
    if (!isNavigationDisplay(display)) continue;
    const url = display.entry?.navigationUrl;
    if (url == null || url === '' || seen.has(url)) continue;
    seen.add(url);
    navigations.push(display);
  }
  return navigations;
}

interface CatalogTreeNode {
  key: string;
  title: string;
  url: string | undefined;
  children: CatalogTreeNode[];
  publications: DisplayItem[];
  loaded: boolean;
  expanded: boolean;
}

function catalogNodeKey(url?: string): string {
  return url ?? '';
}

const CATALOG_SEARCH_DEBOUNCE_MS = 320;
/** Quiet follow of OPDS `rel=next` after the first search page. Not HTTP streaming. */
const CATALOG_STREAM_PAGE_CAP = 8;

function safeCoverUrl(item: LibraryItem, sources: readonly OpdsSource[]): string | undefined {
  if (!isShelfCoverUrl(item.coverUrl)) return undefined;
  if (item.coverUrl!.startsWith('data:image/') || item.coverUrl!.startsWith('blob:')) {
    return item.coverUrl;
  }
  try {
    const url = new URL(item.coverUrl!);
    if (url.protocol === 'https:') return url.href;
    const source = sources.find((candidate) => candidate.id === item.sourceId);
    return url.protocol === 'http:' && source?.allowHttp === true ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function isDisplayablePercent(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value > 0;
}

/** Reading clock from projected progress. Missing or non-finite values count as 0. */
function progressClock(progress: LibraryProgress): number {
  if (progress.status === 'not-started') return 0;
  const raw = progress.updatedAt;
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
}

function displayLocation(progress: LibraryProgress): {
  readonly kind: 'page' | 'chapter';
  readonly current: number;
} | null {
  if (progress.status === 'not-started') return null;
  if (!Number.isSafeInteger(progress.index) || progress.index < 0) {
    return null;
  }
  if (progress.unit === 'chapter') {
    return { kind: 'chapter', current: progress.index + 1 };
  }
  return { kind: 'page', current: progress.index < 1 ? 1 : progress.index };
}

function isTransportError(text: string): boolean {
  return /error sending request|failed to fetch|network error|connection refused|timed out|dns|reading 'invoke'|cannot read properties of undefined/i.test(
    text,
  );
}

/** Detail-pane reading clock; falls back to ISO when the locale cannot format. */
function formatReadingClock(clock: number, locale: Locale): string {
  const date = new Date(clock);
  if (!Number.isFinite(date.getTime())) return '';
  try {
    const today = new Date();
    const time = date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    if (today.toDateString() === date.toDateString()) {
      return `${locale === 'en' ? 'Today' : '今天'} ${time}`;
    }
    const day = date.toLocaleDateString(locale, {
      year: today.getFullYear() === date.getFullYear() ? undefined : 'numeric',
      month: 'short',
      day: 'numeric',
    });
    return `${day} ${time}`;
  } catch {
    return date.toISOString();
  }
}

/** 原始错误文本（无兜底替换）；空错误返回空串。 */
function errorMessageOf(error: unknown): string {
  if (typeof error === 'string' && error.trim() !== '') return error;
  let message = '';
  if (error !== null && typeof error === 'object') {
    const value = error as Record<string, unknown>;
    if (typeof value['message'] === 'string' && value['message'].trim() !== '') {
      message = value['message'];
    }
  }
  if (message === '' && error instanceof Error && error.message !== '') {
    message = error.message;
  }
  return message;
}

function errorText(error: unknown, fallback: string): string {
  const message = errorMessageOf(error);
  if (message === '' || isTransportError(message)) {
    return fallback;
  }
  return message;
}

function button(doc: Document, text: string, className = ''): HTMLButtonElement {
  const element = doc.createElement('button');
  element.type = 'button';
  element.className = className;
  element.textContent = text;
  return element;
}

function revealOverlayFocus(target: EventTarget | null): void {
  if (!(target instanceof HTMLElement)) return;
  if (!target.matches('input, select, textarea, button')) return;
  if (typeof target.scrollIntoView !== 'function') return;
  target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/** Keep focused fields and save/cancel above the IME after visualViewport settles. */
function bindOverlayKeyboardReveal(overlay: HTMLElement): () => void {
  let revealTimer = 0;
  const onFocusIn = (event: FocusEvent): void => {
    revealOverlayFocus(event.target);
    if (typeof window === 'undefined') return;
    window.clearTimeout(revealTimer);
    revealTimer = window.setTimeout(() => revealOverlayFocus(event.target), 320);
  };
  overlay.addEventListener('focusin', onFocusIn);
  return () => {
    overlay.removeEventListener('focusin', onFocusIn);
    if (typeof window !== 'undefined') window.clearTimeout(revealTimer);
  };
}

function itemTitle(item: LibraryItem): string {
  return typeof item.title === 'string' ? item.title : '';
}

/** Display-only. Stored `item.title` keeps its extension. */
const BOOK_TITLE_EXTENSION = /\.(?:pdf|epub|txt|cbz|cbr|cb7|azw3|mobi|fb2)$/i;

function displayBookTitle(item: LibraryItem): string {
  return itemTitle(item).trimEnd().replace(BOOK_TITLE_EXTENSION, '');
}

function itemAuthors(item: LibraryItem): readonly string[] {
  return Array.isArray(item.authors) ? item.authors : [];
}

/** Shelf search matches title, author, or series, same rule as the search field. */
function matchesShelfQuery(item: LibraryItem, query: string): boolean {
  const lowered = query.trim().toLocaleLowerCase();
  if (lowered === '') return true;
  return `${itemTitle(item)}\n${itemAuthors(item).join('\n')}\n${item.series ?? ''}`
    .toLocaleLowerCase()
    .includes(lowered);
}

/** Stable signed hash so a title keeps its jacket colour and motif across reloads. */
function jacketHash(title: string): number {
  let hash = 5381;
  for (let index = 0; index < title.length; index += 1) {
    hash = ((hash << 5) + hash + title.charCodeAt(index)) | 0;
  }
  return hash;
}

/** Stable 0–359 hue from the title. A row may shift this so neighbours differ. */
export function jacketHue(title: string): number {
  // Spread neighbouring titles apart instead of clustering near one hue.
  return Math.abs(jacketHash(title) * 137) % 360;
}

const JACKET_PALETTE_COUNT = 8;

/** Map any 0–359 hue to a local jacket illustration. */
export function jacketPaletteIndex(hue: number): number {
  const normalized = ((Math.round(hue) % 360) + 360) % 360;
  return Math.floor(normalized / (360 / JACKET_PALETTE_COUNT));
}

/** Graphic structures for coverless jackets: 4 distinct editorial binding compositions (R4). */
export const JACKET_MOTIFS = ['band', 'split', 'frame', 'seal'] as const;

export type JacketMotif = (typeof JACKET_MOTIFS)[number];

/** A step wider than one palette slot, to separate adjacent jackets. */
const JACKET_HUE_GAP = 48;

export interface PlacedJacket {
  readonly hue: number;
  readonly motif: JacketMotif;
}

/** Stable motif from the title. Not a recolour of the same ring pattern. */
export function jacketMotif(title: string): JacketMotif {
  const index = Math.abs(jacketHash(title)) % JACKET_MOTIFS.length;
  return JACKET_MOTIFS[index] ?? 'band';
}

const COVER_INITIAL_LEADING_PUNCT =
  /^[\s《》「」『』【】[\]()（）<>〈〉""''“”‘’·•—–\-_~#*+=.,:;!?！？、。]+/;

/**
 * Pick the first meaningful character for a small cover monogram, skipping
 * leading brackets or punctuation (e.g. `《偷香高手》` -> `偷`).
 */
export function extractCoverInitial(title: string): string {
  const trimmed = title.trim();
  if (trimmed === '') return '?';
  const cleaned = trimmed.replace(COVER_INITIAL_LEADING_PUNCT, '');
  const source = cleaned !== '' ? cleaned : trimmed;
  const [first] = Array.from(source);
  return first === undefined || first === '' ? '?' : first.toUpperCase();
}

/**
 * Place coverless jackets in display order.
 * Use every illustration once per set, including the book being resumed.
 * Keep neighboring sets distinct without forcing the same order on every row.
 * The result depends only on the title sequence, so a reload of the same order matches.
 */
export function placeJacketFaces(titles: readonly string[]): PlacedJacket[] {
  const placed: PlacedJacket[] = [];
  for (const title of titles) {
    let hue = jacketHue(title);
    let motif = jacketMotif(title);
    const inSet = placed.length % JACKET_PALETTE_COUNT;
    const recent = placed.slice(-Math.max(5, inSet));
    const used = new Set(recent.map((face) => jacketPaletteIndex(face.hue)));
    while (used.has(jacketPaletteIndex(hue))) {
      hue = (hue + JACKET_HUE_GAP) % 360;
    }
    if (placed.length >= 3) {
      const motifs = new Set<JacketMotif>([
        placed[placed.length - 3]!.motif,
        placed[placed.length - 2]!.motif,
        placed[placed.length - 1]!.motif,
        motif,
      ]);
      if (motifs.size < 2) {
        const next = (JACKET_MOTIFS.indexOf(motif) + 1) % JACKET_MOTIFS.length;
        motif = JACKET_MOTIFS[next] ?? 'split';
      }
    }
    placed.push({ hue, motif });
  }
  return placed;
}

/** 进度阶段文案键（模板串键无法通过 MessageKey 类型，显式映射）。 */
const TRANSLATE_PHASE_KEYS: Readonly<Record<string, MessageKey>> = {
  preparing: 'library.translate.progressPhase.preparing',
  translating: 'library.translate.progressPhase.translating',
  building: 'library.translate.progressPhase.building',
  importing: 'library.translate.progressPhase.importing',
};

/**
 * 整本翻译进度面板（R4）：阶段文案 + 章节级进度条 + 暂停按钮（暂停=取消
 * 同义实现，缓存保留）；出错显示本地化原因。纯渲染，状态源为控制器。
 */
function renderTranslateProgress(
  doc: Document,
  controller: BookTranslationController,
  status: BookTranslationStatus,
  path: string,
  locale: 'en' | 'zh-CN',
): HTMLElement {
  const panel = doc.createElement('div');
  panel.className = 'lightink-library-translate-progress';
  panel.dataset.translatePhase = status.phase;
  const percent =
    status.totalChunks > 0
      ? Math.min(100, Math.round((status.doneChunks / status.totalChunks) * 100))
      : 0;
  const bar = doc.createElement('div');
  bar.className = 'lightink-library-translate-progress-bar';
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  bar.setAttribute('aria-valuenow', String(percent));
  const fill = doc.createElement('div');
  fill.className = 'lightink-library-translate-progress-fill';
  fill.style.width = `${percent}%`;
  bar.appendChild(fill);
  const row = doc.createElement('div');
  row.className = 'lightink-library-translate-progress-row';
  const phaseLabel =
    status.phase === 'paused'
      ? translate(locale, 'library.translate.paused', {
          doneChunks: String(status.doneChunks),
          totalChunks: String(status.totalChunks),
          done: String(status.doneChapters),
          total: String(status.totalChapters),
        })
      : status.phase === 'error'
        ? translate(locale, 'library.translate.failed', {
            reason: status.error ?? translate(locale, 'reader.ai.error.failed'),
          })
        : `${translate(locale, TRANSLATE_PHASE_KEYS[status.phase] ?? 'library.translate.progressPhase.preparing')} · ${translate(
            locale,
            'library.translate.progress',
            {
              done: String(status.doneChapters),
              total: String(status.totalChapters),
              doneChunks: String(status.doneChunks),
              totalChunks: String(status.totalChunks),
            },
          )}`;
  const label = doc.createElement('span');
  label.className = 'lightink-library-translate-progress-label';
  if (status.phase === 'preparing') {
    label.textContent = `${translate(locale, 'library.translate.parsing')}`;
  } else {
    label.textContent = phaseLabel;
  }
  row.appendChild(label);
  if (bookTranslationPhaseIsRunning(status)) {
    const pause = button(doc, translate(locale, 'library.translate.cancel'));
    pause.className += ' lightink-library-translate-cancel';
    pause.addEventListener('click', () => controller.cancel(path));
    row.appendChild(pause);
  }
  panel.append(bar, row);
  return panel;
}

function isLocalItem(item: LibraryItem): boolean {
  return item.sourceKind === 'local' || item.sourceKind === 'managed';
}

function isManagedItem(item: LibraryItem): boolean {
  return item.sourceKind === 'managed' && item.blobHash != null && item.blobHash !== '';
}

function isManagedBodyAvailable(item: LibraryItem): boolean {
  return (
    isManagedItem(item) &&
    item.localPath != null &&
    item.localPath !== '' &&
    item.availability === 'local'
  );
}

const LIBRARY_NAV_COLLAPSED_KEY = 'lightink.library.navCollapsed';
const LIBRARY_NAV_WIDTH_KEY = 'lightink.library.navWidth';
const LIBRARY_NAV_WIDTH_MAX = 420;
const LIBRARY_NAV_CONTENT_RESERVE = 240;

function loadNavCollapsed(storage: LibraryThemeStorage | null | undefined): boolean {
  try {
    return storage?.getItem(LIBRARY_NAV_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

function saveNavCollapsed(
  storage: LibraryThemeStorage | null | undefined,
  collapsed: boolean,
): void {
  try {
    storage?.setItem(LIBRARY_NAV_COLLAPSED_KEY, collapsed ? '1' : '0');
  } catch {
    // Privacy mode / quota — keep the session value.
  }
}

function loadNavWidth(storage: LibraryThemeStorage | null | undefined): number | null {
  try {
    const raw = storage?.getItem(LIBRARY_NAV_WIDTH_KEY);
    if (raw == null || raw === '') return null;
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) return null;
    return Math.round(value);
  } catch {
    return null;
  }
}

function saveNavWidth(storage: LibraryThemeStorage | null | undefined, width: number): void {
  try {
    storage?.setItem(LIBRARY_NAV_WIDTH_KEY, String(Math.round(width)));
  } catch {
    // Privacy mode / quota — keep the session value.
  }
}

const SHELF_GROUPS: readonly ShelfGroup[] = [
  'all',
  'in-progress',
  'finished',
  'unread',
  'text',
  'comic',
];

// 内置智能组中与书库快捷过滤（SHELF_GROUPS）语义重复的项，不在智能分组导航中重复渲染。
const SHELF_FILTER_SMART_IDS: ReadonlySet<string> = new Set([
  'smart:in-progress',
  'smart:unread',
  'smart:text',
  'smart:comic',
]);

/** 导航标签预览条数；完整列表仍在「全部标签」。 */
const HOME_SMART_GROUP_LIMIT = 12;
/** 书卡标签条最多展示的标签数；超出折叠为 +N。 */
const TAG_CHIP_LIMIT = 3;

function libraryThemeLabel(labels: Labels, id: LibraryThemeId): string {
  switch (id) {
    case 'paper':
      return labels.themePaper;
    case 'gallery':
      return labels.themeGallery;
    case 'moss':
      return labels.themeMoss;
    case 'walnut':
      return labels.themeWalnut;
    case 'ink':
      return labels.themeInk;
  }
}

function sortKeyLabel(labels: Labels, key: ShelfSortKey): string {
  switch (key) {
    case 'recent':
      return labels.sortRecent;
    case 'title':
      return labels.sortTitle;
    case 'author':
      return labels.sortAuthor;
    case 'updated':
      return labels.sortUpdated;
    case 'progress':
      return labels.sortProgress;
  }
}

function groupLabel(labels: Labels, group: ShelfGroup): string {
  switch (group) {
    case 'all':
      return labels.all;
    case 'in-progress':
      return labels.inReading;
    case 'finished':
      return labels.finished;
    case 'unread':
      return labels.unread;
    case 'text':
      return labels.textBooks;
    case 'comic':
      return labels.comics;
  }
}

/** 导航图标：feather 风格，stroke=currentColor。分区标题用类型图标，筛选项用功能图标。 */
const NAV_ICON_PATHS = {
  ...ICONS,
  chevron: ['M9 18l6-6-6-6'],
  chevronLeft: ['M15 18l-6-6 6-6'],
  source: ['M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z'],
  settings: [
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
  ],
  reading: ['M12 8v4l3 3', 'M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z'],
  finished: ['M22 11.08V12a10 10 0 1 1-5.93-9.14', 'M22 4L12 14.01l-3-3'],
  unread: [
    'M22 12h-6l-2 3h-4l-2-3H2',
    'M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z',
  ],
  text: [
    'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z',
    'M14 2v6h6',
    'M16 13H8',
    'M16 17H8',
    'M10 9H8',
  ],
  comic: ['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'],
  hash: ['M4 9h16', 'M4 15h16', 'M10 3L8 21', 'M16 3l-2 18'],
  menu: ['M4 6h16', 'M4 12h16', 'M4 18h16'],
  /** R4：通用命令符号 ⌘，替代难以辨识的终端符号 >_。 */
  command: [
    'M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3z',
  ],
} as const;

const SHELF_NAV_ICONS: Record<ShelfGroup, readonly string[]> = {
  all: NAV_ICON_PATHS.library,
  'in-progress': NAV_ICON_PATHS.reading,
  finished: NAV_ICON_PATHS.finished,
  unread: NAV_ICON_PATHS.unread,
  text: NAV_ICON_PATHS.text,
  comic: NAV_ICON_PATHS.comic,
};

function createNavIcon(
  doc: Document,
  paths: readonly string[],
  className = 'lightink-library-nav-icon',
): SVGElement {
  return createIcon(doc, paths, className);
}

interface EmptyStateAction {
  label: string;
  onClick: () => void;
}

/**
 * Shared empty-state pattern (R2): decorative icon slot, title, optional
 * description, and optional CTA slot. Icons are inline SVG in currentColor
 * so both themes keep contrast; no external assets.
 */
function renderEmptyState(
  doc: Document,
  options: {
    icon: readonly string[];
    className?: string;
    title: string;
    description?: string;
    actions?: ReadonlyArray<EmptyStateAction>;
  },
): HTMLElement {
  const rootEl = doc.createElement('div');
  rootEl.className = `lightink-empty${options.className === undefined ? '' : ` ${options.className}`}`;
  const icon = doc.createElement('span');
  icon.className = 'lightink-empty-icon';
  icon.appendChild(createNavIcon(doc, options.icon, 'lightink-empty-icon-svg'));
  rootEl.appendChild(icon);
  const title = doc.createElement('p');
  title.className = 'lightink-empty-title';
  title.textContent = options.title;
  rootEl.appendChild(title);
  if (options.description !== undefined && options.description !== '') {
    const description = doc.createElement('p');
    description.className = 'lightink-empty-description';
    description.textContent = options.description;
    rootEl.appendChild(description);
  }
  if (options.actions !== undefined && options.actions.length > 0) {
    const actions = doc.createElement('div');
    actions.className = 'lightink-empty-actions';
    for (const action of options.actions) {
      const el = button(doc, action.label, 'lightink-empty-action');
      el.addEventListener('click', action.onClick);
      actions.appendChild(el);
    }
    rootEl.appendChild(actions);
  }
  return rootEl;
}

export function createLibraryView(
  host: HTMLElement,
  deps: LibraryViewDependencies,
  doc: Document = document,
): LibraryView {
  const root = doc.createElement('section');
  root.className = 'lightink-library lightink-library--workspace';
  root.hidden = true;
  root.dataset.workspaceHome = 'true';
  root.dataset.libraryNav = 'shelf';
  root.setAttribute('aria-label', LABELS[deps.getLocale()].library);
  applyLibraryTheme(root, loadLibraryTheme(deps.themeStorage));

  const header = doc.createElement('header');
  header.className = 'lightink-library-header';
  header.setAttribute('data-tauri-drag-region', '');
  const brand = doc.createElement('div');
  brand.className = 'lightink-library-brand';
  brand.setAttribute('data-tauri-drag-region', '');
  const brandLabel = doc.createElement('span');
  brandLabel.className = 'lightink-library-brand-label';
  brandLabel.setAttribute('data-tauri-drag-region', '');
  const heading = doc.createElement('h1');
  const searchForm = doc.createElement('form');
  searchForm.className = 'lightink-library-search';
  searchForm.dataset.hasQuery = 'false';
  searchForm.setAttribute('role', 'search');
  const searchInput = doc.createElement('input');
  searchInput.type = 'text';
  searchInput.setAttribute('role', 'searchbox');
  searchInput.setAttribute('aria-keyshortcuts', '/ Control+f Meta+f');
  const activateSearch = (): void => {
    delete searchForm.dataset.passiveFocus;
  };
  searchInput.addEventListener('pointerdown', activateSearch);
  searchInput.addEventListener('keydown', activateSearch);
  searchInput.addEventListener('input', activateSearch);
  searchInput.addEventListener('blur', activateSearch);
  const searchKbd = doc.createElement('kbd');
  searchKbd.className = 'lightink-library-search-kbd';
  searchKbd.textContent = '/';
  searchKbd.setAttribute('aria-hidden', 'true');
  const searchButton = button(doc, '', 'lightink-library-search-submit');
  searchButton.type = 'submit';
  searchButton.tabIndex = -1;
  searchButton.setAttribute('aria-hidden', 'true');
  const searchClear = button(doc, '', 'lightink-library-icon-button lightink-library-search-clear');
  searchClear.append(createIcon(doc, 'close'));
  searchClear.type = 'button';
  searchClear.hidden = true;
  searchForm.append(searchInput, searchKbd, searchClear, searchButton);
  const headerMain = doc.createElement('div');
  headerMain.className = 'lightink-library-header-main';
  headerMain.setAttribute('data-tauri-drag-region', '');
  heading.setAttribute('data-tauri-drag-region', '');
  const toolbar = doc.createElement('div');
  toolbar.className = 'lightink-library-toolbar';
  const manageNavButton = button(doc, '', 'lightink-library-nav-item lightink-library-manage-entry');
  manageNavButton.dataset.libraryNavItem = 'manage';
  const headerImport = button(doc, '', 'lightink-library-header-import lightink-library-icon-button');
  headerImport.appendChild(createNavIcon(doc, NAV_ICON_PATHS.plus));
  // 动作组图标 + 文字（§3.2 头部四区）：桌面显示标签，手机壳仍是方形图标钮。
  const headerImportLabel = doc.createElement('span');
  headerImportLabel.className = 'lightink-library-header-action-label';
  headerImport.appendChild(headerImportLabel);
  // R3：首页 header 助手入口。deps 缺省（测试/降级）不渲染；仅在书架分区显示，
  // 未配置 provider 时仍可打开以显示配置引导。手机复用同一按钮，避免重复入口。
  const headerAssistant = button(
    doc,
    '',
    'lightink-library-header-assistant lightink-library-icon-button',
  );
  headerAssistant.type = 'button';
  headerAssistant.hidden = true;
  headerAssistant.appendChild(createNavIcon(doc, NAV_ICON_PATHS.sparkles));
  const headerAssistantMobileLabel = doc.createElement('span');
  headerAssistantMobileLabel.className = 'lightink-library-header-assistant-mobile-label';
  headerAssistantMobileLabel.textContent = 'AI';
  headerAssistantMobileLabel.setAttribute('aria-hidden', 'true');
  headerAssistant.appendChild(headerAssistantMobileLabel);
  const headerAssistantLabel = doc.createElement('span');
  headerAssistantLabel.className = 'lightink-library-header-action-label';
  headerAssistant.appendChild(headerAssistantLabel);
  if (deps.onOpenAssistant !== undefined) {
    headerAssistant.addEventListener('click', (event) => {
      event.preventDefault();
      deps.onOpenAssistant?.();
    });
  }
  // R6：首页 header 命令面板入口（缺省不显示；带快捷键提示 tooltip）。
  const headerPalette = button(
    doc,
    '',
    'lightink-library-header-palette lightink-library-icon-button',
  );
  headerPalette.type = 'button';
  headerPalette.hidden = true;
  headerPalette.appendChild(createNavIcon(doc, NAV_ICON_PATHS.command));
  if (deps.onOpenCommandPalette !== undefined) {
    headerPalette.addEventListener('click', (event) => {
      event.preventDefault();
      deps.onOpenCommandPalette?.();
    });
  }
  // 动作组（§3.2 头部四区）：导入/AI/命令/管理 收进同一右缘组，与搜索/品牌分区。
  const headerActions = doc.createElement('div');
  headerActions.className = 'lightink-library-header-actions';
  headerActions.append(headerImport, headerAssistant, headerPalette, toolbar);
  headerMain.append(heading, searchForm, headerActions);
  header.append(brand, headerMain);

  const body = doc.createElement('div');
  body.className = 'lightink-library-body';
  const navPane = doc.createElement('aside');
  navPane.className = 'lightink-library-nav';
  navPane.id = 'lightink-library-nav';
  const groupPane = doc.createElement('section');
  groupPane.className = 'lightink-library-groups lightink-library-nav-section';
  groupPane.dataset.navSection = 'shelf';
  const shelfHeading = doc.createElement('h2');
  shelfHeading.className = 'lightink-library-nav-heading';
  const filterList = doc.createElement('nav');
  filterList.className = 'lightink-library-filter-list';
  /** 分区筛选（搜索按钮 + 内嵌图标输入框）：分组 / 智能分组 / 书库源共用同一模式。 */
  interface SectionFilterRefs {
    toggle: HTMLButtonElement;
    wrap: HTMLDivElement;
    input: HTMLInputElement;
    clear: HTMLButtonElement;
  }
  const createSectionFilter = (modifier: string): SectionFilterRefs => {
    const toggle = button(
      doc,
      '',
      `lightink-library-icon-button lightink-library-pane-action lightink-library-section-filter-toggle lightink-library-${modifier}-filter-toggle`,
    );
    toggle.appendChild(createNavIcon(doc, NAV_ICON_PATHS.search));
    toggle.setAttribute('aria-expanded', 'false');
    const wrap = doc.createElement('div');
    wrap.className = 'lightink-library-section-filter-wrap';
    wrap.hidden = true;
    wrap.appendChild(createNavIcon(doc, NAV_ICON_PATHS.search));
    const input = doc.createElement('input');
    input.type = 'text';
    input.className = `lightink-library-section-filter lightink-library-${modifier}-filter`;
    input.autocomplete = 'off';
    input.spellcheck = false;
    const clear = button(
      doc,
      '×',
      'lightink-library-icon-button lightink-library-section-filter-clear',
    );
    clear.type = 'button';
    clear.hidden = true;
    wrap.append(input, clear);
    return { toggle, wrap, input, clear };
  };
  const paneActions = (...items: HTMLElement[]): HTMLDivElement => {
    const cluster = doc.createElement('div');
    cluster.className = 'lightink-library-pane-actions';
    cluster.append(...items);
    return cluster;
  };
  const createSectionToggle = (section: string): HTMLButtonElement => {
    const toggle = button(
      doc,
      '',
      'lightink-library-icon-button lightink-library-collapse-toggle',
    );
    toggle.dataset.navToggle = section;
    toggle.appendChild(
      createNavIcon(doc, NAV_ICON_PATHS.chevron, 'lightink-library-collapse-chevron'),
    );
    return toggle;
  };

  const groupHeader = doc.createElement('div');
  groupHeader.className = 'lightink-library-pane-heading';
  const groupToggle = createSectionToggle('groups');
  const groupTitle = doc.createElement('h2');
  const groupFilter = createSectionFilter('group');
  const addGroupButton = button(
    doc,
    '',
    'lightink-library-icon-button lightink-library-group-add lightink-library-pane-action',
  );
  addGroupButton.append(createIcon(doc, 'plus'));
  groupHeader.append(
    groupToggle,
    createNavIcon(doc, NAV_ICON_PATHS.folder, 'lightink-library-section-icon'),
    groupTitle,
    paneActions(groupFilter.toggle, addGroupButton),
  );
  const groupList = doc.createElement('nav');
  groupList.className = 'lightink-library-group-list';
  const groupBody = doc.createElement('div');
  groupBody.className = 'lightink-library-group-body';
  groupBody.append(groupFilter.wrap, groupList);
  const smartGroupHeader = doc.createElement('div');
  smartGroupHeader.className = 'lightink-library-pane-heading';
  const smartGroupToggle = createSectionToggle('smart-groups');
  const smartGroupTitle = doc.createElement('h3');
  const smartGroupFilter = createSectionFilter('smart-group');
  smartGroupHeader.append(
    smartGroupToggle,
    createNavIcon(doc, NAV_ICON_PATHS.sparkles, 'lightink-library-section-icon'),
    smartGroupTitle,
    paneActions(smartGroupFilter.toggle),
  );
  const smartGroupList = doc.createElement('nav');
  smartGroupList.className = 'lightink-library-smart-group-list';
  const smartGroupBody = doc.createElement('div');
  smartGroupBody.className = 'lightink-library-smart-group-body';
  smartGroupBody.append(smartGroupFilter.wrap, smartGroupList);
  // 标签分区（R6）：与分组/智能分组同构的导航分区，点选即按标签过滤书墙。
  const tagHeader = doc.createElement('div');
  tagHeader.className = 'lightink-library-pane-heading lightink-library-tags';
  const tagToggle = createSectionToggle('tags');
  const tagTitle = doc.createElement('h3');
  const tagFilter = createSectionFilter('tag');
  const addTagButton = button(
    doc,
    '',
    'lightink-library-icon-button lightink-library-tag-add lightink-library-pane-action',
  );
  addTagButton.append(createIcon(doc, 'plus'));
  tagHeader.append(
    tagToggle,
    createNavIcon(doc, NAV_ICON_PATHS.tag, 'lightink-library-section-icon'),
    tagTitle,
    paneActions(tagFilter.toggle, addTagButton),
  );
  const tagList = doc.createElement('nav');
  tagList.className = 'lightink-library-tag-list';
  const tagBody = doc.createElement('div');
  tagBody.className = 'lightink-library-tag-body';
  tagBody.append(tagFilter.wrap, tagList);
  const savedList = doc.createElement('nav');
  savedList.className = 'lightink-library-saved-filters';
  groupPane.append(
    shelfHeading,
    filterList,
    savedList,
    groupHeader,
    groupBody,
    smartGroupHeader,
    smartGroupBody,
    tagHeader,
    tagBody,
  );
  const groupOverlay = doc.createElement('div');
  groupOverlay.className = 'lightink-modal-overlay lightink-library-group-modal';
  groupOverlay.hidden = true;
  const groupDialog = doc.createElement('div');
  groupDialog.className = 'lightink-modal-dialog';
  groupDialog.setAttribute('role', 'dialog');
  groupDialog.setAttribute('aria-modal', 'true');
  const groupModalHead = doc.createElement('div');
  groupModalHead.className = 'lightink-modal-head';
  const groupDialogTitle = doc.createElement('div');
  groupDialogTitle.className = 'lightink-modal-title';
  const groupDismiss = button(
    doc,
    '',
    'lightink-library-icon-button lightink-modal-dismiss',
  );
  groupDismiss.appendChild(createNavIcon(doc, NAV_ICON_PATHS.close));
  groupDismiss.addEventListener('click', () => closeGroupEditor());
  groupModalHead.append(groupDialogTitle, groupDismiss);
  const groupEditor = doc.createElement('form');
  groupEditor.className = 'lightink-library-group-form';
  const groupNameLabel = doc.createElement('label');
  groupNameLabel.className = 'lightink-library-field';
  const groupNameLabelText = doc.createElement('span');
  const groupNameInput = doc.createElement('input');
  groupNameInput.name = 'name';
  groupNameInput.maxLength = 80;
  groupNameInput.required = true;
  groupNameLabel.append(groupNameLabelText, groupNameInput);
  const groupParentLabel = doc.createElement('label');
  groupParentLabel.className = 'lightink-library-field';
  const groupParentLabelText = doc.createElement('span');
  const groupParentSelect = doc.createElement('select');
  groupParentSelect.name = 'parentId';
  groupParentLabel.append(groupParentLabelText, groupParentSelect);
  const groupEditorActions = doc.createElement('div');
  groupEditorActions.className = 'lightink-library-group-form-actions';
  const groupEditorSave = button(doc, '', 'lightink-library-primary');
  groupEditorSave.type = 'submit';
  const groupEditorCancel = button(doc, '');
  groupEditorActions.append(groupEditorSave, groupEditorCancel);
  groupEditor.append(groupNameLabel, groupParentLabel, groupEditorActions);
  groupDialog.append(groupModalHead, groupEditor);
  groupOverlay.appendChild(groupDialog);
  const sourcePane = doc.createElement('section');
  sourcePane.className = 'lightink-library-sources lightink-library-nav-section';
  sourcePane.dataset.navSection = 'sources';
  const sourceHeader = doc.createElement('div');
  sourceHeader.className = 'lightink-library-pane-heading';
  const sourceToggle = createSectionToggle('sources');
  const sourceTitle = doc.createElement('h2');
  const sourceFilter = createSectionFilter('source');
  const addSourceButton = button(
    doc,
    '',
    'lightink-library-icon-button lightink-library-pane-action',
  );
  // R7：通用书源（下载来源）入口；deps 缺省时不渲染，保持既有分区结构。
  const bookSourcesButton =
    deps.bookSources === undefined
      ? null
      : button(
          doc,
          '',
          'lightink-library-icon-button lightink-library-pane-action lightink-library-book-source-entry',
        );
  if (bookSourcesButton !== null) {
    bookSourcesButton.appendChild(createNavIcon(doc, NAV_ICON_PATHS.source));
  }
  addSourceButton.append(createIcon(doc, 'plus'));
  sourceHeader.append(
    sourceToggle,
    createNavIcon(doc, NAV_ICON_PATHS.source, 'lightink-library-section-icon'),
    sourceTitle,
    paneActions(
      sourceFilter.toggle,
      ...(bookSourcesButton === null ? [] : [bookSourcesButton]),
      addSourceButton,
    ),
  );
  const sourceList = doc.createElement('nav');
  sourceList.className = 'lightink-library-source-list';
  const sourceBody = doc.createElement('div');
  sourceBody.className = 'lightink-library-source-body';
  sourceBody.append(sourceFilter.wrap, sourceList);
  sourcePane.append(sourceHeader, sourceBody);
  const catalogPane = doc.createElement('section');
  catalogPane.className = 'lightink-library-catalog-pane lightink-library-nav-section';
  catalogPane.dataset.navSection = 'catalog';
  catalogPane.hidden = true;
  const catalogBack = button(doc, '', 'lightink-library-nav-item lightink-library-back-to-shelf');
  const catalogHeading = doc.createElement('h2');
  catalogHeading.className = 'lightink-library-nav-heading';
  const catalogTree = doc.createElement('nav');
  catalogTree.className = 'lightink-library-catalog-tree';
  catalogTree.setAttribute('aria-label', 'Catalog');
  catalogPane.append(catalogBack, catalogHeading, catalogTree);
  const managePane = doc.createElement('section');
  managePane.className = 'lightink-library-manage lightink-library-nav-section';
  managePane.dataset.navSection = 'manage';
  const manageNav = doc.createElement('nav');
  manageNav.className = 'lightink-library-manage-nav';
  manageNav.append(manageNavButton);
  const shelfThemeToggle = button(doc, '', 'lightink-library-icon-button lightink-library-theme-toggle');
  if (deps.onToggleShelfTheme !== undefined) {
    shelfThemeToggle.append(
      createIcon(doc, 'moon', 'lightink-library-theme-moon'),
      createIcon(doc, 'sun', 'lightink-library-theme-sun'),
    );
    shelfThemeToggle.addEventListener('click', deps.onToggleShelfTheme);
    manageNav.append(shelfThemeToggle);
  }
  managePane.append(manageNav);
  const navCollapse = button(
    doc,
    '',
    'lightink-library-icon-button lightink-library-nav-collapse',
  );
  navCollapse.appendChild(createNavIcon(doc, NAV_ICON_PATHS.sidebar));
  navCollapse.setAttribute('aria-controls', navPane.id);
  const navResize = doc.createElement('div');
  navResize.className = 'lightink-library-nav-resize';
  navResize.setAttribute('role', 'separator');
  navResize.setAttribute('aria-orientation', 'vertical');
  navResize.style.position = 'absolute';
  navResize.style.top = '0';
  navResize.style.right = '0';
  navResize.style.bottom = '0';
  navResize.style.width = '6px';
  navResize.style.cursor = 'col-resize';
  navResize.style.touchAction = 'none';
  navResize.style.zIndex = '2';
  brand.append(brandLabel, navCollapse);
  navPane.append(groupPane, sourcePane, catalogPane, managePane, navResize);
  const sourceOverlay = doc.createElement('div');
  sourceOverlay.className = 'lightink-modal-overlay lightink-library-source-modal';
  sourceOverlay.hidden = true;
  const sourceDialog = doc.createElement('div');
  sourceDialog.className = 'lightink-modal-dialog';
  sourceDialog.setAttribute('role', 'dialog');
  sourceDialog.setAttribute('aria-modal', 'true');
  const sourceModalHead = doc.createElement('div');
  sourceModalHead.className = 'lightink-modal-head';
  const sourceDialogTitle = doc.createElement('div');
  sourceDialogTitle.className = 'lightink-modal-title';
  const sourceDismiss = button(
    doc,
    '',
    'lightink-library-icon-button lightink-modal-dismiss',
  );
  sourceDismiss.appendChild(createNavIcon(doc, NAV_ICON_PATHS.close));
  sourceDismiss.addEventListener('click', () => closeSourceForm());
  sourceModalHead.append(sourceDialogTitle, sourceDismiss);
  const sourceForm = doc.createElement('form');
  sourceForm.className = 'lightink-library-source-form';
  sourceDialog.append(sourceModalHead, sourceForm);
  sourceOverlay.appendChild(sourceDialog);

  const content = doc.createElement('main');
  content.className = 'lightink-library-content';
  const navigation = doc.createElement('div');
  navigation.className = 'lightink-library-navigation';
  const breadcrumbs = doc.createElement('nav');
  breadcrumbs.className = 'lightink-library-breadcrumbs';
  breadcrumbs.setAttribute('aria-label', 'Breadcrumb');
  const pager = doc.createElement('div');
  pager.className = 'lightink-library-pager';
  const previousButton = button(doc, '');
  const nextButton = button(doc, '');
  pager.append(previousButton, nextButton);
  navigation.append(breadcrumbs, pager);
  const status = doc.createElement('div');
  status.className = 'lightink-library-status';
  status.setAttribute('role', 'status');
  status.hidden = true;
  const retryButton = button(doc, '');
  retryButton.hidden = true;
  status.append(retryButton);
  const home = doc.createElement('div');
  home.className = 'lightink-library-home';
  const continueHost = doc.createElement('section');
  continueHost.className = 'lightink-library-continue lightink-library-home-primary';
  continueHost.hidden = true;
  const booksHost = doc.createElement('section');
  booksHost.className = 'lightink-library-home-section lightink-library-home-books';
  const booksHeading = doc.createElement('h2');
  booksHeading.className = 'lightink-library-home-heading lightink-library-wall-heading';
  booksHeading.hidden = true;
  // 纸光（v4）：书墙自己的小节标题，给书架一个清晰的信息层级。
  const shelfHead = doc.createElement('div');
  shelfHead.className = 'lightink-library-shelf-head';
  const shelfHeadTitle = doc.createElement('h2');
  shelfHeadTitle.className = 'lightink-library-shelf-head-title';
  const shelfHeadCount = doc.createElement('span');
  shelfHeadCount.className = 'lightink-library-shelf-head-count';
  shelfHead.append(shelfHeadTitle, shelfHeadCount);
  // R1/R2：本地书架控制条（排序维度、升降序、封面墙/紧凑列表、多选入口），仅本地书架展示。
  const shelfControls = doc.createElement('div');
  shelfControls.className = 'lightink-library-shelf-controls';
  shelfControls.hidden = true;
  const quickFiltersGroup = doc.createElement('div');
  quickFiltersGroup.className = 'lightink-library-quick-filters';
  quickFiltersGroup.setAttribute('role', 'group');
  const quickFilterButtons = new Map<ShelfGroup, HTMLButtonElement>();
  for (const quickKey of ['all', 'in-progress', 'unread', 'finished'] as const) {
    const quickBtn = button(doc, '', 'lightink-library-quick-filter-btn');
    quickBtn.dataset.quickShelfGroup = quickKey;
    quickBtn.addEventListener('click', () => {
      selectShelfGroup(quickKey);
    });
    quickFilterButtons.set(quickKey, quickBtn);
    quickFiltersGroup.appendChild(quickBtn);
  }
  const sortGroup = doc.createElement('div');
  sortGroup.className = 'lightink-library-sort-group';
  const sortSelect = doc.createElement('select');
  sortSelect.className = 'lightink-library-sort-select';
  sortSelect.dataset.librarySort = '';
  const sortOptions = new Map<ShelfSortKey, HTMLOptionElement>();
  for (const key of SHELF_SORT_KEYS) {
    const option = doc.createElement('option');
    option.value = key;
    sortOptions.set(key, option);
    sortSelect.appendChild(option);
  }
  const sortDirButton = button(doc, '', 'lightink-library-icon-button lightink-library-sort-dir');
  sortDirButton.dataset.librarySortDir = 'desc';
  const sortField = doc.createElement('div');
  sortField.className = 'lightink-library-sort-field';
  sortField.append(createIcon(doc, 'sort'), sortSelect);
  sortGroup.append(sortField, sortDirButton);
  const viewModeGroup = doc.createElement('div');
  viewModeGroup.className = 'lightink-library-view-mode';
  viewModeGroup.dataset.libraryViewMode = '';
  viewModeGroup.setAttribute('role', 'group');
  const viewGridButton = button(doc, '', 'lightink-library-view-mode-btn');
  viewGridButton.dataset.viewMode = 'grid';
  const viewListButton = button(doc, '', 'lightink-library-view-mode-btn');
  viewListButton.dataset.viewMode = 'list';
  viewGridButton.append(createIcon(doc, 'grid'));
  viewListButton.append(createIcon(doc, 'list'));
  viewModeGroup.append(viewGridButton, viewListButton);
  const selectToggleButton = button(doc, '', 'lightink-library-select-toggle');
  selectToggleButton.dataset.librarySelectToggle = '';
  selectToggleButton.setAttribute('aria-pressed', 'false');
  shelfControls.append(sortGroup, viewModeGroup, selectToggleButton, quickFiltersGroup);

  // R1：聚合筛选芯片条（预设/自定义分组/智能分组/标签/搜索词 + 命中数 + 单项清除 + 一键清除）。
  const activeFiltersHost = doc.createElement('div');
  activeFiltersHost.className = 'lightink-library-active-filters';
  activeFiltersHost.hidden = true;
  activeFiltersHost.append(booksHeading);
  booksHeading.setAttribute('aria-live', 'polite');

  // R2：多选批量操作栏。
  const batchBar = doc.createElement('div');
  batchBar.className = 'lightink-library-batch-bar';
  batchBar.setAttribute('role', 'toolbar');
  batchBar.hidden = true;
  const batchSummaryEl = doc.createElement('span');
  batchSummaryEl.className = 'lightink-library-batch-count';
  const batchSelectAllBtn = button(doc, '', 'lightink-library-batch-btn');
  batchSelectAllBtn.dataset.batchAction = 'select-all';
  const batchGroupBtn = button(doc, '', 'lightink-library-batch-btn');
  batchGroupBtn.dataset.batchAction = 'group';
  const batchTagsBtn = button(doc, '', 'lightink-library-batch-btn');
  batchTagsBtn.dataset.batchAction = 'tags';
  const batchFinishedBtn = button(doc, '', 'lightink-library-batch-btn');
  batchFinishedBtn.dataset.batchAction = 'mark-finished';
  const batchReadingBtn = button(doc, '', 'lightink-library-batch-btn');
  batchReadingBtn.dataset.batchAction = 'mark-reading';
  const batchOfflineBtn = button(doc, '', 'lightink-library-batch-btn');
  batchOfflineBtn.dataset.batchAction = 'offline';
  const batchRemoveBtn = button(doc, '', 'lightink-library-batch-btn lightink-library-danger');
  batchRemoveBtn.dataset.batchAction = 'remove';
  const batchExitBtn = button(doc, '', 'lightink-library-batch-btn lightink-library-batch-exit');
  batchExitBtn.dataset.batchAction = 'exit';
  const batchMoreBtn = button(doc, '', 'lightink-library-batch-btn lightink-library-batch-more');
  batchMoreBtn.setAttribute('aria-haspopup', 'menu');
  batchMoreBtn.append(createIcon(doc, 'more'));
  const batchActionsGroup = doc.createElement('div');
  batchActionsGroup.className = 'lightink-library-batch-actions';
  batchActionsGroup.append(
    batchSelectAllBtn,
    batchGroupBtn,
    batchTagsBtn,
    batchFinishedBtn,
    batchReadingBtn,
    batchOfflineBtn,
    batchRemoveBtn,
    batchMoreBtn,
    batchExitBtn,
  );
  batchBar.append(batchSummaryEl, batchActionsGroup);
  const shelfToolbar = doc.createElement('div');
  shelfToolbar.className = 'lightink-library-shelf-toolbar';
  shelfToolbar.hidden = true;
  const filterToggle = button(doc, '', 'lightink-library-shelf-filter');
  filterToggle.hidden = true;
  filterToggle.dataset.libraryShelfFilter = '';
  filterToggle.setAttribute('aria-haspopup', 'dialog');
  filterToggle.setAttribute('aria-expanded', 'false');
  filterToggle.style.minWidth = '48px';
  filterToggle.style.minHeight = '48px';
  filterToggle.style.whiteSpace = 'nowrap';
  const groupsButton = button(doc, '', 'lightink-library-shelf-groups');
  groupsButton.hidden = true;
  groupsButton.dataset.libraryShelfGroups = '';
  groupsButton.setAttribute('aria-haspopup', 'dialog');
  groupsButton.setAttribute('aria-expanded', 'false');
  groupsButton.style.minWidth = '48px';
  groupsButton.style.minHeight = '48px';
  shelfToolbar.append(filterToggle, groupsButton);
  const groupsSheet = doc.createElement('div');
  groupsSheet.className = 'lightink-library-groups-sheet';
  groupsSheet.dataset.libraryGroupsSheet = '';
  groupsSheet.hidden = true;
  groupsSheet.style.position = 'fixed';
  groupsSheet.style.inset = '0';
  groupsSheet.style.zIndex = '200';
  groupsSheet.style.flexDirection = 'column';
  groupsSheet.style.justifyContent = 'flex-end';
  const groupsSheetBackdrop = doc.createElement('div');
  groupsSheetBackdrop.className = 'lightink-library-groups-sheet-backdrop';
  groupsSheetBackdrop.style.position = 'absolute';
  groupsSheetBackdrop.style.inset = '0';
  groupsSheetBackdrop.style.background = 'var(--lightink-overlay)';
  const groupsSheetDialog = doc.createElement('div');
  groupsSheetDialog.className = 'lightink-library-groups-sheet-dialog';
  groupsSheetDialog.setAttribute('role', 'dialog');
  groupsSheetDialog.setAttribute('aria-modal', 'true');
  groupsSheetDialog.style.position = 'relative';
  groupsSheetDialog.style.width = '100%';
  groupsSheetDialog.style.maxHeight = 'min(70vh, 520px)';
  groupsSheetDialog.style.overflow = 'hidden';
  groupsSheetDialog.style.display = 'flex';
  groupsSheetDialog.style.flexDirection = 'column';
  groupsSheetDialog.style.padding = '16px 16px calc(16px + var(--lightink-safe-bottom, 0px))';
  groupsSheetDialog.style.borderRadius = '16px 16px 0 0';
  groupsSheetDialog.style.background = 'var(--lightink-bg-elevated)';
  const groupsSheetHandle = button(doc, '', 'lightink-library-groups-sheet-handle');
  groupsSheetHandle.dataset.sheetHandle = '';
  groupsSheetHandle.setAttribute('aria-hidden', 'true');
  groupsSheetHandle.tabIndex = -1;
  groupsSheetHandle.style.flex = '0 0 auto';
  groupsSheetHandle.style.alignSelf = 'stretch';
  groupsSheetHandle.style.width = '100%';
  groupsSheetHandle.style.minHeight = '28px';
  groupsSheetHandle.style.margin = '0';
  groupsSheetHandle.style.padding = '0';
  groupsSheetHandle.style.border = '0';
  groupsSheetHandle.style.background = 'transparent';
  groupsSheetHandle.style.touchAction = 'none';
  groupsSheetHandle.style.cursor = 'grab';
  const groupsSheetTitle = doc.createElement('h2');
  groupsSheetTitle.className = 'lightink-library-groups-sheet-title';
  const groupsSheetList = doc.createElement('div');
  groupsSheetList.className = 'lightink-library-groups-sheet-list';
  groupsSheetDialog.append(groupsSheetHandle, groupsSheetTitle, groupsSheetList);
  groupsSheet.append(groupsSheetBackdrop, groupsSheetDialog);
  const filterSheet = doc.createElement('div');
  filterSheet.className = 'lightink-library-groups-sheet lightink-library-filter-sheet';
  filterSheet.dataset.libraryFilterSheet = '';
  filterSheet.hidden = true;
  filterSheet.style.position = 'fixed';
  filterSheet.style.inset = '0';
  filterSheet.style.zIndex = '200';
  filterSheet.style.flexDirection = 'column';
  filterSheet.style.justifyContent = 'flex-end';
  const filterSheetBackdrop = doc.createElement('div');
  filterSheetBackdrop.className = 'lightink-library-groups-sheet-backdrop';
  filterSheetBackdrop.style.position = 'absolute';
  filterSheetBackdrop.style.inset = '0';
  filterSheetBackdrop.style.background = 'var(--lightink-overlay)';
  const filterSheetDialog = doc.createElement('div');
  filterSheetDialog.className = 'lightink-library-groups-sheet-dialog';
  filterSheetDialog.setAttribute('role', 'dialog');
  filterSheetDialog.setAttribute('aria-modal', 'true');
  filterSheetDialog.style.position = 'relative';
  filterSheetDialog.style.width = '100%';
  filterSheetDialog.style.maxHeight = 'min(70vh, 520px)';
  filterSheetDialog.style.overflow = 'hidden';
  filterSheetDialog.style.display = 'flex';
  filterSheetDialog.style.flexDirection = 'column';
  filterSheetDialog.style.padding = '16px 16px calc(16px + var(--lightink-safe-bottom, 0px))';
  filterSheetDialog.style.borderRadius = '16px 16px 0 0';
  filterSheetDialog.style.background = 'var(--lightink-bg-elevated)';
  const filterSheetHandle = button(doc, '', 'lightink-library-groups-sheet-handle');
  filterSheetHandle.dataset.sheetHandle = '';
  filterSheetHandle.setAttribute('aria-hidden', 'true');
  filterSheetHandle.tabIndex = -1;
  filterSheetHandle.style.flex = '0 0 auto';
  filterSheetHandle.style.alignSelf = 'stretch';
  filterSheetHandle.style.width = '100%';
  filterSheetHandle.style.minHeight = '28px';
  filterSheetHandle.style.margin = '0';
  filterSheetHandle.style.padding = '0';
  filterSheetHandle.style.border = '0';
  filterSheetHandle.style.background = 'transparent';
  filterSheetHandle.style.touchAction = 'none';
  filterSheetHandle.style.cursor = 'grab';
  const filterSheetTitle = doc.createElement('h2');
  filterSheetTitle.className = 'lightink-library-groups-sheet-title';
  filterSheetTitle.id = 'lightink-library-filter-sheet-title';
  filterSheetDialog.setAttribute('aria-labelledby', filterSheetTitle.id);
  const filterPanel = doc.createElement('nav');
  filterPanel.className = 'lightink-library-groups-sheet-list';
  filterPanel.dataset.libraryShelfFilters = '';
  filterPanel.setAttribute('role', 'radiogroup');
  filterSheetDialog.append(filterSheetHandle, filterSheetTitle, filterPanel);
  filterSheet.append(filterSheetBackdrop, filterSheetDialog);
  const workArea = doc.createElement('div');
  workArea.className = 'lightink-library-workarea';
  const itemList = doc.createElement('div');
  itemList.className = 'lightink-library-items';
  itemList.setAttribute('role', 'listbox');
  itemList.tabIndex = 0;
  const detail = doc.createElement('aside');
  detail.className = 'lightink-library-detail';
  const detailBackdrop = doc.createElement('div');
  detailBackdrop.className = 'lightink-library-detail-backdrop';
  detailBackdrop.setAttribute('aria-hidden', 'true');
  detail.addEventListener('keydown', (event) => {
    if (detail.getAttribute('aria-modal') === 'true') containTabKey(event, detail);
  });
  detail.hidden = true;
  detailBackdrop.hidden = true;
  booksHost.append(shelfHead, activeFiltersHost, shelfControls, batchBar, itemList);
  home.append(continueHost, booksHost);
  workArea.append(home, detail);
  const navBackdrop = doc.createElement('div');
  navBackdrop.className = 'lightink-library-nav-backdrop';
  navBackdrop.setAttribute('aria-hidden', 'true');
  navBackdrop.hidden = true;
  body.append(navPane, content);
  const membershipOverlay = doc.createElement('div');
  membershipOverlay.className = 'lightink-library-membership-overlay';
  membershipOverlay.hidden = true;
  const membershipForm = doc.createElement('form');
  membershipForm.className = 'lightink-library-membership-dialog';
  membershipForm.setAttribute('role', 'dialog');
  membershipForm.setAttribute('aria-modal', 'true');
  membershipForm.setAttribute('aria-labelledby', 'lightink-library-membership-title');
  const membershipHeader = doc.createElement('div');
  membershipHeader.className = 'lightink-library-membership-head';
  const membershipTitle = doc.createElement('h2');
  membershipTitle.id = 'lightink-library-membership-title';
  const membershipDismiss = button(
    doc,
    '',
    'lightink-library-icon-button lightink-library-membership-dismiss',
  );
  membershipDismiss.appendChild(createNavIcon(doc, NAV_ICON_PATHS.close));
  membershipDismiss.addEventListener('click', () => closeMembershipEditor());
  membershipHeader.append(membershipTitle, membershipDismiss);
  const membershipOptions = doc.createElement('div');
  membershipOptions.className = 'lightink-library-membership-options';
  const membershipActions = doc.createElement('div');
  membershipActions.className = 'lightink-library-membership-actions';
  const membershipSave = button(doc, '', 'lightink-library-primary');
  membershipSave.type = 'submit';
  const membershipCancel = button(doc, '');
  membershipActions.append(membershipSave, membershipCancel);
  membershipForm.append(membershipHeader, membershipOptions, membershipActions);
  membershipOverlay.appendChild(membershipForm);
  // 标签编辑页：侧栏、详情和书籍右键共用这一页，不再使用勾选弹层。
  const tagEditor: TagEditor = createTagEditor(doc);
  root.append(
    header,
    body,
    detailBackdrop,
    membershipOverlay,
    tagEditor.element,
    groupOverlay,
    sourceOverlay,
    groupsSheet,
    filterSheet,
  );
  host.appendChild(root);

  // R7：书源管理面板常驻挂载（overlay 由主题层接管到 body），入口点击时打开。
  const bookSourcePanel: BookSourcePanel | null =
    deps.bookSources === undefined
      ? null
      : createBookSourcePanel({
          client: deps.bookSources,
          getLocale: () => deps.getLocale(),
        });
  if (bookSourcePanel !== null) {
    mountLibraryOverlay(bookSourcePanel.element, root);
    bookSourcesButton?.addEventListener('click', () => {
      void bookSourcePanel.show();
    });
  }

  let navRailCollapsed = loadNavCollapsed(deps.themeStorage);
  let navWidthPx = loadNavWidth(deps.themeStorage);
  const importedItemIds = new Set<string>();
  root.dataset.libraryNavCollapsed = navRailCollapsed ? 'true' : 'false';
  let activeSection: LibrarySection = 'shelf';
  let selectedGroup: ShelfGroup = 'all';
  let selectedCustomGroupId: string | null = null;
  let groups: LibraryGroup[] = [];
  let memberships: LibraryGroupMembership[] = [];
  let smartGroups: SmartGroupDefinition[] = [...SMART_GROUP_DEFINITIONS];
  let selectedSmartGroupId: string | null = null;
  let tags: LibraryTag[] = [];
  let tagMemberships: LibraryTagMembership[] = [];
  let selectedTagId: string | null = null;
  let tagListCollapsed = true;
  let tagFilterQuery = '';
  let tagDialogMode:
    | { readonly kind: 'assign'; readonly itemId: string }
    | { readonly kind: 'batch-assign'; readonly itemIds: readonly string[] }
    | { readonly kind: 'create' }
    | { readonly kind: 'rename'; readonly tagId: string }
    | { readonly kind: 'delete'; readonly tagId: string }
    | null = null;
  const expandedGroupIds = new Set<string>();
  let groupEditorMode:
    | { readonly kind: 'create'; readonly parentId?: string }
    | { readonly kind: 'rename'; readonly groupId: string }
    | null = null;
  let membershipItemId: string | null = null;
  let membershipBatchItemIds: readonly string[] | null = null;
  const initialShelfState = loadShelfViewState(deps.themeStorage);
  let savedFilters = loadSavedFilters(deps.themeStorage);
  let appliedFilter: SavedFilter | null = null;
  let closeSavedEditor: (() => void) | null = null;
  let shelfSortKey: ShelfSortKey = initialShelfState.sortKey;
  let shelfSortDir: ShelfSortDirection = initialShelfState.sortDir;
  let shelfViewMode: ShelfViewMode = initialShelfState.viewMode;
  let multiSelectActive = false;
  let selectedIds = new Set<string>();
  let selectionAnchorId: string | null = null;
  let batchBusy = false;
  let retryOffline: { ids: Set<string>; pinned: boolean } | null = null;
  let detailEditingItemId: string | null = null;
  let detailEditDraft: { title: string; authors: string; series: string } | null = null;
  let detailEditError = '';
  let detailEditSaving = false;
  let pendingAddItemId: string | null = null;
  let ignoreGroupBackdrop = false;
  let ignoreSourceBackdrop = false;
  let sources: CatalogSource[] = [];
  let selectedSourceId: string | null = null;
  let catalogRoot: CatalogTreeNode | null = null;
  let selectedCatalogKey = '';
  let editingSourceId: string | null = null;
  let editingSourceKind: CatalogSourceKind = 'opds';
  let selected: DisplayItem | null = null;
  let items: DisplayItem[] = [];
  let shelfItems: DisplayItem[] = [];
  let feed: OpdsFeed | null = null;
  let currentUrl: string | undefined;
  let lastAction: (() => Promise<void>) | null = null;
  let requestGeneration = 0;
  /** 已提交的书架搜索词。组字期间不用输入框里的临时文本。 */
  let shelfSearchQuery = '';
  /** 与 requestGeneration 相等时，书架搜索仍在等 listItems。 */
  let shelfSearchEpoch = 0;
  let catalogSearchTimer: ReturnType<typeof setTimeout> | null = null;
  let catalogComposing = false;
  /** OPDS directory to restore when the search field is cleared. WebDAV does not use this. */
  let catalogSearchSnapshot: { url: string | undefined; catalogKey: string } | null = null;
  let catalogSearchAbort: AbortController | null = null;
  let catalogLoadingMore = false;
  /** Invalidates in-flight `rel=next` fetches when search/browse replaces the feed. */
  let catalogFeedEpoch = 0;
  /** Epoch of the load-more request that currently owns `catalogLoadingMore`. */
  let catalogLoadEpoch = 0;
  /** Bumped on every load-more start so a stale `finally` cannot drop a newer lock. */
  let catalogLoadSeq = 0;
  let catalogAwaitingSearch = false;
  let catalogStreamPages = 0;
  let catalogMoreRelease: (() => void) | null = null;
  const catalogBusy = createSearchBusyReveal(() => {
    if (!catalogActive()) return;
    if (!catalogHasPaintedContent()) {
      setStatus(labels().searching);
      itemList.replaceChildren();
      return;
    }
    const more = itemList.querySelector<HTMLButtonElement>('.lightink-library-catalog-more');
    if (more !== null) {
      more.disabled = true;
      more.textContent = labels().searching;
    }
  });
  const activeOperations = new Set<AbortController>();
  // 整本翻译进度订阅：状态变化重绘详情（进度条/入口续译态）。取消订阅挂在
  // 视图销毁（与其它清理同一收口）。
  const unsubscribeBookTranslation = deps.bookTranslation?.subscribe(() => {
    if (selected !== null) {
      renderDetail();
    }
  });
  // AI 配置态（R3）：整本翻译入口恒显于支持的本地书，未配置时带「需先配置」
  // 徽标并打开配置向导；配置完成后同一入口直接走既有翻译编排。Manage/向导保存
  // 后经事件即时刷新，无需重载。
  let aiConfigured = false;
  const refreshAiConfigured = (): void => {
    void invokeAiGetConfig()
      .then((status) => {
        aiConfigured = status.configured;
      })
      .catch(() => {
        aiConfigured = false;
      });
  };
  refreshAiConfigured();
  const onAiConfiguredEvent = (event: Event): void => {
    const configured = (event as CustomEvent<{ configured?: boolean }>).detail?.configured;
    if (typeof configured === 'boolean') {
      aiConfigured = configured;
    }
    refreshAiConfigured();
    if (selected !== null) {
      renderDetail();
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener(READER_AI_CONFIGURED_EVENT, onAiConfiguredEvent);
  }

  // ── R1：首次运行引导（ADR-2；标记设备本地，不进 SyncableStorage）────
  let onboardingGuide: OnboardingGuideHandle | null = null;
  // 存储读写异常时按未引导处理，但会话内最多自动弹一次。
  let onboardingAutoShown = false;

  const onboardingGuideLabels = (): OnboardingGuideLabels => {
    const l = labels();
    return {
      title: l.onboardingTitle,
      intro: l.onboardingIntro,
      capabilitiesTitle: l.onboardingCapabilitiesTitle,
      capabilityImport: l.onboardingCapabilityImport,
      capabilitySources: l.onboardingCapabilitySources,
      capabilityEdit: l.onboardingCapabilityEdit,
      capabilityRead: l.onboardingCapabilityRead,
      capabilityExport: l.onboardingCapabilityExport,
      capabilityStealth: l.onboardingCapabilityStealth,
      importAction: l.importLocal,
      addSourceAction: l.onboardingAddSource,
      skip: l.onboardingSkip,
      start: l.onboardingStart,
    };
  };

  function openOnboardingGuideDialog(): void {
    onboardingGuide?.destroy();
    onboardingGuide = openOnboardingGuide(doc, {
      labels: onboardingGuideLabels,
      themeHost: root,
      onStartWriting: doc.documentElement.hasAttribute('data-android') ? undefined : deps.onEnterEditor,
      onImport: () => {
        void importLocalBook();
      },
      onAddSource: () => {
        void showSourcesList().then(() => openSourceForm());
      },
    });
  }

  /** 首次书架渲染且标记缺失时弹引导；存储异常经会话标记兜底不重复弹。 */
  function maybeAutoOpenOnboardingGuide(): void {
    if (onboardingAutoShown) return;
    onboardingAutoShown = true;
    if (readOnboardingDone(doc.defaultView)) return;
    openOnboardingGuideDialog();
  }

  const trail: Array<{ title: string; url?: string }> = [];
  let groupListCollapsed = true;
  let smartGroupListCollapsed = true;
  const smartTypeCollapsed: Record<SmartGroupTypeId, boolean> = {
    fixed: false,
    format: true,
    author: true,
    series: true,
  };
  let sourceListCollapsed = true;
  let groupFilterQuery = '';
  let smartGroupFilterQuery = '';
  let sourceFilterQuery = '';

  const desktopOnlyCollapsed = (collapsed: boolean): boolean =>
    !isMobileLibraryChrome() && collapsed;

  function setNavSectionCollapsed(
    toggle: HTMLButtonElement,
    list: HTMLElement,
    collapsed: boolean,
    sectionLabel: string,
  ): void {
    list.hidden = collapsed;
    if (!list.id && toggle.dataset.navToggle) {
      list.id = `lightink-library-${toggle.dataset.navToggle}-contents`;
    }
    if (list.id) toggle.setAttribute('aria-controls', list.id);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle
      .closest('.lightink-library-pane-heading, .lightink-library-smart-type-heading')
      ?.classList.toggle('is-collapsed', collapsed);
    const action = collapsed ? labels().expand : labels().collapse;
    toggle.title = `${action}: ${sectionLabel}`;
    toggle.setAttribute('aria-label', `${action}: ${sectionLabel}`);
  }

  const labels = (): Labels => LABELS[deps.getLocale()];

  /**
   * R4：失败通知的主文案一律本地化（离线/域兜底），原始错误只作为
   * `detail` 交给宿主的 toast「技术详情」展开，不再裸奔为首屏文案。
   */
  function notifyError(error: unknown, fallback?: string): void {
    const raw = errorMessageOf(error);
    const offlineLike = raw === '' || isTransportError(raw);
    const title = offlineLike ? (fallback ?? labels().offline) : labels().operationFailed;
    deps.notify(title, 'error', raw === '' ? undefined : raw);
  }

  function libraryViewportIsNarrow(): boolean {
    const view = doc.defaultView;
    if (view === null || typeof view.matchMedia !== 'function') return true;
    try {
      return view.matchMedia('(max-width: 760px)').matches;
    } catch {
      return true;
    }
  }

  const platformUsesTouchChrome = (): boolean => {
    const rootEl = doc.documentElement;
    return rootEl.hasAttribute('data-android') || rootEl.hasAttribute('data-touch-primary');
  };

  const isMobileLibraryChrome = (): boolean =>
    platformUsesTouchChrome() && libraryViewportIsNarrow();

  const tabbarLabels = (): LibraryTabbarLabels => ({
    navigation: labels().tabNavigation,
    shelf: labels().tabShelf,
    sources: labels().tabSources,
    manage: labels().manage,
  });

  function rememberImportedItems(list: readonly LibraryItem[]): void {
    importedItemIds.clear();
    for (const item of list) importedItemIds.add(item.id);
  }

  function canRemoveFromLibrary(display: DisplayItem): boolean {
    if (display.entry?.kind === 'navigation') return false;
    return isLocalItem(display.item) || importedItemIds.has(display.item.id);
  }

  function navWidthBounds(): { min: number; max: number } {
    const styles = doc.defaultView?.getComputedStyle(root);
    const tokenMin = Number.parseFloat(styles?.getPropertyValue('--lightink-library-nav-min') ?? '');
    const min = Number.isFinite(tokenMin) && tokenMin > 0 ? tokenMin : 168;
    const available = body.getBoundingClientRect().width;
    const reserved =
      Number.isFinite(available) && available > 0
        ? Math.max(min, available - LIBRARY_NAV_CONTENT_RESERVE)
        : LIBRARY_NAV_WIDTH_MAX;
    return { min, max: Math.min(LIBRARY_NAV_WIDTH_MAX, reserved) };
  }

  function applyNavWidth(width: number | null): void {
    if (navRailCollapsed || width === null) {
      root.style.removeProperty('--lightink-library-nav-width');
      return;
    }
    const { min, max } = navWidthBounds();
    const next = Math.min(max, Math.max(min, Math.round(width)));
    navWidthPx = next;
    root.style.setProperty('--lightink-library-nav-width', `${next}px`);
  }

  const isNarrowDesktopViewport = (): boolean => {
    if (platformUsesTouchChrome()) return false;
    const view = doc.defaultView;
    if (view === null || typeof view.matchMedia !== 'function') return false;
    try {
      return view.matchMedia('(max-width: 720px)').matches;
    } catch {
      return false;
    }
  };

  if (!platformUsesTouchChrome()) body.append(navBackdrop);
  let wideNavCollapsedPref = navRailCollapsed;
  let lastNarrowDesktop = isNarrowDesktopViewport();
  let lastMobileLayout = isMobileLibraryChrome();

  const setNavRailCollapsed = (collapsed: boolean, persist = true): void => {
    navRailCollapsed = collapsed;
    root.dataset.libraryNavCollapsed = collapsed ? 'true' : 'false';
    navCollapse.setAttribute('aria-expanded', String(!collapsed));
    const label = collapsed ? labels().expandNav : labels().collapseNav;
    navCollapse.title = label;
    navCollapse.setAttribute('aria-label', label);
    navResize.hidden = collapsed;
    const drawer = isNarrowDesktopViewport() && !collapsed && activeSection !== 'manage';
    navBackdrop.hidden = !drawer;
    content.inert = drawer;
    applyNavWidth(collapsed ? null : navWidthPx);
    if (persist) {
      wideNavCollapsedPref = collapsed;
      saveNavCollapsed(deps.themeStorage, collapsed);
    }
  };
  setNavRailCollapsed(lastNarrowDesktop ? true : navRailCollapsed, false);
  // 底部 Tab 栏仅移动 chrome 挂载；≤760px 断点由 CSS 控制可见性，
  // 宽视口（含触屏桌面）只见桌面导航栏。
  const tabbar = platformUsesTouchChrome()
    ? createLibraryTabbar(doc, {
        labels: tabbarLabels(),
        onSelect: (tab) => void activateMobileTab(tab),
      })
    : null;
  if (tabbar !== null) root.appendChild(tabbar.element);
  // Keep the detail sheet's focus boundary independent of nested tag/group
  // dialogs, which temporarily disable the entire header and body.
  const detailBackground = [brand, headerMain, navPane, navigation, status, shelfToolbar, home, itemList];
  if (tabbar !== null) detailBackground.push(tabbar.element);
  const onLibraryViewportResize = (): void => {
    const narrowNow = isNarrowDesktopViewport();
    if (narrowNow !== lastNarrowDesktop) {
      lastNarrowDesktop = narrowNow;
      setNavRailCollapsed(narrowNow ? true : wideNavCollapsedPref, false);
    }
    if (root.hidden) return;
    syncSearchPlaceholder();
    syncDetailLayout();
    // Reparent controls only when switching to or from the mobile tab bar.
    // Ordinary resizing (including opening a touch keyboard) must preserve
    // selection, focus, scroll position and any unsaved metadata edits.
    if (lastMobileLayout === isMobileLibraryChrome()) return;
    const focused = doc.activeElement;
    syncPageChrome({ keepDetail: true });
    renderItems();
    if (focused instanceof HTMLElement && detail.contains(focused)) {
      focused.focus({ preventScroll: true });
    }
  };
  doc.defaultView?.addEventListener('resize', onLibraryViewportResize);
  // A user-resized library sidebar also changes the space available to the book.
  const detailResize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(syncDetailLayout);
  detailResize?.observe(workArea);
  // 管理页：分组设置页 DOM 与缓存上限弹层由 library-manage 拥有；view 只提供
  // deps 适配（导入后回书架）与挂载点（syncPageChrome 的 manage 分支）。
  const manageLabels = (): LibraryManageLabels => {
    const l = labels();
    const locale = deps.getLocale();
    return {
      appearance: l.appearance,
      libraryTheme: l.libraryTheme,
      libraryThemeHint: l.libraryThemeHint,
      readingGroup: l.readingGroup,
      readerPrefsHint: l.readerPrefsHint,
      showProgressBar: l.showProgressBar,
      pageTurnStyle: l.pageTurnStyle,
      pageTurnStyleAuto: l.pageTurnStyleAuto,
      pageTurnStyleSlide: l.pageTurnStyleSlide,
      pageTurnStyleFade: l.pageTurnStyleFade,
      pageTurnStyleCurl: l.pageTurnStyleCurl,
      pageTurnStyleNone: l.pageTurnStyleNone,
      aiGroup: translate(locale, 'reader.ai.group'),
      aiHint: translate(locale, 'reader.ai.hint'),
      aiEndpointKind: translate(locale, 'reader.ai.endpointKind'),
      aiEndpointOpenaiResponses: translate(locale, 'reader.ai.endpoint.openai-responses'),
      aiEndpointOpenaiChat: translate(locale, 'reader.ai.endpoint.openai-chat'),
      aiEndpointClaudeMessages: translate(locale, 'reader.ai.endpoint.claude-messages'),
      aiBaseUrl: translate(locale, 'reader.ai.baseUrl'),
      aiModel: translate(locale, 'reader.ai.model'),
      aiKey: translate(locale, 'reader.ai.key'),
      aiKeyClear: translate(locale, 'reader.ai.keyClear'),
      aiKeyShow: translate(locale, 'reader.ai.keyShow'),
      aiKeyHide: translate(locale, 'reader.ai.keyHide'),
      aiKeySavedPlaceholder: translate(locale, 'reader.ai.keySavedPlaceholder'),
      aiAllowHttp: translate(locale, 'reader.ai.allowHttp'),
      aiTargetLang: translate(locale, 'reader.ai.targetLang'),
      aiTargetLangAuto: translate(locale, 'reader.ai.targetLang.auto'),
      aiLangZhCN: translate(locale, 'reader.ai.lang.zh-CN'),
      aiLangEn: translate(locale, 'reader.ai.lang.en'),
      aiLangJa: translate(locale, 'reader.ai.lang.ja'),
      aiLangKo: translate(locale, 'reader.ai.lang.ko'),
      aiLangFr: translate(locale, 'reader.ai.lang.fr'),
      aiLangDe: translate(locale, 'reader.ai.lang.de'),
      aiLangEs: translate(locale, 'reader.ai.lang.es'),
      aiLangRu: translate(locale, 'reader.ai.lang.ru'),
      aiSave: translate(locale, 'reader.ai.save'),
      aiTest: translate(locale, 'reader.ai.test'),
      aiTesting: translate(locale, 'reader.ai.testing'),
      aiTestOk: translate(locale, 'reader.ai.testOk'),
      aiConfigured: translate(locale, 'reader.ai.configured'),
      aiUnconfigured: translate(locale, 'reader.ai.unconfigured'),
      aiUnconfiguredGaps: translate(locale, 'reader.ai.unconfiguredGaps'),
      aiSaved: translate(locale, 'reader.ai.saved'),
      aiKeyCleared: translate(locale, 'reader.ai.keyCleared'),
      aiErrorHttpNotAllowed: translate(locale, 'reader.ai.error.httpNotAllowed'),
      aiErrorUrlInvalid: translate(locale, 'reader.ai.error.urlInvalid'),
      aiErrorConfigInvalid: translate(locale, 'reader.ai.error.configInvalid'),
      aiErrorStorage: translate(locale, 'reader.ai.error.storage'),
      aiErrorKeyInvalid: translate(locale, 'reader.ai.error.keyInvalid'),
      aiErrorModelNotFound: translate(locale, 'reader.ai.error.modelNotFound'),
      aiErrorQuota: translate(locale, 'reader.ai.error.quota'),
      aiErrorUnconfigured: translate(locale, 'reader.ai.error.unconfigured'),
      aiErrorTimeout: translate(locale, 'reader.ai.error.timeout'),
      aiErrorNetwork: translate(locale, 'reader.ai.error.network'),
      aiErrorKeyStore: translate(locale, 'reader.ai.error.keyStore'),
      aiErrorTooLarge: translate(locale, 'reader.ai.error.tooLarge'),
      aiErrorFailed: translate(locale, 'reader.ai.error.failed'),
      storageGroup: l.storageGroup,
      clearCache: l.clearCache,
      cacheUsage: l.cacheUsage,
      cacheLimit: l.cacheLimit,
      changeCacheLimit: l.changeCacheLimit,
      apply: l.apply,
      cancel: l.cancel,
      syncGroup: l.syncGroup,
      webdavSync: l.webdavSync,
      otherGroup: l.otherGroup,
      importLocal: l.importLocal,
      markdownEditor: l.markdownEditor,
    };
  };

  let emptyFailure = '';

  async function importLocalBook(): Promise<void> {
    try {
      const item = await deps.onImportLocal();
      if (item !== null) {
        emptyFailure = '';
        deps.onLocalChange?.();
        await showMyBooks();
      }
    } catch (error) {
      if (items.length === 0) {
        emptyFailure = errorText(error, labels().offline);
        renderItems();
        return;
      }
      notifyError(error);
    }
  }

  const manage = createLibraryManage(doc, {
    labels: manageLabels,
    themeLabel: (id) => libraryThemeLabel(labels(), id),
    themeRoot: root,
    themeStorage: deps.themeStorage,
    readerPrefsStorage: deps.readerPrefsStorage,
    library: deps.library,
    notify: deps.notify,
    formatError: (error) => errorText(error, labels().offline),
    onImport: importLocalBook,
    onOpenSyncPanel: deps.onOpenSyncPanel,
    onEnterEditor: deps.onEnterEditor,
    conceal: deps.concealManage,
    isAndroid: deps.isAndroid,
    onBack: () => {
      if (deps.onSettingsBack !== undefined) {
        deps.onSettingsBack();
      } else {
        void showMyBooks();
      }
    },
    general: deps.settingsGeneral,
    appearance: deps.settingsAppearance,
    editor: deps.settingsEditor,
    updates: deps.settingsUpdates,
  });
  const selectedSource = (): CatalogSource | undefined =>
    sources.find((source) => source.id === selectedSourceId);
  const catalogItemKind = (): LibraryItem['sourceKind'] =>
    selectedSource()?.kind === 'webdav' ? 'webdav' : 'opds';
  const catalogActive = (): boolean => activeSection === 'sources' && selectedSourceId !== null;

  function resetCatalogTree(): void {
    catalogRoot = null;
    selectedCatalogKey = '';
  }

  function ensureCatalogRoot(source: CatalogSource): CatalogTreeNode {
    if (catalogRoot !== null && catalogRoot.key === '') return catalogRoot;
    catalogRoot = {
      key: '',
      title: source.title,
      url: undefined,
      children: [],
      publications: [],
      loaded: false,
      expanded: true,
    };
    return catalogRoot;
  }

  function findCatalogNode(
    key: string,
    node: CatalogTreeNode | null = catalogRoot,
  ): CatalogTreeNode | null {
    if (node === null) return null;
    if (node.key === key) return node;
    for (const child of node.children) {
      const found = findCatalogNode(key, child);
      if (found !== null) return found;
    }
    return null;
  }

  function catalogPathToSelection(): CatalogTreeNode[] {
    const path: CatalogTreeNode[] = [];
    const walk = (node: CatalogTreeNode, acc: CatalogTreeNode[]): boolean => {
      acc.push(node);
      if (node.key === selectedCatalogKey) {
        path.push(...acc);
        return true;
      }
      for (const child of node.children) {
        if (walk(child, acc)) return true;
      }
      acc.pop();
      return false;
    };
    if (catalogRoot !== null) walk(catalogRoot, []);
    return path;
  }

  function syncCatalogTrail(): void {
    const path = catalogPathToSelection();
    trail.splice(
      0,
      trail.length,
      ...path.slice(1).map((node) => ({ title: node.title, url: node.url })),
    );
  }

  function mergeCatalogChildren(
    node: CatalogTreeNode,
    navigations: readonly DisplayItem[],
  ): CatalogTreeNode[] {
    const previous = new Map(node.children.map((child) => [child.key, child]));
    return navigations.map((display) => {
      const url = display.entry?.navigationUrl;
      const key = catalogNodeKey(url);
      const existing = previous.get(key);
      if (existing !== undefined) {
        existing.title = displayBookTitle(display.item);
        return existing;
      }
      return {
        key,
        title: displayBookTitle(display.item),
        url,
        children: [],
        publications: [],
        loaded: false,
        expanded: false,
      };
    });
  }

  function applyCatalogFeed(
    sourceId: string,
    loaded: OpdsFeed,
    url?: string,
    options?: { readonly append?: boolean },
  ): void {
    feed = loaded;
    const append = options?.append === true;
    const itemKind = catalogItemKind();
    const publications = publicationsFromFeed(sourceId, loaded, itemKind);
    const source = selectedSource();
    if (source !== undefined) ensureCatalogRoot(source);
    // Append uses the folder being viewed (`currentUrl`), not the next-page URL,
    // so later pages stay on the same tree node. Search feeds have their own
    // sourceUrl and miss the tree, which keeps browse publications intact.
    const node = findCatalogNode(catalogNodeKey(append ? currentUrl : url));
    if (node !== null) {
      node.publications = append
        ? mergeDisplayItems(node.publications, publications)
        : publications;
      node.loaded = true;
      node.expanded = true;
      node.children = mergeCatalogChildren(
        node,
        navigationFromFeed(sourceId, loaded, itemKind),
      );
      if (!append) {
        selectedCatalogKey = node.key;
        syncCatalogTrail();
      }
    }
    items = append ? mergeDisplayItems(items, publications) : publications;
    if (!append) {
      currentUrl = url ?? currentUrl;
      selected = null;
    }
  }

  function mergeDisplayItems(
    existing: readonly DisplayItem[],
    incoming: readonly DisplayItem[],
  ): DisplayItem[] {
    const seen = new Set(existing.map((display) => display.item.id));
    const merged = [...existing];
    for (const display of incoming) {
      if (seen.has(display.item.id)) continue;
      seen.add(display.item.id);
      merged.push(display);
    }
    return merged;
  }

  function catalogHasPaintedContent(): boolean {
    return catalogRoot?.loaded === true || (catalogActive() && items.length > 0);
  }

  function smartGroupName(group: SmartGroupDefinition): string {
    const l = labels();
    if (group.rule.type === 'author') return l.authorGroup.replace('{name}', group.rule.value);
    if (group.rule.type === 'series') return l.seriesGroup.replace('{name}', group.rule.value);
    const keyed = (l as unknown as Record<string, string>)[group.nameKey];
    return keyed ?? group.nameKey;
  }

  function smartGroupSourceItems(): readonly DisplayItem[] {
    // 书架已加载且非空时，分组是否存在、选中是否有效只看完整书架，不用搜索子集或目录 items。
    if (shelfItems.length > 0) return shelfItems;
    return items;
  }

  function refreshSmartGroups(): void {
    const pool = smartGroupSourceItems();
    const persisted = groups
      .map(smartGroupFromRecord)
      .filter((group): group is SmartGroupDefinition => group !== null);
    const definitions = [
      ...SMART_GROUP_DEFINITIONS,
      ...dynamicAuthorAndSeriesGroups(pool.map((display) => display.item)),
      ...dynamicSourceAndFormatGroups(pool.map((display) => display.item)),
    ];
    const seen = new Set<string>();
    smartGroups = [...definitions, ...persisted].filter((group) => {
      if (isPerSourceSmartGroup(group)) return false;
      if (seen.has(group.id)) return false;
      seen.add(group.id);
      return true;
    });
    // 与书库快捷过滤重复的内置组不在智能分组中重复出现；同规则（如静态 EPUB 与动态
    // format:epub）只保留先出现的一个。
    const seenRules = new Set<string>();
    smartGroups = smartGroups.filter((group) => {
      if (SHELF_FILTER_SMART_IDS.has(group.id)) return false;
      const ruleKey = `${group.rule.type}:${group.rule.value}`;
      if (seenRules.has(ruleKey)) return false;
      seenRules.add(ruleKey);
      return true;
    });
    // 空组不显示。完整书架已加载时，搜索子集和目录 items 都不能清掉仍有书的智能分组；
    // 书目尚未加载时不改分组和选中态。
    if (pool.length > 0) {
      smartGroups = smartGroups.filter((group) =>
        pool.some((display) => smartGroupMatches(display.item, group.rule, progressFor(display))),
      );
    }
    smartGroups.sort(
      (left, right) => left.sortOrder - right.sortOrder || left.id.localeCompare(right.id),
    );
    if (
      pool.length > 0 &&
      selectedSmartGroupId !== null &&
      selectedSmartGroupId !== appliedFilter?.smartId &&
      !smartGroups.some((group) => group.id === selectedSmartGroupId)
    ) {
      selectedSmartGroupId = null;
      selectedGroup = 'all';
    }
  }

  function forgetMissingCustomGroup(): void {
    if (selectedCustomGroupId === null || selectedCustomGroupId === appliedFilter?.customId) return;
    if (groups.some((group) => group.id === selectedCustomGroupId)) return;
    selectedCustomGroupId = null;
    selectedGroup = 'all';
    closeGroupsSheet();
  }

  function tagById(tagId: string): LibraryTag | undefined {
    return tags.find((tag) => tag.id === tagId);
  }

  /** 按标签名的当前排序投影一本书的标签；无关系时为空数组。 */
  function tagsForItem(itemId: string): LibraryTag[] {
    const assigned = new Set(
      tagMemberships.filter((entry) => entry.itemId === itemId).map((entry) => entry.tagId),
    );
    return tags.filter((tag) => assigned.has(tag.id));
  }

  function matchesTag(display: DisplayItem): boolean {
    if (selectedTagId === null) return true;
    return tagMemberships.some(
      (entry) => entry.tagId === selectedTagId && entry.itemId === display.item.id,
    );
  }

  function tagBookCount(tagId: string): number {
    const shelfIds = new Set(items.map((display) => display.item.id));
    return tagMemberships.filter(
      (entry) => entry.tagId === tagId && shelfIds.has(entry.itemId),
    ).length;
  }

  function compareTagName(left: LibraryTag, right: LibraryTag): number {
    return left.name.localeCompare(right.name, undefined, { sensitivity: 'base' });
  }

  function tagsRankedByBooks(): Array<{ tag: LibraryTag; count: number }> {
    return tags
      .map((tag) => ({ tag, count: tagBookCount(tag.id) }))
      .filter((entry) => entry.count > 0)
      .sort((left, right) => right.count - left.count || compareTagName(left.tag, right.tag));
  }

  function tagPreview(): Array<{ tag: LibraryTag; count: number }> {
    return tagsRankedByBooks().slice(0, HOME_SMART_GROUP_LIMIT);
  }

  function forgetMissingTag(): void {
    if (selectedTagId === null || selectedTagId === appliedFilter?.tagId) return;
    if (tags.some((tag) => tag.id === selectedTagId)) return;
    selectedTagId = null;
  }

  function mergeTag(tag: LibraryTag): void {
    tags = [...tags.filter((candidate) => candidate.id !== tag.id), tag].sort((left, right) =>
      left.name.localeCompare(right.name, undefined, { sensitivity: 'base' }),
    );
  }

  /** 点选标签过滤书墙：再点同一标签取消；与分组筛选叠加（AND）。 */
  function applyTagFilter(tagId: string): void {
    resetMultiSelect();
    selectedTagId = selectedTagId !== tagId ? tagId : null;
    closeFilterSheet();
    closeGroupsSheet();
    void activateShelf();
  }

  function refreshTagSurfaces(): void {
    renderGroups();
    renderItems();
    renderDetail();
  }

  // Portaled forms live outside the library's keyboard scope. Keep track of
  // the actual opener, including a button in book details or the batch bar.
  const formOrigins = new Map<HTMLElement, HTMLElement | null>();
  function rememberFormOrigin(overlay: HTMLElement): void {
    if (formOrigins.has(overlay)) return;
    const active = doc.activeElement;
    formOrigins.set(overlay, active instanceof HTMLElement && active !== doc.body ? active : null);
  }

  function restoreFormOrigin(overlay: HTMLElement, fallback?: HTMLElement): void {
    if (!formOrigins.has(overlay)) return;
    const target = formOrigins.get(overlay);
    formOrigins.delete(overlay);
    if (target?.isConnected && !target.closest('[hidden], [inert]')) {
      target.focus({ preventScroll: true });
      return;
    }
    const close = detail.querySelector<HTMLButtonElement>('.lightink-library-detail-close');
    (!detail.hidden && close ? close : fallback)?.focus({ preventScroll: true });
  }

  function closeTagDialog(): void {
    tagDialogMode = null;
    tagEditor.close();
    header.removeAttribute('inert');
    body.removeAttribute('inert');
    restoreFormOrigin(tagEditor.element, addTagButton);
  }

  function checkedTagIds(): Set<string> {
    return new Set(tagEditor.checkedTagIds());
  }

  function renderTagOptions(checked: ReadonlySet<string>): void {
    tagEditor.setOptions(tags, checked, labels().noTags);
  }

  function batchTagStates(itemIds: readonly string[]): {
    readonly common: Set<string>;
    readonly partial: Set<string>;
  } {
    const common = new Set<string>();
    const partial = new Set<string>();
    if (itemIds.length === 0) return { common, partial };
    for (const tag of tags) {
      let hits = 0;
      for (const itemId of itemIds) {
        if (tagMemberships.some((entry) => entry.itemId === itemId && entry.tagId === tag.id)) {
          hits += 1;
        }
      }
      if (hits === itemIds.length) common.add(tag.id);
      else if (hits > 0) partial.add(tag.id);
    }
    return { common, partial };
  }

  function applyBatchTagMixedMarks(partial: ReadonlySet<string>): void {
    for (const checkbox of tagEditor.form.querySelectorAll<HTMLInputElement>(
      'input[name="tag"]',
    )) {
      if (partial.has(checkbox.value)) {
        checkbox.indeterminate = true;
        checkbox.dataset.mixed = 'true';
      } else {
        checkbox.indeterminate = false;
        checkbox.dataset.mixed = 'false';
      }
    }
  }

  function openTagDialog(mode: NonNullable<typeof tagDialogMode>): void {
    rememberFormOrigin(tagEditor.element);
    tagDialogMode = mode;
    const l = labels();
    const batchStates =
      mode.kind === 'batch-assign' ? batchTagStates(mode.itemIds) : null;
    const assigned =
      mode.kind === 'assign'
        ? new Set(
            tagMemberships
              .filter((entry) => entry.itemId === mode.itemId)
              .map((entry) => entry.tagId),
          )
        : batchStates !== null
          ? batchStates.common
          : new Set<string>();
    if (mode.kind === 'assign' || mode.kind === 'batch-assign') {
      const titleText =
        mode.kind === 'batch-assign'
          ? l.batchTagsTitle.replace('{count}', String(mode.itemIds.length))
          : (() => {
              const display = items.find((candidate) => candidate.item.id === mode.itemId);
              const title = display === undefined ? '' : `: ${displayBookTitle(display.item)}`;
              return `${l.manageTags}${title}`;
            })();
      tagEditor.open({
        title: titleText,
        message: '',
        showMessage: false,
        showName: false,
        nameLabel: l.tagName,
        name: '',
        nameRequired: false,
        showOptions: true,
        tags,
        checked: assigned,
        emptyLabel: l.noTags,
        showCreate: deps.library.createTag !== undefined,
        createPlaceholder: l.newTag,
        searchPlaceholder: l.filterTags,
        createLabel: l.newTag,
        showDelete: false,
        deleteLabel: l.deleteTag,
        showSave: deps.library.setItemTags !== undefined,
        saveLabel: l.saveTags,
        cancelLabel: l.cancel,
        focus: 'assign',
      });
      if (batchStates !== null) {
        applyBatchTagMixedMarks(batchStates.partial);
      }
    } else if (mode.kind === 'create') {
      tagEditor.open({
        title: l.newTag,
        message: '',
        showMessage: false,
        showName: true,
        nameLabel: l.tagName,
        name: '',
        nameRequired: true,
        showOptions: false,
        tags: [],
        checked: assigned,
        emptyLabel: l.noTags,
        showCreate: false,
        createPlaceholder: '',
        createLabel: '',
        showDelete: false,
        deleteLabel: l.deleteTag,
        showSave: true,
        saveLabel: l.newTag,
        cancelLabel: l.cancel,
        focus: 'name',
      });
    } else if (mode.kind === 'rename') {
      tagEditor.open({
        title: l.renameTag,
        message: '',
        showMessage: false,
        showName: true,
        nameLabel: l.tagName,
        name: tagById(mode.tagId)?.name ?? '',
        nameRequired: true,
        showOptions: false,
        tags: [],
        checked: assigned,
        emptyLabel: l.noTags,
        showCreate: false,
        createPlaceholder: '',
        createLabel: '',
        showDelete: false,
        deleteLabel: l.deleteTag,
        showSave: true,
        saveLabel: l.save,
        cancelLabel: l.cancel,
        focus: 'name',
      });
    } else {
      const name = tagById(mode.tagId)?.name ?? '';
      tagEditor.open({
        title: l.deleteTag,
        message: l.deleteTagConfirm.replace('{name}', name),
        showMessage: true,
        showName: false,
        nameLabel: l.tagName,
        name: '',
        nameRequired: false,
        showOptions: false,
        tags: [],
        checked: assigned,
        emptyLabel: l.noTags,
        showCreate: false,
        createPlaceholder: '',
        createLabel: '',
        showDelete: true,
        deleteLabel: l.deleteTag,
        showSave: false,
        saveLabel: '',
        cancelLabel: l.cancel,
        focus: 'delete',
      });
    }
    mountLibraryOverlay(tagEditor.element, root);
    header.setAttribute('inert', '');
    body.setAttribute('inert', '');
    tagEditor.focusField(
      mode.kind === 'assign' || mode.kind === 'batch-assign'
        ? 'assign'
        : mode.kind === 'delete'
          ? 'delete'
          : 'name',
    );
  }

  async function createTagFromDialog(): Promise<void> {
    const name = tagEditor.createDraft().trim();
    if (deps.library.createTag === undefined) return;
    if (name === '') {
      deps.notify(labels().tagNameInvalid, 'error');
      return;
    }
    try {
      const mixedBefore = new Set(
        Array.from(
          tagEditor.form.querySelectorAll<HTMLInputElement>(
            'input[name="tag"][data-mixed="true"]',
          ),
        ).map((input) => input.value),
      );
      const created = await deps.library.createTag(name);
      mergeTag(created);
      const checked = checkedTagIds();
      checked.add(created.id);
      renderTagOptions(checked);
      if (tagDialogMode?.kind === 'batch-assign') {
        applyBatchTagMixedMarks(mixedBefore);
      }
      tagEditor.setCreateDraft('');
      renderGroups();
      renderItems();
      tagEditor.focusField('create');
      deps.onLocalChange?.();
    } catch (error) {
      notifyError(error);
    }
  }

  function deleteTagLocally(tagId: string): void {
    tags = tags.filter((tag) => tag.id !== tagId);
    tagMemberships = tagMemberships.filter((entry) => entry.tagId !== tagId);
    if (selectedTagId === tagId && appliedFilter?.tagId !== tagId) selectedTagId = null;
  }

  async function submitTagDialog(): Promise<void> {
    const mode = tagDialogMode;
    if (mode === null) return;
    if (mode.kind === 'batch-assign') {
      if (deps.library.setItemTags === undefined) {
        closeTagDialog();
        return;
      }
      const addIds = new Set<string>();
      const removeIds = new Set<string>();
      for (const checkbox of tagEditor.form.querySelectorAll<HTMLInputElement>(
        'input[name="tag"]',
      )) {
        if (checkbox.dataset.mixed === 'true') continue;
        if (checkbox.checked) addIds.add(checkbox.value);
        else removeIds.add(checkbox.value);
      }
      const targets = mode.itemIds
        .map((id) => items.find((candidate) => candidate.item.id === id))
        .filter((entry): entry is DisplayItem => entry !== undefined);
      closeTagDialog();
      await runBatchAndReport(labels().batchManageTags, targets, async (display) => {
        const current = new Set(
          tagMemberships
            .filter((entry) => entry.itemId === display.item.id)
            .map((entry) => entry.tagId),
        );
        for (const id of addIds) current.add(id);
        for (const id of removeIds) current.delete(id);
        const nextIds = Array.from(current);
        await deps.library.setItemTags!(display.item.id, nextIds);
        tagMemberships = tagMemberships.filter((entry) => entry.itemId !== display.item.id);
        tagMemberships.push(...nextIds.map((tagId) => ({ tagId, itemId: display.item.id })));
      });
      return;
    }
    if (mode.kind === 'assign') {
      if (deps.library.setItemTags === undefined) {
        closeTagDialog();
        return;
      }
      const itemId = mode.itemId;
      const checked = Array.from(checkedTagIds());
      try {
        await deps.library.setItemTags(itemId, checked);
        tagMemberships = tagMemberships.filter((entry) => entry.itemId !== itemId);
        tagMemberships.push(...checked.map((tagId) => ({ tagId, itemId })));
        closeTagDialog();
        refreshTagSurfaces();
        deps.onLocalChange?.();
      } catch (error) {
        notifyError(error);
      }
      return;
    }
    const name = tagEditor.nameValue().trim();
    if (mode.kind === 'create') {
      if (deps.library.createTag === undefined) return;
      if (name === '') {
        deps.notify(labels().tagNameInvalid, 'error');
        return;
      }
      try {
        const created = await deps.library.createTag(name);
        mergeTag(created);
        closeTagDialog();
        refreshTagSurfaces();
        deps.onLocalChange?.();
      } catch (error) {
        notifyError(error);
      }
      return;
    }
    if (mode.kind === 'rename') {
      if (deps.library.renameTag === undefined) return;
      if (name === '') {
        deps.notify(labels().tagNameInvalid, 'error');
        return;
      }
      try {
        const renamed = await deps.library.renameTag(mode.tagId, name);
        mergeTag(renamed);
        closeTagDialog();
        refreshTagSurfaces();
        deps.onLocalChange?.();
      } catch (error) {
        notifyError(error);
      }
      return;
    }
    if (deps.library.deleteTag === undefined) {
      closeTagDialog();
      return;
    }
    try {
      await deps.library.deleteTag(mode.tagId);
      deleteTagLocally(mode.tagId);
      closeTagDialog();
      refreshTagSurfaces();
      deps.onLocalChange?.();
    } catch (error) {
      notifyError(error);
    }
  }

  async function removeItemTag(itemId: string, tagId: string): Promise<void> {
    if (deps.library.setItemTags === undefined) return;
    const remaining = tagMemberships
      .filter((entry) => entry.itemId === itemId && entry.tagId !== tagId)
      .map((entry) => entry.tagId);
    try {
      await deps.library.setItemTags(itemId, remaining);
      tagMemberships = tagMemberships.filter(
        (entry) => !(entry.itemId === itemId && entry.tagId === tagId),
      );
      refreshTagSurfaces();
      deps.onLocalChange?.();
    } catch (error) {
      notifyError(error);
    }
  }

  function progressFor(display: DisplayItem): LibraryProgress | null {
    const catalogEntry = display.entry !== undefined;
    try {
      const projected = catalogEntry
        ? deps.getProgress?.(display.item, { catalogEntry: true })
        : deps.getProgress?.(display.item);
      if (projected == null || projected.status === 'not-started') {
        return catalogEntry ? null : { status: 'not-started' };
      }
      return projected;
    } catch {
      return catalogEntry ? null : { status: 'not-started' };
    }
  }

  /** A chapter's display title can differ from its position in the spine. */
  function positionLabel(progress: LibraryProgress): string {
    if (progress.status === 'not-started') return '';
    const location = displayLocation(progress);
    if (location?.kind === 'page') {
      return labels().pageProgress.replace('{current}', String(location.current));
    }
    if (progress.unit === 'chapter' && progress.title?.trim()) return progress.title.trim();
    return location?.kind === 'chapter'
      ? labels().chapterProgress.replace('{current}', String(location.current))
      : '';
  }

  function progressLabel(progress: LibraryProgress): string {
    if (progress.status === 'not-started') return labels().notStarted;
    const parts: string[] = [];
    if (progress.status === 'finished') parts.push(labels().finished);
    const position = positionLabel(progress);
    if (position) parts.push(position);
    if (isDisplayablePercent(progress.percent)) {
      parts.push(
        labels().readPercent.replace(
          '{percent}',
          String(Math.min(100, Math.round(progress.percent))),
        ),
      );
    }
    const duration = formatLibraryReadingDuration(libraryProgressReadingMs(progress));
    if (duration !== '') {
      parts.push(duration);
    }
    return parts.length > 0 ? parts.join(' · ') : labels().continueReading;
  }

  /** Compact home labels omit duration and redundant percentages. */
  function homeProgressLabel(progress: LibraryProgress): string {
    if (progress.status === 'not-started') return labels().notStarted;
    const position = positionLabel(progress);
    if (progress.status === 'finished') {
      return [labels().finished, position].filter(Boolean).join(' · ');
    }
    if (position) return position;
    if (isDisplayablePercent(progress.percent)) {
      return labels().readPercent.replace(
        '{percent}',
        String(Math.min(100, Math.round(progress.percent))),
      );
    }
    return labels().continueReading;
  }

  function continueStorage(): ProgressStorage | null {
    if (deps.progressStorage !== undefined) return deps.progressStorage;
    try {
      return typeof localStorage === 'undefined' ? null : localStorage;
    } catch {
      return null;
    }
  }

  function continueFingerprint(display: DisplayItem): string | null {
    const progress = progressFor(display);
    if (progress?.status !== 'in-progress') return null;
    const ratio = Number.isFinite(progress.ratio) ? progress.ratio : 0;
    return `${display.item.id}\t${progress.unit}\t${progress.index}\t${ratio}`;
  }

  function readDismissedContinue(): string | null {
    const storage = continueStorage();
    if (storage === null) return null;
    try {
      const raw = storage.getItem(CONTINUE_DISMISS_KEY);
      return raw === null || raw === '' ? null : raw;
    } catch {
      return null;
    }
  }

  function writeDismissedContinue(fingerprint: string | null): void {
    const storage = continueStorage();
    if (storage === null) return;
    try {
      if (fingerprint === null) storage.removeItem?.(CONTINUE_DISMISS_KEY);
      else storage.setItem(CONTINUE_DISMISS_KEY, fingerprint);
    } catch {
      /* ignore quota / private-mode failures */
    }
  }

  function readLastOpenedItemId(): string | null {
    const storage = continueStorage();
    if (storage === null) return null;
    try {
      const raw = storage.getItem(CONTINUE_LAST_OPENED_KEY);
      return raw === null || raw === '' ? null : raw;
    } catch {
      return null;
    }
  }

  function writeLastOpenedItemId(itemId: string): void {
    const storage = continueStorage();
    if (storage === null) return;
    try {
      storage.setItem(CONTINUE_LAST_OPENED_KEY, itemId);
    } catch {
      /* ignore quota / private-mode failures */
    }
  }

  let dismissedContinue = readDismissedContinue();
  let lastOpenedItemId = readLastOpenedItemId();

  function matchesShelfPreset(display: DisplayItem, group: ShelfGroup): boolean {
    const progress = progressFor(display);
    const kind = classifyLibraryKind(display.item);
    switch (group) {
      case 'all':
        return true;
      case 'in-progress':
        return progress?.status === 'in-progress';
      case 'finished':
        return progress?.status === 'finished';
      case 'unread':
        return progress !== null && progress.status === 'not-started';
      case 'text':
        return kind === 'text';
      case 'comic':
        return kind === 'comic';
    }
  }

  function shelfGroupCount(group: ShelfGroup): number {
    let count = 0;
    for (const display of shelfItems) {
      if (matchesShelfPreset(display, group)) count += 1;
    }
    return count;
  }

  /** 侧栏筛选项：名称与数量分开，数量不挤进名称的可访问文本比较。 */
  function appendFilterCaption(row: HTMLElement, caption: string, count: number): void {
    const name = doc.createElement('span');
    name.className = 'lightink-library-group-label';
    name.textContent = caption;
    const tally = doc.createElement('span');
    tally.className = 'lightink-library-group-count';
    tally.dataset.count = String(count);
    tally.textContent = String(count);
    row.dataset.hasItems = count > 0 ? 'true' : 'false';
    row.append(name, tally);
    row.title = `${caption} · ${count}`;
  }

  function matchesGroup(display: DisplayItem): boolean {
    if (selectedSmartGroupId !== null) {
      const smart = smartGroups.find((group) => group.id === selectedSmartGroupId);
      return smart !== undefined && smartGroupMatches(display.item, smart.rule, progressFor(display));
    }
    if (selectedCustomGroupId !== null) {
      return itemIdsForGroup(groups, memberships, selectedCustomGroupId).has(display.item.id);
    }
    return matchesShelfPreset(display, selectedGroup);
  }

  /**
   * 书架按最近活动排：阅读进度时钟与条目加入/更新时间取较新值。
   * 未读新书凭 updatedAt 靠前，不因未读沉底；刚打开而进度尚未落盘时用 lastOpened 记一次现在。
   */
  function shelfRecency(display: DisplayItem): number {
    const progress = progressFor(display);
    const readAt = progress === null ? 0 : progressClock(progress);
    const openedAt = lastOpenedItemId === display.item.id ? Date.now() : 0;
    return Math.max(readAt, display.item.updatedAt, openedAt);
  }

  function compareShelfItems(left: DisplayItem, right: DisplayItem): number {
    return compareShelfDisplayItems(
      { item: left.item, recency: shelfRecency(left), progress: progressFor(left) },
      { item: right.item, recency: shelfRecency(right), progress: progressFor(right) },
      shelfSortKey,
      shelfSortDir,
      deps.getLocale(),
    );
  }

  function shelfQuery(): string {
    return catalogComposing ? shelfSearchQuery : searchInput.value.trim();
  }

  function visibleItems(): DisplayItem[] {
    if (activeSection === 'shelf' && missingReference(currentFilter())) return [];
    const query = shelfQuery();
    const filtered =
      activeSection === 'shelf'
        ? items.filter(
            (display) =>
              matchesGroup(display) &&
              matchesTag(display) &&
              matchesShelfQuery(display.item, query),
          )
        : items;
    if (activeSection !== 'shelf') {
      return filtered;
    }
    return filtered.slice().sort(compareShelfItems);
  }

  function resetMultiSelect(): void {
    retryOffline = null;
    multiSelectActive = false;
    selectedIds = new Set();
    selectionAnchorId = null;
  }

  function exitMultiSelect(): void {
    if (batchBusy) return;
    if (!multiSelectActive && selectedIds.size === 0) return;
    const focused = doc.activeElement;
    const origin = focused instanceof HTMLElement && itemList.contains(focused) && focused.dataset.itemId
      ? captureShelfFocus(focused.dataset.itemId) : null;
    const fromBar = focused !== null && batchBar.contains(focused);
    resetMultiSelect();
    renderItems();
    if (origin) restoreShelfFocus(origin);
    else if (fromBar) selectToggleButton.focus({ preventScroll: true });
  }

  function selectedShelfDisplays(): DisplayItem[] {
    const shown = visibleItems();
    return shown.filter((display) => selectedIds.has(display.item.id));
  }

  function handleShelfCardSelection(itemId: string, mode: 'toggle' | 'range'): void {
    if (batchBusy || activeSection !== 'shelf' || catalogActive()) return;
    retryOffline = null;
    const wasActive = multiSelectActive;
    multiSelectActive = true;
    const orderedIds = visibleItems().map((display) => display.item.id);
    if (mode === 'range') {
      selectedIds = selectRangeIds(orderedIds, selectionAnchorId, itemId, selectedIds);
    } else {
      selectedIds = toggleSelectionId(selectedIds, itemId);
    }
    selectionAnchorId = itemId;
    if (!wasActive) {
      const origin = captureShelfFocus(itemId);
      renderItems();
      if (origin) restoreShelfFocus(origin);
    } else {
      syncSelection();
    }
  }

  function syncSelection(): void {
    syncBatchBar();
    // Only entering or leaving selection needs a rebuild. Keep focus and scroll
    // position intact as the user moves through the list or wall.
    for (const row of itemList.querySelectorAll<HTMLElement>('.lightink-library-item[data-item-id]')) {
      const checked = selectedIds.has(row.dataset.itemId!);
      if (row.classList.contains('is-checked') === checked) continue;
      row.setAttribute('aria-selected', String(checked));
      row.classList.toggle('is-checked', checked);
      row.classList.toggle('is-selected', checked);
      row.parentElement?.classList.toggle('is-checked', checked);
      const check = row.querySelector<HTMLElement>('.lightink-library-select-check');
      if (check) check.textContent = checked ? '✓' : '';
    }
  }

  function syncShelfControls(): void {
    const l = labels();
    const localShelf = activeSection === 'shelf' && !catalogActive();
    const hasBooks = shelfItems.length > 0 || items.length > 0;
    shelfControls.hidden =
      !localShelf ||
      !hasBooks ||
      status.dataset.status === 'error' ||
      status.dataset.status === 'loading';
    quickFiltersGroup.setAttribute('aria-label', l.filter);
    for (const [quickKey, quickBtn] of quickFilterButtons) {
      const caption = groupLabel(l, quickKey);
      const count = shelfGroupCount(quickKey);
      const active = shelfGroupIsActive(quickKey);
      quickBtn.textContent = caption;
      quickBtn.title = `${caption} · ${count}`;
      quickBtn.setAttribute('aria-label', caption);
      quickBtn.setAttribute('aria-pressed', String(active));
      quickBtn.classList.toggle('is-active', active);
    }
    sortSelect.setAttribute('aria-label', l.sortBy);
    for (const [key, option] of sortOptions) {
      option.textContent = sortKeyLabel(l, key);
    }
    sortSelect.value = shelfSortKey;
    sortSelect.title = `${l.sortBy} · ${sortKeyLabel(l, shelfSortKey)}`;
    sortDirButton.dataset.librarySortDir = shelfSortDir;
    sortDirButton.replaceChildren(createIcon(doc, shelfSortDir === 'asc' ? 'arrowUp' : 'arrowDown'));
    const dirLabel = shelfSortDir === 'asc' ? l.sortAscending : l.sortDescending;
    sortDirButton.title = dirLabel;
    sortDirButton.setAttribute('aria-label', dirLabel);
    sortDirButton.setAttribute('aria-pressed', String(shelfSortDir === 'asc'));
    viewModeGroup.setAttribute('aria-label', l.viewMode);
    viewGridButton.title = l.viewGrid;
    viewGridButton.setAttribute('aria-label', l.viewGrid);
    viewGridButton.classList.toggle('is-active', shelfViewMode === 'grid');
    viewGridButton.setAttribute('aria-pressed', String(shelfViewMode === 'grid'));
    viewListButton.title = l.viewList;
    viewListButton.setAttribute('aria-label', l.viewList);
    viewListButton.classList.toggle('is-active', shelfViewMode === 'list');
    viewListButton.setAttribute('aria-pressed', String(shelfViewMode === 'list'));
    selectToggleButton.hidden = multiSelectActive;
    selectToggleButton.disabled = batchBusy || missingReference(currentFilter());
    const selectionLabel = multiSelectActive ? l.exitMultiSelect : l.multiSelect;
    const selectionText = doc.createElement('span');
    selectionText.textContent = selectionLabel;
    selectToggleButton.replaceChildren(
      createIcon(doc, multiSelectActive ? 'close' : 'checkSquare'),
      selectionText,
    );
    selectToggleButton.title = selectionLabel;
    selectToggleButton.setAttribute('aria-label', selectionLabel);
    selectToggleButton.classList.toggle('is-active', multiSelectActive);
    selectToggleButton.setAttribute('aria-pressed', String(multiSelectActive));
    itemList.dataset.viewMode = localShelf ? shelfViewMode : 'grid';
    itemList.classList.toggle(
      'lightink-library-cover-wall',
      localShelf ? shelfViewMode === 'grid' : catalogActive(),
    );
    itemList.setAttribute('aria-multiselectable', localShelf && multiSelectActive ? 'true' : 'false');
    root.dataset.libraryMultiSelect = localShelf && multiSelectActive ? 'true' : 'false';
  }

  function syncBatchBar(): void {
    const l = labels();
    const localShelf = activeSection === 'shelf' && !catalogActive();
    const shown = localShelf ? visibleItems() : [];
    const validIds = new Set(shown.map((display) => display.item.id));
    selectedIds = pruneSelectionIds(selectedIds, validIds);
    if (retryOffline && (retryOffline.ids.size !== selectedIds.size
      || [...retryOffline.ids].some((id) => !selectedIds.has(id)))) retryOffline = null;
    const active = localShelf && (multiSelectActive || selectedIds.size > 0);
    batchBar.hidden = !active;
    if (!active) return;

    batchBar.setAttribute('aria-label', l.batchActions);
    const count = selectedIds.size;
    const allSelected = shown.length > 0 && count === shown.length;
    batchSummaryEl.textContent = l.selectedCount.replace('{count}', String(count));
    batchSelectAllBtn.textContent = allSelected ? l.deselectAll : l.selectAll;
    batchSelectAllBtn.disabled = batchBusy || shown.length === 0;

    const chosen = selectedShelfDisplays();
    const noneSelected = count === 0;
    batchGroupBtn.textContent = l.batchAddToGroup;
    batchGroupBtn.disabled =
      batchBusy ||
      noneSelected ||
      (deps.library.setGroupMember === undefined && deps.library.setItemGroups === undefined);

    batchTagsBtn.textContent = l.batchManageTags;
    batchTagsBtn.disabled = batchBusy || noneSelected || deps.library.setItemTags === undefined;

    batchFinishedBtn.textContent = l.batchMarkFinished;
    batchFinishedBtn.disabled = batchBusy || noneSelected || continueStorage() === null;

    batchReadingBtn.textContent = l.batchMarkReading;
    batchReadingBtn.disabled = batchBusy || noneSelected || continueStorage() === null;

    const managedChosen = chosen.filter((display) => isManagedItem(display.item));
    const allManagedPinned =
      managedChosen.length > 0 &&
      managedChosen.every((display) => display.item.offlinePinned === true);
    const offlineAction = retryOffline?.pinned ?? !allManagedPinned;
    batchOfflineBtn.textContent = (retryOffline ? l.retry + ' · ' : '')
      + (offlineAction ? l.batchKeepOffline : l.batchRemoveOffline);
    const offlineUnavailable =
      deps.library.setOfflinePinned === undefined || managedChosen.length === 0;
    batchOfflineBtn.disabled = batchBusy || noneSelected || offlineUnavailable;
    batchOfflineBtn.title =
      !noneSelected && managedChosen.length === 0
        ? l.batchOfflineManagedOnly
        : batchOfflineBtn.textContent;

    batchRemoveBtn.textContent = l.batchRemove;
    batchRemoveBtn.disabled = batchBusy || noneSelected;

    batchExitBtn.textContent = l.exitMultiSelect;
    batchExitBtn.disabled = batchBusy;
    batchMoreBtn.disabled = batchBusy || noneSelected;
    batchMoreBtn.title = l.batchActions;
    batchMoreBtn.setAttribute('aria-label', l.batchActions);
    for (const [action, icon] of [
      [batchGroupBtn, 'folder'],
      [batchTagsBtn, 'tag'],
      [batchRemoveBtn, 'trash'],
      [batchExitBtn, 'close'],
    ] as const) {
      const text = doc.createElement('span');
      text.textContent = action.textContent;
      action.title = text.textContent ?? '';
      action.setAttribute('aria-label', action.title);
      action.replaceChildren(createIcon(doc, icon), text);
    }
  }

  function batchSummaryLabels() {
    const l = labels();
    return {
      succeeded: l.batchSucceeded,
      skipped: l.batchSkipped,
      failed: l.batchFailed,
      failedReason: l.batchFailedReason,
      nothingChanged: l.batchNothingChanged,
    };
  }

  async function runBatchAndReport(
    actionLabel: string,
    targets: readonly DisplayItem[],
    worker: (display: DisplayItem) => Promise<'succeeded' | 'skipped' | void> | 'succeeded' | 'skipped' | void,
    offlineIntent?: boolean,
  ): Promise<void> {
    if (targets.length === 0 || batchBusy) return;
    batchBusy = true;
    retryOffline = null;
    const generation = requestGeneration;
    syncShelfControls();
    syncBatchBar();
    try {
      const result = await runBatchOperation(
        targets.map((display) => ({ id: display.item.id, display })),
        (entry) => worker(entry.display),
        (error) => errorText(error, labels().operationFailed),
      );
      if (result.succeeded.length > 0) {
        deps.onLocalChange?.();
      }
      refreshSmartGroups();
      renderGroups();
      const stillHere = generation === requestGeneration && activeSection === 'shelf' && multiSelectActive;
      if (stillHere && result.failed.length > 0) {
        multiSelectActive = true;
        selectedIds = new Set(result.failed.map((failure) => failure.id));
        selectionAnchorId = result.failed[0]?.id ?? null;
        if (offlineIntent !== undefined) retryOffline = { ids: selectedIds, pinned: offlineIntent };
      } else if (stillHere) {
        resetMultiSelect();
      }
      renderContinueBar();
      renderItems();
      renderDetail();
      const summary = formatBatchSummary(actionLabel, result, batchSummaryLabels());
      deps.notify(summary.message, summary.kind, summary.detail);
      if (stillHere && selectionAnchorId !== null) {
        shelfTargets().find((row) => row.dataset.itemId === selectionAnchorId)?.focus();
      }
    } finally {
      batchBusy = false;
      syncShelfControls();
      syncBatchBar();
    }
  }

  function currentFilter(): ShelfFilter {
    return {
      group: selectedCustomGroupId || selectedSmartGroupId ? 'all' : selectedGroup,
      customId: selectedCustomGroupId,
      smartId: selectedSmartGroupId,
      tagId: selectedTagId,
      query: shelfQuery(),
    };
  }

  function missingReference(filter: ShelfFilter): boolean {
    return (filter.customId !== null && !groups.some((g) => g.id === filter.customId))
      || (filter.smartId !== null && !smartGroups.some((g) => g.id === filter.smartId))
      || (filter.tagId !== null && !tagById(filter.tagId));
  }

  function describeFilter(filter: ShelfFilter): string {
    const names = [];
    if (filter.customId !== null) names.push(groups.find((g) => g.id === filter.customId)?.name);
    if (filter.smartId !== null) {
      const smart = smartGroups.find((g) => g.id === filter.smartId);
      if (smart) names.push(smartGroupName(smart));
    }
    if (filter.group !== 'all') names.push(groupLabel(labels(), filter.group));
    if (filter.tagId !== null) names.push(tagById(filter.tagId)?.name);
    if (filter.query) names.push(filter.query);
    if (missingReference(filter)) names.push(filterLabels[deps.getLocale()].missing);
    return names.filter(Boolean).join(' · ');
  }

  function editFilter(editing: SavedFilter | null): void {
    const filter = currentFilter();
    const current = activeSection === 'shelf' && shelfHomeFiltered() && !missingReference(filter)
      ? filter : null;
    if (editing === null && current === null) return;
    const previousIndex = editing ? savedFilters.indexOf(editing) : savedFilters.length;
    closeSavedEditor?.();
    closeSavedEditor = editSavedFilter({
      host: root,
      storage: deps.themeStorage,
      labels: filterLabels[deps.getLocale()],
      records: savedFilters,
      current,
      editing,
      describe: describeFilter,
      onChange(next) {
        const removed = next.length < savedFilters.length;
        savedFilters = next;
        if (!editing || editing === appliedFilter) {
          appliedFilter = removed ? null : next[previousIndex] ?? null;
        }
        renderSavedFilters(savedList);
        if (isMobileLibraryChrome()) renderMobileShelfFilters();
        if (editing) {
          const targets = (isMobileLibraryChrome() ? filterPanel : savedList)
            .querySelectorAll<HTMLButtonElement>('.lightink-library-saved-open');
          (targets[Math.min(previousIndex, targets.length - 1)] ?? searchInput).focus();
        }
      },
    });
  }

  function useSavedFilter(filter: SavedFilter): void {
    if (batchBusy) return;
    clearCatalogSearchTimer();
    catalogSearchAbort?.abort();
    resetMultiSelect();
    appliedFilter = filter;
    selectedGroup = filter.group;
    selectedSmartGroupId = filter.smartId;
    selectedCustomGroupId = filter.customId;
    selectedTagId = filter.tagId;
    searchInput.value = filter.query;
    shelfSearchQuery = filter.query;
    shelfSearchEpoch = 0;
    syncSearchClear();
    closeFilterSheet();
    closeGroupsSheet();
    // Reload the entire local inventory, including memberships, even after a keyword query.
    void showMyBooks().then(() => {
      if (appliedFilter === filter && !root.hidden && !booksHeading.hidden
          && activeSection === 'shelf' && doc.activeElement === doc.body) {
        booksHeading.tabIndex = -1;
        booksHeading.focus();
      }
    });
  }

  function renderSavedFilters(host: HTMLElement): void {
    const l = filterLabels[deps.getLocale()];
    host.replaceChildren();
    host.hidden = savedFilters.length === 0;
    if (host.hidden) return;
    host.setAttribute('aria-label', l.section);
    const caption = doc.createElement('h2');
    caption.className = 'lightink-library-nav-heading';
    caption.textContent = l.section;
    host.append(caption);
    for (const record of savedFilters) {
      const row = doc.createElement('div');
      row.className = 'lightink-library-saved-row';
      const open = button(doc, record.name, 'lightink-library-saved-open');
      open.title = describeFilter(record);
      open.addEventListener('click', () => useSavedFilter(record));
      const edit = button(doc, '…', 'lightink-library-icon-button lightink-library-saved-edit');
      edit.title = l.edit + ' · ' + record.name;
      edit.setAttribute('aria-label', edit.title);
      edit.addEventListener('click', () => editFilter(record));
      row.append(open, edit);
      host.append(row);
    }
  }

  function clearAllFilters(): void {
    appliedFilter = null;
    resetMultiSelect();
    selectedGroup = 'all';
    selectedCustomGroupId = null;
    selectedSmartGroupId = null;
    selectedTagId = null;
    const hadSearch = searchInput.value !== '';
    searchInput.value = '';
    shelfSearchQuery = '';
    shelfSearchEpoch = 0;
    syncSearchClear();
    clearCatalogSearchTimer();
    if (hadSearch) {
      void search();
      return;
    }
    void activateShelf();
  }

  function renderActiveFiltersBar(shownCount: number): void {
    activeFiltersHost.replaceChildren(booksHeading);
    delete booksHeading.dataset.filterChip;
    activeFiltersHost.classList.toggle('lightink-library-tag-filter-banner', selectedTagId !== null);
    if (activeSection !== 'shelf' || catalogActive() || !shelfHomeFiltered()) {
      activeFiltersHost.hidden = true;
      return;
    }
    const l = labels();
    const chips: Array<{ readonly key: string; readonly label: string; readonly onRemove: () => void }> = [];
    if (selectedCustomGroupId !== null) {
      const name =
        groups.find((group) => group.id === selectedCustomGroupId)?.name ?? l.groups;
      chips.push({
        key: 'custom-group',
        label: name,
        onRemove: () => {
          resetMultiSelect();
          selectedCustomGroupId = null;
          selectedGroup = 'all';
          void activateShelf();
        },
      });
    } else if (selectedSmartGroupId !== null) {
      const smart = smartGroups.find((group) => group.id === selectedSmartGroupId);
      chips.push({
        key: 'smart-group',
        label: smart !== undefined ? smartGroupName(smart) : l.smartGroups,
        onRemove: () => {
          resetMultiSelect();
          selectedSmartGroupId = null;
          selectedGroup = 'all';
          void activateShelf();
        },
      });
    } else if (selectedGroup !== 'all') {
      chips.push({
        key: 'preset',
        label: groupLabel(l, selectedGroup),
        onRemove: () => {
          resetMultiSelect();
          selectedGroup = 'all';
          void activateShelf();
        },
      });
    }
    if (selectedTagId !== null) {
      chips.push({
        key: 'tag',
        label: tagById(selectedTagId)?.name ?? l.tags,
        onRemove: () => {
          resetMultiSelect();
          selectedTagId = null;
          void activateShelf();
        },
      });
    }
    const query = shelfQuery();
    if (query !== '') {
      chips.push({
        key: 'search',
        label: `${l.search}: ${query}`,
        onRemove: () => {
          resetMultiSelect();
          searchInput.value = '';
          shelfSearchQuery = '';
          shelfSearchEpoch = 0;
          syncSearchClear();
          clearCatalogSearchTimer();
          void search();
        },
      });
    }
    if (chips.length === 0) {
      activeFiltersHost.hidden = true;
      return;
    }
    // With one filter the heading already names it and reports the count.
    // Only combinations need a separate remove button per criterion.
    const single = chips.length === 1;
    activeFiltersHost.classList.toggle('is-combined', !single);
    if (single) {
      booksHeading.dataset.filterChip = chips[0]!.key;
    } else if (booksHeading.dataset.wallCount !== undefined) {
      const count = doc.createElement('span');
      count.className = 'lightink-library-active-filters-count';
      count.textContent = l.activeFiltersCount.replace('{count}', String(shownCount));
      activeFiltersHost.append(count);
    }
    const chipsList = doc.createElement('div');
    chipsList.className = 'lightink-library-active-filters-chips';
    for (const entry of single ? [] : chips) {
      const chip = doc.createElement('span');
      chip.className = 'lightink-library-active-filter-chip';
      chip.dataset.filterChip = entry.key;
      const text = doc.createElement('span');
      text.textContent = entry.label;
      const remove = button(doc, '', 'lightink-library-icon-button lightink-library-active-filter-remove');
      remove.append(createIcon(doc, 'close'));
      const aria = `${l.removeFilter}: ${entry.label}`;
      remove.title = aria;
      remove.setAttribute('aria-label', aria);
      remove.addEventListener('click', entry.onRemove);
      chip.append(text, remove);
      chipsList.appendChild(chip);
    }
    if (!single) activeFiltersHost.append(chipsList);
    const clearAll = button(
      doc,
      single ? '' : l.clearFilters,
      'lightink-library-active-filters-clear lightink-library-tag-filter-clear',
    );
    clearAll.title = l.clearFilters;
    clearAll.setAttribute('aria-label', l.clearFilters);
    if (single) clearAll.append(createIcon(doc, 'close'));
    clearAll.addEventListener('click', () => {
      clearAllFilters();
    });
    const lSaved = filterLabels[deps.getLocale()];
    const invalid = missingReference(currentFilter());
    if (invalid) {
      const warning = doc.createElement('span');
      warning.setAttribute('role', 'alert');
      warning.textContent = lSaved.missing;
      activeFiltersHost.append(warning);
    }
    activeFiltersHost.append(clearAll);
    if (!invalid) {
      const save = button(doc, '', 'lightink-library-save-filter');
      save.title = lSaved.save;
      save.setAttribute('aria-label', lSaved.save);
      save.append(createIcon(doc, 'bookmark'));
      save.addEventListener('click', () => editFilter(null));
      activeFiltersHost.append(save);
    }
    activeFiltersHost.hidden = false;
  }

  function homeReadingProjection() {
    const byId = new Map(shelfItems.map((display) => [display.item.id, display]));
    return projectLibraryHomeReading(
      shelfItems.map((display) => display.item),
      (item) => {
        const display = byId.get(item.id);
        return display === undefined ? null : progressFor(display);
      },
    );
  }

  function latestInProgress(): DisplayItem | null {
    const primaryId = homeReadingProjection()?.item.id;
    return primaryId === undefined
      ? null
      : (shelfItems.find((display) => display.item.id === primaryId) ?? null);
  }

  /**
   * 未筛选：左侧是「全部」、没有标签、书墙搜索为空。
   * 侧栏里只缩小导航名单的输入不改变书墙，因此不在这里。
   */
  function shelfHomeFiltered(): boolean {
    return (
      searchInput.value.trim() !== '' ||
      selectedTagId !== null ||
      selectedCustomGroupId !== null ||
      selectedSmartGroupId !== null ||
      selectedGroup !== 'all'
    );
  }

  function wallSelectionLabel(): string {
    const parts: string[] = [];
    if (selectedCustomGroupId !== null) {
      parts.push(
        groups.find((group) => group.id === selectedCustomGroupId)?.name ?? labels().groups,
      );
    } else if (selectedSmartGroupId !== null) {
      const smart = smartGroups.find((group) => group.id === selectedSmartGroupId);
      parts.push(smart !== undefined ? smartGroupName(smart) : labels().smartGroups);
    } else if (selectedGroup !== 'all') {
      parts.push(groupLabel(labels(), selectedGroup));
    }
    if (selectedTagId !== null) {
      parts.push(tagById(selectedTagId)?.name ?? labels().tags);
    }
    const query = shelfQuery();
    if (query !== '') parts.push(query);
    return parts.join(' · ');
  }

  function clearWallHeading(): void {
    booksHeading.hidden = true;
    booksHeading.textContent = '';
    delete booksHeading.dataset.wallSelection;
    delete booksHeading.dataset.wallCount;
  }

  /** 搜索还在等 listItems 时不保留上一次的数量。 */
  function showPendingWallHeading(): void {
    const name = wallSelectionLabel();
    delete booksHeading.dataset.wallCount;
    if (name === '') {
      clearWallHeading();
      return;
    }
    booksHeading.hidden = false;
    booksHeading.dataset.wallSelection = name;
    booksHeading.textContent = name;
  }

  function syncWallHeading(): void {
    if (!shelfHomeFiltered()) {
      clearWallHeading();
      return;
    }
    const name = wallSelectionLabel();
    const count = String(visibleItems().length);
    booksHeading.hidden = false;
    booksHeading.dataset.wallSelection = name;
    booksHeading.dataset.wallCount = count;
    booksHeading.textContent = `${name} · ${count}`;
  }

  function setStatus(message: string, retry = false): void {
    status.replaceChildren();
    if (message !== '') {
      if (!retry) {
        const shimmer = doc.createElement('span');
        shimmer.className = 'lightink-library-status-shimmer';
        shimmer.setAttribute('aria-hidden', 'true');
        status.appendChild(shimmer);
      }
      const text = doc.createElement('span');
      text.textContent = message;
      status.appendChild(text);
      if (retry) {
        const hint = doc.createElement('span');
        hint.className = 'lightink-library-status-hint';
        hint.textContent = translate(deps.getLocale(), 'library.status.errorHint');
        status.appendChild(hint);
      }
    }
    retryButton.textContent = labels().retry;
    retryButton.hidden = !retry;
    if (retry) status.appendChild(retryButton);
    status.hidden = message === '' && !retry;
    if (retry) status.dataset.status = 'error';
    else if (message !== '') status.dataset.status = 'loading';
    else delete status.dataset.status;
  }

  function beginBlockingLoad(): void {
    if (activeSection === 'shelf' && items.length > 0) return;
    if (catalogHasPaintedContent()) return;
    setStatus(labels().loading);
  }

  /**
   * 桌面书架把现有「编辑」放进顶栏动作组（导入 / AI 一侧），不贴窗口右缘。
   * Android 不挂上这个按钮。离开书架时藏起，避免管理页顶栏多一枚写作入口。
   */
  function parkWorkspaceTravel(onShelf: boolean): void {
    const travel = deps.workspaceTravel;
    if (travel === undefined) return;
    travel.classList.add('lightink-library-edit');
    if (doc.documentElement.hasAttribute('data-android')) {
      travel.hidden = true;
      if (travel.parentElement === headerActions) travel.remove();
      return;
    }
    if (travel.parentElement !== headerActions) {
      headerActions.insertBefore(travel, toolbar);
    }
    travel.hidden = !onShelf;
  }

  function syncPageChrome(options: { keepDetail?: boolean } = {}): void {
    lastMobileLayout = isMobileLibraryChrome();
    if (selected === null) setDetailVisible(false);
    brandLabel.textContent = labels().brand;
    const inCatalog = catalogActive();
    root.dataset.libraryNav =
      activeSection === 'sources' ? (inCatalog ? 'catalog' : 'sources') : activeSection;
    // 书源列表与目录下钻都属于「书源」Tab。
    const currentTab: LibraryTabId =
      activeSection === 'shelf' ? 'shelf' : activeSection === 'manage' ? 'manage' : 'sources';
    root.dataset.libraryTab = currentTab;
    root.classList.toggle('is-settings-mode', activeSection === 'manage');
    tabbar?.setActive(currentTab);
    searchForm.hidden = activeSection !== 'shelf' && !inCatalog;
    // 顶栏 + 只负责书架导入；书源有自己的分区 +，管理页走「导入本地书籍」。
    headerImport.hidden = currentTab !== 'shelf';
    // R3/R12：同一个助手入口覆盖桌面与手机书架；无回调或离开书架时不渲染死控件。
    headerAssistant.hidden = deps.onOpenAssistant === undefined || currentTab !== 'shelf';
    headerPalette.hidden = deps.onOpenCommandPalette === undefined || currentTab !== 'shelf';
    parkWorkspaceTravel(currentTab === 'shelf');
    manageNavButton.classList.toggle('is-active', activeSection === 'manage');
    groupPane.hidden = inCatalog;
    sourcePane.hidden = inCatalog;
    catalogPane.hidden = !inCatalog;
    navPane.hidden = activeSection === 'manage' || (isMobileLibraryChrome() && inCatalog);
    if (activeSection === 'shelf') {
      booksHost.append(shelfHead, activeFiltersHost, shelfControls, batchBar, itemList);
      heading.textContent = isMobileLibraryChrome() ? labels().tabShelf : labels().library;
      // 宽屏触控仍显示标题；≤760 手机壳由 CSS 隐藏，勿对全部 chrome 强制 hidden。
      heading.hidden = !isMobileLibraryChrome();
      toolbar.replaceChildren();
      itemList.classList.add('lightink-library-cover-wall');
      if (isMobileLibraryChrome()) {
        syncMobileGroupsChrome();
        workArea.replaceChildren(home, detail);
        content.replaceChildren(shelfToolbar, status, workArea);
      } else {
        closeFilterSheet();
        closeGroupsSheet();
        syncMobileGroupsChrome();
        // 桌面书架把书墙放回 workArea，使右键「作品详情」可打开详情侧栏（标签/R6）。
        workArea.replaceChildren(home, detail);
        content.replaceChildren(status, workArea);
      }
      if (!options.keepDetail) {
        setDetailVisible(false);
        selected = null;
        detailEditingItemId = null;
        detailEditDraft = null;
        detailEditError = '';
      }
    } else if (activeSection === 'manage') {
      resetMultiSelect();
      heading.hidden = false;
      heading.textContent = labels().manage;
      toolbar.replaceChildren();
      closeFilterSheet();
      closeGroupsSheet();
      syncMobileGroupsChrome();
      itemList.classList.remove('lightink-library-cover-wall');
      content.replaceChildren(status, manage.element);
    } else if (inCatalog) {
      resetMultiSelect();
      heading.hidden = false;
      heading.textContent = catalogTitle();
      toolbar.replaceChildren();
      closeFilterSheet();
      closeGroupsSheet();
      syncMobileGroupsChrome();
      itemList.classList.add('lightink-library-cover-wall');
      workArea.replaceChildren(itemList, detail);
      content.replaceChildren(navigation, status, workArea);
    } else {
      resetMultiSelect();
      heading.hidden = false;
      heading.textContent = labels().sources;
      toolbar.replaceChildren();
      closeFilterSheet();
      closeGroupsSheet();
      syncMobileGroupsChrome();
      itemList.classList.remove('lightink-library-cover-wall');
      content.replaceChildren(status);
    }
    syncShelfControls();
    syncBatchBar();
    renderGroups();
    renderSources();
    if (inCatalog) renderCatalogTree();
    placeCatalogBack();
    syncSearchPlaceholder();
  }

  function showGroupOverlay(): void {
    ignoreGroupBackdrop = true;
    addGroupButton.classList.add('is-open');
    mountLibraryOverlay(groupOverlay, root);
    groupOverlay.hidden = false;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        ignoreGroupBackdrop = false;
      });
    });
  }

  function closeGroupEditor(): void {
    groupEditorMode = null;
    pendingAddItemId = null;
    groupOverlay.hidden = true;
    groupNameInput.value = '';
    addGroupButton.classList.remove('is-open');
    restoreFormOrigin(groupOverlay, addGroupButton);
  }

  function flattenedCustomGroups(): Array<{ readonly group: LibraryGroup; readonly depth: number }> {
    const flattened: Array<{ readonly group: LibraryGroup; readonly depth: number }> = [];
    const visit = (nodes: readonly LibraryGroupNode[]): void => {
      for (const node of nodes) {
        flattened.push({ group: node.group, depth: node.depth });
        visit(node.children);
      }
    };
    visit(customGroupTree(groups));
    return flattened;
  }

  function renderGroupEditor(): void {
    if (groupEditorMode === null) {
      groupOverlay.hidden = true;
      addGroupButton.classList.remove('is-open');
      return;
    }
    const mode = groupEditorMode;
    const editing =
      mode.kind === 'rename'
        ? groups.find((group) => group.id === mode.groupId)
        : undefined;
    if (mode.kind === 'rename' && editing === undefined) {
      closeGroupEditor();
      return;
    }
    const groupDialogLabel =
      mode.kind === 'rename' ? labels().renameGroup : labels().newGroup;
    groupDialogTitle.textContent = groupDialogLabel;
    groupDialog.removeAttribute('aria-label');
    labelModal(groupDialog, groupDialogTitle);
    groupDismiss.title = labels().cancel;
    groupDismiss.setAttribute('aria-label', labels().cancel);
    showGroupOverlay();
    groupNameInput.value = editing?.name ?? '';
    groupParentSelect.replaceChildren();
    const rootOption = doc.createElement('option');
    rootOption.value = '';
    rootOption.textContent = labels().rootGroup;
    groupParentSelect.appendChild(rootOption);
    for (const entry of flattenedCustomGroups()) {
      if (!canPlaceGroup(groups, editing?.id, entry.group.id)) continue;
      const option = doc.createElement('option');
      option.value = entry.group.id;
      option.textContent = `${'  '.repeat(entry.depth)}${entry.group.name}`;
      groupParentSelect.appendChild(option);
    }
    groupParentSelect.value =
      mode.kind === 'create'
        ? (mode.parentId ?? '')
        : (editing?.parentId ?? '');
    groupParentSelect.disabled = groupEditorMode.kind === 'rename';
    groupEditorSave.textContent = labels().save;
    groupEditorCancel.textContent = labels().cancel;
    groupNameLabelText.textContent = labels().groupName;
    groupParentLabelText.textContent = labels().groupParent;
  }

  function openGroupEditor(
    mode:
      | { readonly kind: 'create'; readonly parentId?: string }
      | { readonly kind: 'rename'; readonly groupId: string },
  ): void {
    rememberFormOrigin(groupOverlay);
    groupEditorMode = mode;
    renderGroups();
    groupNameInput.focus();
    groupNameInput.select();
  }

  async function reloadGroups(): Promise<void> {
    groups = (await deps.library.listGroups?.()) ?? [];
    forgetMissingCustomGroup();
    renderGroups();
    renderContinueBar();
    renderItems();
  }

  async function moveCustomGroup(
    groupId: string,
    parentId: string | undefined,
    sortOrder: number,
  ): Promise<void> {
    if (!canPlaceGroup(groups, groupId, parentId)) {
      deps.notify(labels().invalidGroupMove, 'warning');
      return;
    }
    try {
      if (deps.library.moveGroup === undefined) return;
      await deps.library.moveGroup(groupId, parentId, sortOrder);
      if (parentId !== undefined) expandedGroupIds.add(parentId);
      await reloadGroups();
      deps.onLocalChange?.();
    } catch (error) {
      notifyError(error, labels().invalidGroupMove);
    }
  }

  async function keyboardMoveGroup(groupId: string, move: GroupKeyboardMove): Promise<void> {
    const placement = keyboardGroupPlacement(groups, groupId, move);
    if (placement === null) return;
    await moveCustomGroup(groupId, placement.parentId, placement.sortOrder);
  }

  async function deleteCustomGroup(group: LibraryGroup): Promise<void> {
    const message = labels().deleteGroupConfirm.replace('{name}', group.name);
    const confirmed = (await deps.confirmGroupDelete?.(group, message)) ?? true;
    if (!confirmed) return;
    try {
      if (deps.library.deleteGroup === undefined) return;
      await deps.library.deleteGroup(group.id);
      memberships = memberships.filter((membership) => membership.groupId !== group.id);
      if (selectedCustomGroupId === group.id && appliedFilter?.customId !== group.id) {
        selectedCustomGroupId = null;
        selectedGroup = 'all';
      }
      closeGroupEditor();
      await reloadGroups();
      deps.onLocalChange?.();
    } catch (error) {
      notifyError(error);
    }
  }

  async function setGroupOffline(groupId: string, pinned: boolean): Promise<void> {
    if (deps.library.setOfflinePinned === undefined) return;
    const memberIds = itemIdsForGroup(groups, memberships, groupId);
    const managed = items
      .map((display) => display.item)
      .filter((item) => memberIds.has(item.id) && isManagedItem(item));
    if (managed.length === 0) return;
    try {
      for (const item of managed) {
        await deps.library.setOfflinePinned(item.id, pinned);
        updateItemInMemory({ ...item, offlinePinned: pinned });
      }
      renderGroups();
      renderItems();
      deps.onLocalChange?.();
    } catch (error) {
      notifyError(error);
    }
  }

  /** 分组筛选：保留名称命中的节点及其祖先链；查询为空时原样返回。 */
  function filterGroupNodes(
    nodes: readonly LibraryGroupNode[],
    query: string,
  ): LibraryGroupNode[] {
    if (query === '') return [...nodes];
    const lowered = query.toLowerCase();
    const walk = (list: readonly LibraryGroupNode[]): LibraryGroupNode[] => {
      const result: LibraryGroupNode[] = [];
      for (const node of list) {
        const children = walk(node.children);
        if (node.group.name.toLowerCase().includes(lowered) || children.length > 0) {
          result.push({ ...node, children });
        }
      }
      return result;
    };
    return walk(nodes);
  }

  /**
   * 分组管理动作（与「...」内联菜单同一动作集）构建为上下文菜单模型：
   * 长按分组行走既有 createContextMenu 渲染入口，纯触控可达全部管理动作。
   */
  function buildGroupMenuItems(node: LibraryGroupNode): MenuItem[] {
    const up = keyboardGroupPlacement(groups, node.group.id, 'up');
    const down = keyboardGroupPlacement(groups, node.group.id, 'down');
    const outdent = keyboardGroupPlacement(groups, node.group.id, 'outdent');
    const indent = keyboardGroupPlacement(groups, node.group.id, 'indent');
    const memberIds = itemIdsForGroup(groups, memberships, node.group.id);
    const managedMembers = items
      .map((display) => display.item)
      .filter((item) => memberIds.has(item.id) && isManagedItem(item));
    const groupPinned =
      managedMembers.length > 0 && managedMembers.every((item) => item.offlinePinned === true);
    return [
      {
        id: 'add-child',
        label: labels().addChildGroup,
        action: () => openGroupEditor({ kind: 'create', parentId: node.group.id }),
      },
      {
        id: 'rename',
        label: labels().renameGroup,
        action: () => openGroupEditor({ kind: 'rename', groupId: node.group.id }),
      },
      {
        id: 'move-up',
        label: labels().moveUp,
        action: () => void keyboardMoveGroup(node.group.id, 'up'),
        enabled: () => up !== null,
      },
      {
        id: 'move-down',
        label: labels().moveDown,
        action: () => void keyboardMoveGroup(node.group.id, 'down'),
        enabled: () => down !== null,
      },
      {
        id: 'outdent',
        label: labels().outdent,
        action: () => void keyboardMoveGroup(node.group.id, 'outdent'),
        enabled: () => outdent !== null,
      },
      {
        id: 'indent',
        label: labels().indent,
        action: () => void keyboardMoveGroup(node.group.id, 'indent'),
        enabled: () => indent !== null,
      },
      {
        id: 'offline',
        label: groupPinned ? labels().removeGroupOffline : labels().keepGroupOffline,
        action: () => void setGroupOffline(node.group.id, !groupPinned),
        enabled: () => managedMembers.length > 0 && deps.library.setOfflinePinned !== undefined,
      },
      { separator: true, id: 'sep-delete', label: '', action: () => undefined },
      {
        id: 'delete',
        label: labels().deleteGroup,
        action: () => void deleteCustomGroup(node.group),
      },
    ];
  }

  function appendCustomGroupNode(node: LibraryGroupNode): void {
    const wrapper = doc.createElement('div');
    wrapper.className = 'lightink-library-custom-group';
    wrapper.dataset.groupId = node.group.id;
    wrapper.dataset.groupDepth = String(node.depth + 1);
    wrapper.style.setProperty('--lightink-group-depth', String(node.depth));
    wrapper.draggable = true;
    // 长按分组行 → 既有 createContextMenu 渲染入口（管理动作纯触控可达）；
    // 先于子按钮 click 绑定，触发后吞掉紧随的合成 click（避免误选中分组）。
    // 按住期间 .is-pressing 缩放反馈（onPressStart/Cancel，T3）。
    bindLongPress(wrapper, {
      onLongPress: (position) => {
        createContextMenu(buildGroupMenuItems(node), position, doc);
      },
      onPressStart: () => {
        wrapper.classList.add('is-pressing');
      },
      onPressCancel: () => {
        wrapper.classList.remove('is-pressing');
      },
    });
    const row = doc.createElement('div');
    row.className = 'lightink-library-custom-group-row';
    const toggle = button(doc, '', 'lightink-library-group-toggle');
    toggle.appendChild(
      createNavIcon(doc, NAV_ICON_PATHS.chevron, 'lightink-library-collapse-chevron'),
    );
    toggle.disabled = node.children.length === 0;
    const expanded = expandedGroupIds.has(node.group.id) || groupFilterQuery.trim() !== '';
    toggle.classList.toggle('is-expanded', expanded);
    toggle.setAttribute('aria-label', node.group.name);
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.addEventListener('click', (event) => {
      event.stopPropagation();
      if (expanded) expandedGroupIds.delete(node.group.id);
      else expandedGroupIds.add(node.group.id);
      renderGroups();
    });
    const choose = button(doc, node.group.name, 'lightink-library-group');
    choose.prepend(createNavIcon(doc, NAV_ICON_PATHS.folder));
    choose.dataset.customGroupId = node.group.id;
    choose.dataset.libraryGroupId = node.group.id;
    const chosen = activeSection === 'shelf' && selectedCustomGroupId === node.group.id;
    choose.classList.toggle('is-active', chosen);
    if (chosen) choose.setAttribute('aria-current', 'true');
    choose.addEventListener('click', () => {
      applyCustomGroup(node.group.id);
    });
    choose.addEventListener('keydown', (event) => {
      if (event.key === 'F2') {
        event.preventDefault();
        openGroupEditor({ kind: 'rename', groupId: node.group.id });
        return;
      }
      if (event.key === 'Delete') {
        event.preventDefault();
        void deleteCustomGroup(node.group);
        return;
      }
      if (!event.altKey) return;
      const move: GroupKeyboardMove | undefined =
        event.key === 'ArrowUp'
          ? 'up'
          : event.key === 'ArrowDown'
            ? 'down'
            : event.key === 'ArrowLeft'
              ? 'outdent'
              : event.key === 'ArrowRight'
                ? 'indent'
                : undefined;
      if (move !== undefined) {
        event.preventDefault();
        void keyboardMoveGroup(node.group.id, move);
      }
    });
    const actions = button(doc, '...', 'lightink-library-icon-button lightink-library-group-menu');
    actions.title = labels().editGroup;
    actions.setAttribute('aria-label', `${labels().editGroup}: ${node.group.name}`);
    actions.setAttribute('aria-haspopup', 'menu');
    actions.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const rect = actions.getBoundingClientRect();
      createContextMenu(buildGroupMenuItems(node), { x: rect.left, y: rect.bottom + 4 }, doc, {
        trigger: actions,
      });
    });
    row.append(toggle, choose, actions);
    wrapper.appendChild(row);

    wrapper.addEventListener('dragstart', (event) => {
      event.dataTransfer?.setData('application/x-lightink-library-group', node.group.id);
      if (event.dataTransfer !== null) event.dataTransfer.effectAllowed = 'move';
    });
    wrapper.addEventListener('dragover', (event) => {
      const data = event.dataTransfer?.types ?? [];
      if (
        Array.from(data).includes('application/x-lightink-library-group') ||
        Array.from(data).includes('application/x-lightink-library-item')
      ) {
        event.preventDefault();
        wrapper.classList.add('is-drop-target');
      }
    });
    wrapper.addEventListener('dragleave', () => wrapper.classList.remove('is-drop-target'));
    wrapper.addEventListener('drop', (event) => {
      event.preventDefault();
      event.stopPropagation();
      wrapper.classList.remove('is-drop-target');
      const itemId = event.dataTransfer?.getData('application/x-lightink-library-item') ?? '';
      if (itemId !== '') {
        void addItemToGroup(node.group.id, itemId);
        return;
      }
      const draggedGroup =
        event.dataTransfer?.getData('application/x-lightink-library-group') ?? '';
      if (draggedGroup !== '' && draggedGroup !== node.group.id) {
        void moveCustomGroup(draggedGroup, node.group.id, node.children.length);
      }
    });
    groupList.appendChild(wrapper);
    if (expanded) {
      for (const child of node.children) appendCustomGroupNode(child);
    }
  }

  function syncSectionFilterLabels(refs: SectionFilterRefs, label: string): void {
    refs.toggle.title = label;
    refs.toggle.setAttribute('aria-label', label);
    refs.toggle.setAttribute('aria-expanded', String(!refs.wrap.hidden));
    refs.input.placeholder = label;
    refs.input.setAttribute('aria-label', label);
    refs.clear.title = labels().clear;
    refs.clear.setAttribute('aria-label', labels().clear);
    refs.clear.hidden = refs.input.value.trim() === '';
  }

  function selectShelfGroup(group: ShelfGroup): void {
    resetMultiSelect();
    selectedGroup = group;
    selectedCustomGroupId = null;
    selectedSmartGroupId = null;
    closeFilterSheet();
    closeGroupsSheet();
    void activateShelf();
  }

  function shelfGroupIsActive(group: ShelfGroup): boolean {
    return (
      activeSection === 'shelf' &&
      selectedCustomGroupId === null &&
      selectedSmartGroupId === null &&
      selectedGroup === group
    );
  }

  function currentFilterCaption(): string {
    const caption =
      selectedCustomGroupId !== null || selectedSmartGroupId !== null
        ? groupLabel(labels(), 'all')
        : groupLabel(labels(), selectedGroup);
    if (selectedTagId === null) return caption;
    return `${caption} · ${tagById(selectedTagId)?.name ?? labels().tags}`;
  }

  function currentCollectionsCaption(): string {
    if (selectedCustomGroupId !== null) {
      return groups.find((group) => group.id === selectedCustomGroupId)?.name ?? labels().groups;
    }
    if (selectedSmartGroupId !== null) {
      const smart = smartGroups.find((group) => group.id === selectedSmartGroupId);
      return smart !== undefined ? smartGroupName(smart) : labels().groups;
    }
    return labels().groups;
  }

  function syncMobileGroupsChrome(): void {
    const mobileShelf = isMobileLibraryChrome() && activeSection === 'shelf';
    if (!mobileShelf) closeFilterSheet();
    shelfToolbar.hidden = !mobileShelf;
    filterToggle.hidden = !mobileShelf;
    const filterCaption = currentFilterCaption();
    filterToggle.textContent = filterCaption;
    const filterName = `${labels().filter}: ${filterCaption}`;
    filterToggle.title = filterName;
    filterToggle.setAttribute('aria-label', filterName);
    // aria-expanded 与 data-open 同口径（T3-A2 FB1）：conceal 窗口（hidden 延迟
    // 落地）内 sheet 选项关闭链同步重跑时，不得把触屏状态重置回「展开」。
    filterToggle.setAttribute(
      'aria-expanded',
      String(mobileShelf && filterSheet.dataset.open !== undefined),
    );
    filterToggle.classList.toggle(
      'is-active',
      selectedTagId !== null ||
        (selectedCustomGroupId === null &&
          selectedSmartGroupId === null &&
          selectedGroup !== 'all'),
    );
    filterPanel.setAttribute('aria-label', labels().filter);
    filterSheetTitle.textContent = labels().filter;
    filterSheetDialog.setAttribute('aria-label', labels().filter);
    groupsButton.hidden = !mobileShelf;
    const collectionsCaption = currentCollectionsCaption();
    groupsButton.textContent = collectionsCaption;
    const collectionsName =
      collectionsCaption === labels().groups
        ? labels().groups
        : `${labels().groups}: ${collectionsCaption}`;
    groupsButton.title = collectionsName;
    groupsButton.setAttribute('aria-label', collectionsName);
    // 同 FB1：data-open 口径，避免 conceal 窗口内同步重跑重置为展开。
    groupsButton.setAttribute('aria-expanded', String(groupsSheet.dataset.open !== undefined));
    groupsButton.classList.toggle(
      'is-active',
      selectedCustomGroupId !== null || selectedSmartGroupId !== null,
    );
    groupsSheetDialog.setAttribute('aria-label', labels().groups);
    groupsSheetTitle.textContent = labels().groups;
  }

  function closeFilterSheet(): void {
    filterToggle.setAttribute('aria-expanded', 'false');
    filterSheetDialog.style.transform = '';
    // 在途回弹的内联 transition（sheet-drag snapBack）会覆盖 class 的
    // transform+opacity 退场（opacity 无过渡直跳 0）：关闭前一并清掉（FB4）。
    filterSheetDialog.style.removeProperty('transition');
    // 触屏退场：摘 data-open 走 220ms 过渡，收尾（transitionend/兜底 timeout）
    // 后再置 hidden/清 display；桌面与 jsdom 无过渡样式时同步落地，行为不变。
    concealSheet(
      filterSheet,
      () => {
        filterSheet.hidden = true;
        filterSheet.style.removeProperty('display');
        filterSheetBackdrop.style.removeProperty('display');
      },
      filterSheetDialog,
    );
  }

  function openFilterSheet(): void {
    if (!isMobileLibraryChrome() || activeSection !== 'shelf') return;
    closeGroupsSheet();
    renderMobileShelfFilters();
    mountLibraryOverlay(filterSheet, root);
    filterSheet.hidden = false;
    filterSheet.style.display = 'flex';
    filterSheetBackdrop.style.display = 'block';
    filterSheetDialog.style.transform = '';
    // 进场：关闭位先经强制回流落地，再挂 data-open 触发 dialog 滑入过渡。
    revealSheet(filterSheet, filterSheetDialog);
    filterToggle.setAttribute('aria-expanded', 'true');
  }

  function closeGroupsSheet(): void {
    groupsButton.setAttribute('aria-expanded', 'false');
    groupsSheetDialog.style.transform = '';
    // 同 FB4：清掉 snapBack 遗留的内联 transition，让 class 退场接管。
    groupsSheetDialog.style.removeProperty('transition');
    concealSheet(
      groupsSheet,
      () => {
        groupsSheet.hidden = true;
        groupsSheet.style.removeProperty('display');
        groupsSheetBackdrop.style.removeProperty('display');
      },
      groupsSheetDialog,
    );
  }

  function openGroupsSheet(): void {
    if (!isMobileLibraryChrome() || activeSection !== 'shelf') return;
    closeFilterSheet();
    renderGroupsSheet();
    mountLibraryOverlay(groupsSheet, root);
    groupsSheet.hidden = false;
    groupsSheet.style.display = 'flex';
    groupsSheetBackdrop.style.display = 'block';
    groupsSheetDialog.style.transform = '';
    revealSheet(groupsSheet, groupsSheetDialog);
    groupsButton.setAttribute('aria-expanded', 'true');
  }

  function flattenCustomGroupNodes(nodes: readonly LibraryGroupNode[]): LibraryGroupNode[] {
    const flat: LibraryGroupNode[] = [];
    const walk = (list: readonly LibraryGroupNode[]): void => {
      for (const node of list) {
        flat.push(node);
        walk(node.children);
      }
    };
    walk(nodes);
    return flat;
  }

  function applyCustomGroup(groupId: string): void {
    resetMultiSelect();
    if (!groups.some((group) => group.id === groupId)) {
      selectedCustomGroupId = null;
      selectedSmartGroupId = null;
      selectedGroup = 'all';
      closeGroupsSheet();
      void activateShelf();
      return;
    }
    selectedCustomGroupId = groupId;
    selectedSmartGroupId = null;
    selectedGroup = 'all';
    closeGroupsSheet();
    void activateShelf();
  }

  function applySmartGroup(groupId: string): void {
    resetMultiSelect();
    if (!smartGroups.some((group) => group.id === groupId)) {
      selectedCustomGroupId = null;
      selectedSmartGroupId = null;
      selectedGroup = 'all';
      closeGroupsSheet();
      void activateShelf();
      return;
    }
    selectedSmartGroupId = groupId;
    selectedCustomGroupId = null;
    selectedGroup = 'all';
    closeGroupsSheet();
    void activateShelf();
  }

  function renderGroupsSheet(): void {
    groupsSheetTitle.textContent = labels().groups;
    groupsSheetDialog.setAttribute('aria-label', labels().groups);
    groupsSheetList.replaceChildren();
    const customNodes = flattenCustomGroupNodes(customGroupTree(groups));
    // 书目为空时内置智能组仍在模型里，但封面墙没有可打开的组，面板按空态说明。
    const sheetSmartGroups = items.length === 0 ? [] : smartGroups;
    for (const node of customNodes) {
      const item = button(doc, node.group.name, 'lightink-library-groups-sheet-item');
      item.dataset.libraryGroupId = node.group.id;
      item.style.minHeight = '48px';
      const active = activeSection === 'shelf' && selectedCustomGroupId === node.group.id;
      item.classList.toggle('is-active', active);
      if (active) item.setAttribute('aria-current', 'true');
      item.addEventListener('click', () => {
        applyCustomGroup(node.group.id);
      });
      groupsSheetList.appendChild(item);
    }
    for (const group of sheetSmartGroups) {
      const item = button(doc, smartGroupName(group), 'lightink-library-groups-sheet-item');
      item.dataset.smartGroupId = group.id;
      item.style.minHeight = '48px';
      const active = activeSection === 'shelf' && selectedSmartGroupId === group.id;
      item.classList.toggle('is-active', active);
      if (active) item.setAttribute('aria-current', 'true');
      item.addEventListener('click', () => {
        applySmartGroup(group.id);
      });
      groupsSheetList.appendChild(item);
    }
    if (groupsSheetList.childElementCount === 0) {
      groupsSheetList.appendChild(
        renderEmptyState(doc, {
          icon: NAV_ICON_PATHS.folder,
          className: 'lightink-library-groups-sheet-empty',
          title: labels().emptyGroups,
        }),
      );
    }
  }

  function renderMobileShelfFilters(): void {
    filterPanel.replaceChildren();
    if (savedFilters.length > 0) {
      const mobileList = doc.createElement('div');
      mobileList.className = 'lightink-library-saved-filters';
      renderSavedFilters(mobileList);
      filterPanel.appendChild(mobileList);
    }
    filterPanel.setAttribute('role', 'radiogroup');
    filterPanel.setAttribute('aria-label', labels().filter);
    for (const group of SHELF_GROUPS) {
      const caption = groupLabel(labels(), group);
      const active = shelfGroupIsActive(group);
      const option = button(doc, '', 'lightink-library-groups-sheet-item');
      option.classList.add('lightink-library-shelf-filter-option');
      appendFilterCaption(option, caption, shelfGroupCount(group));
      option.dataset.shelfGroup = group;
      option.setAttribute('role', 'radio');
      option.setAttribute('aria-checked', active ? 'true' : 'false');
      option.classList.toggle('is-active', active);
      if (active) option.setAttribute('aria-current', 'true');
      option.style.minHeight = '48px';
      option.style.width = '100%';
      option.style.whiteSpace = 'normal';
      option.style.textAlign = 'start';
      option.addEventListener('click', () => {
        selectShelfGroup(group);
      });
      filterPanel.appendChild(option);
    }
    if (tags.length === 0) return;
    const heading = doc.createElement('p');
    heading.className = 'lightink-library-filter-sheet-heading';
    heading.textContent = labels().tags;
    filterPanel.appendChild(heading);
    const tagGroup = doc.createElement('div');
    tagGroup.className = 'lightink-library-filter-sheet-tags';
    tagGroup.setAttribute('role', 'group');
    tagGroup.setAttribute('aria-label', labels().tags);
    for (const entry of tagPreview()) {
      const active = selectedTagId === entry.tag.id;
      const option = button(doc, '', 'lightink-library-tag');
      option.dataset.shelfTagId = entry.tag.id;
      option.setAttribute('aria-pressed', active ? 'true' : 'false');
      option.classList.toggle('is-active', active);
      const name = doc.createElement('span');
      name.className = 'lightink-library-tag-name';
      name.textContent = entry.tag.name;
      const count = doc.createElement('span');
      count.className = 'lightink-library-home-group-count';
      count.textContent = String(entry.count);
      option.append(name, count);
      option.addEventListener('click', () => {
        applyTagFilter(entry.tag.id);
      });
      tagGroup.appendChild(option);
    }
    if (tags.length > 0) {
      const all = button(doc, labels().allTags, 'lightink-library-tag-index-open');
      all.addEventListener('click', () => {
        closeFilterSheet();
        openTagIndex();
      });
      tagGroup.appendChild(all);
    }
    filterPanel.appendChild(tagGroup);
  }

  let tagIndex: HTMLElement | null = null;

  function closeTagIndex(): void {
    if (tagIndex === null) return;
    tagIndex.remove();
    tagIndex = null;
  }

  function openTagIndex(): void {
    closeTagIndex();
    const overlay = doc.createElement('div');
    overlay.className = 'lightink-library-tag-index';
    overlay.dataset.tagIndex = 'page';
    const page = doc.createElement('div');
    page.className = 'lightink-library-tag-index-page';
    page.setAttribute('role', 'dialog');
    page.setAttribute('aria-modal', 'true');
    const head = doc.createElement('div');
    head.className = 'lightink-library-tag-index-head';
    const title = doc.createElement('h2');
    title.textContent = labels().allTags;
    const manage = button(doc, labels().manage, 'lightink-library-tag-index-manage');
    manage.setAttribute('aria-pressed', 'false');
    head.append(title, manage);
    const search = doc.createElement('input');
    search.className = 'lightink-library-tag-search';
    search.placeholder = labels().filterTags;
    const list = doc.createElement('div');
    list.className = 'lightink-library-tag-index-list';
    let managing = false;
    const close = button(doc, labels().cancel);
    close.type = 'button';
    close.addEventListener('click', () => {
      closeTagIndex();
    });
    const footer = doc.createElement('div');
    footer.className = 'lightink-library-tag-index-actions';
    footer.appendChild(close);
    page.append(head, search, list, footer);
    manage.addEventListener('click', () => {
      managing = !managing;
      manage.setAttribute('aria-pressed', String(managing));
      list.classList.toggle('is-managing', managing);
      render();
    });
    overlay.appendChild(page);
    overlay.addEventListener('pointerdown', (event) => {
      if (event.target === overlay) closeTagIndex();
    });
    const render = (): void => {
      const query = search.value.trim().toLowerCase();
      const rows = tags
        .map((tag) => ({ tag, count: tagBookCount(tag.id) }))
        .filter((entry) => query === '' || entry.tag.name.toLowerCase().includes(query))
        .sort((left, right) => compareTagName(left.tag, right.tag));
      list.replaceChildren();
      if (rows.length === 0) {
        const empty = doc.createElement('p');
        empty.className = 'lightink-library-nav-empty';
        empty.textContent = labels().noMatch;
        list.appendChild(empty);
        return;
      }
      for (const entry of rows) {
        const row = doc.createElement('div');
        row.className = 'lightink-library-tag-index-row';
        if (!managing) row.classList.add('is-pill');
        const pick = button(doc, '', 'lightink-library-tag');
        pick.dataset.tagId = entry.tag.id;
        const name = doc.createElement('span');
        name.className = 'lightink-library-tag-name';
        name.textContent = entry.tag.name;
        const count = doc.createElement('span');
        count.className = 'lightink-library-home-group-count';
        count.textContent = String(entry.count);
        pick.append(name, count);
        pick.classList.toggle('is-active', selectedTagId === entry.tag.id);
        pick.addEventListener('click', () => {
          closeTagIndex();
          applyTagFilter(entry.tag.id);
        });
        row.appendChild(pick);
        if (!managing) {
          list.appendChild(row);
          continue;
        }
        if (deps.library.renameTag !== undefined) {
          const rename = button(doc, labels().renameTag);
          rename.addEventListener('click', () => {
            closeTagIndex();
            openTagDialog({ kind: 'rename', tagId: entry.tag.id });
          });
          row.appendChild(rename);
        }
        if (deps.library.deleteTag !== undefined) {
          const remove = button(doc, labels().deleteTag, 'lightink-library-danger');
          remove.addEventListener('click', () => {
            closeTagIndex();
            openTagDialog({ kind: 'delete', tagId: entry.tag.id });
          });
          row.appendChild(remove);
        }
        list.appendChild(row);
      }
    };
    search.addEventListener('input', () => {
      render();
    });
    render();
    tagIndex = overlay;
    mountLibraryOverlay(overlay, root);
    search.focus();
  }

  /** 标签导航分区：空标签不占位；常驻只显示书数最高的若干项。 */
  function renderTags(): void {
    tagList.replaceChildren();
    tagTitle.textContent = labels().tags;
    setNavSectionCollapsed(
      tagToggle,
      tagBody,
      desktopOnlyCollapsed(tagListCollapsed),
      labels().tags,
    );
    syncSectionFilterLabels(tagFilter, labels().filterTags);
    addTagButton.title = labels().newTag;
    addTagButton.setAttribute('aria-label', labels().newTag);
    const sectionEmpty = tags.length === 0;
    tagHeader.hidden = sectionEmpty;
    tagBody.hidden = sectionEmpty || desktopOnlyCollapsed(tagListCollapsed);
    const query = tagFilterQuery.trim().toLowerCase();
    const visible = tagPreview().filter(
      (entry) => query === '' || entry.tag.name.toLowerCase().includes(query),
    );
    for (const entry of visible) {
      const row = button(doc, '', 'lightink-library-tag');
      row.prepend(createNavIcon(doc, NAV_ICON_PATHS.tag));
      row.dataset.tagId = entry.tag.id;
      row.title = entry.tag.name;
      const name = doc.createElement('span');
      name.className = 'lightink-library-tag-name';
      name.textContent = entry.tag.name;
      const count = doc.createElement('span');
      count.className = 'lightink-library-home-group-count';
      count.textContent = String(entry.count);
      row.append(name, count);
      const active = activeSection === 'shelf' && selectedTagId === entry.tag.id;
      row.classList.toggle('is-active', active);
      if (active) row.setAttribute('aria-current', 'true');
      row.addEventListener('click', () => {
        applyTagFilter(entry.tag.id);
      });
      row.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        event.stopPropagation();
        openTagMenu(entry.tag, { x: event.clientX, y: event.clientY });
      });
      tagList.appendChild(row);
    }
    if (tags.length > 0) {
      const all = button(doc, labels().allTags, 'lightink-library-tag-index-open');
      all.addEventListener('click', () => {
        openTagIndex();
      });
      tagList.appendChild(all);
    }
    if (!sectionEmpty && visible.length === 0 && query !== '') {
      const empty = doc.createElement('p');
      empty.className = 'lightink-library-nav-empty';
      empty.textContent = labels().noMatch;
      tagList.appendChild(empty);
    }
  }

  function openTagMenu(tag: LibraryTag, position: { x: number; y: number }): void {
    const menu: MenuItem[] = [];
    if (deps.library.renameTag !== undefined) {
      menu.push({
        id: 'rename-tag',
        label: labels().renameTag,
        action: () => openTagDialog({ kind: 'rename', tagId: tag.id }),
      });
    }
    if (deps.library.deleteTag !== undefined) {
      menu.push({
        id: 'delete-tag',
        label: labels().deleteTag,
        action: () => openTagDialog({ kind: 'delete', tagId: tag.id }),
      });
    }
    if (menu.length > 0) createContextMenu(menu, position, doc);
  }

  function renderGroups(): void {
    renderSavedFilters(savedList);
    filterList.replaceChildren();
    groupList.replaceChildren();
    shelfHeading.textContent = labels().library;
    groupTitle.textContent = labels().groups;
    groupPane.setAttribute('aria-label', labels().groups);
    addGroupButton.title = labels().newGroup;
    addGroupButton.setAttribute('aria-label', labels().newGroup);
    setNavSectionCollapsed(
      groupToggle,
      groupBody,
      desktopOnlyCollapsed(groupListCollapsed),
      labels().groups,
    );
    setNavSectionCollapsed(
      smartGroupToggle,
      smartGroupBody,
      desktopOnlyCollapsed(smartGroupListCollapsed),
      labels().smartGroups,
    );
    syncSectionFilterLabels(groupFilter, labels().filterGroups);
    for (const group of SHELF_GROUPS) {
      const caption = groupLabel(labels(), group);
      const active = shelfGroupIsActive(group);
      const row = button(doc, '', 'lightink-library-group');
      row.prepend(createNavIcon(doc, SHELF_NAV_ICONS[group]));
      appendFilterCaption(row, caption, shelfGroupCount(group));
      row.dataset.shelfGroup = group;
      row.classList.toggle('is-active', active);
      if (active) row.setAttribute('aria-current', 'true');
      row.addEventListener('click', () => {
        selectShelfGroup(group);
      });
      filterList.appendChild(row);
    }
    if (isMobileLibraryChrome()) {
      renderMobileShelfFilters();
    } else {
      filterPanel.replaceChildren();
    }
    for (const node of filterGroupNodes(customGroupTree(groups), groupFilterQuery.trim())) {
      appendCustomGroupNode(node);
    }
    if (groupList.childElementCount === 0 && groupFilterQuery.trim() !== '') {
      const empty = doc.createElement('p');
      empty.className = 'lightink-library-nav-empty';
      empty.textContent = labels().noMatch;
      groupList.appendChild(empty);
    }
    const emptyCustom =
      groupList.querySelector('.lightink-library-custom-group') === null &&
      groupFilterQuery.trim() === '';
    groupHeader.dataset.sectionEmpty = emptyCustom ? 'true' : 'false';
    setNavSectionCollapsed(
      groupToggle,
      groupBody,
      desktopOnlyCollapsed(groupListCollapsed),
      labels().groups,
    );
    if (emptyCustom) groupBody.hidden = true;
    renderSmartGroups();
    renderTags();
    renderGroupEditor();
    renderGroupsSheet();
    syncMobileGroupsChrome();
  }

  function smartTypeLabel(typeId: SmartGroupTypeId): string {
    const l = labels();
    switch (typeId) {
      case 'fixed':
        return l.smartTypeFixed;
      case 'format':
        return l.smartTypeFormat;
      case 'author':
        return l.smartTypeAuthor;
      case 'series':
        return l.smartTypeSeries;
    }
  }

  function renderSmartGroups(): void {
    smartGroupList.replaceChildren();
    smartGroupTitle.textContent = labels().smartGroups;
    syncSectionFilterLabels(smartGroupFilter, labels().filterSmartGroups);
    // 一个智能分组都没有（全部为空组被隐藏）时整个分区不占位
    const sectionEmpty = smartGroups.length === 0;
    smartGroupHeader.hidden = sectionEmpty;
    smartGroupBody.hidden = sectionEmpty || desktopOnlyCollapsed(smartGroupListCollapsed);
    const query = smartGroupFilterQuery.trim().toLowerCase();
    const visible = smartGroups.filter(
      (group) => query === '' || smartGroupName(group).toLowerCase().includes(query),
    );
    const appendSmartItem = (group: SmartGroupDefinition, parent: HTMLElement): void => {
      const item = button(doc, smartGroupName(group), 'lightink-library-smart-group');
      item.prepend(createNavIcon(doc, NAV_ICON_PATHS.hash));
      item.dataset.smartGroupId = group.id;
      const active = activeSection === 'shelf' && selectedSmartGroupId === group.id;
      item.classList.toggle('is-active', active);
      if (active) item.setAttribute('aria-current', 'true');
      item.addEventListener('click', () => {
        resetMultiSelect();
        selectedSmartGroupId = group.id;
        selectedGroup = 'all';
        selectedCustomGroupId = null;
        void activateShelf();
      });
      parent.appendChild(item);
    };
    for (const typeId of SMART_GROUP_TYPE_ORDER) {
      const typeGroups = visible.filter((group) => smartGroupTypeId(group) === typeId);
      if (typeGroups.length === 0) continue;
      // 受管/远程是常用目的地，和筛选一样直接列出，不再套「固定」一层。
      if (typeId === 'fixed') {
        for (const group of typeGroups) appendSmartItem(group, smartGroupList);
        continue;
      }
      const typeLabel = smartTypeLabel(typeId);
      const typeBlock = doc.createElement('div');
      typeBlock.className = 'lightink-library-smart-type';
      typeBlock.dataset.smartType = typeId;
      const heading = doc.createElement('div');
      heading.className = 'lightink-library-smart-type-heading';
      const toggle = createSectionToggle(`smart-type-${typeId}`);
      const title = doc.createElement('h4');
      title.textContent = typeLabel;
      heading.append(toggle, title);
      const list = doc.createElement('div');
      list.className = 'lightink-library-smart-type-list';
      setNavSectionCollapsed(toggle, list, smartTypeCollapsed[typeId], typeLabel);
      toggle.addEventListener('click', (event) => {
        event.stopPropagation();
        smartTypeCollapsed[typeId] = !smartTypeCollapsed[typeId];
        setNavSectionCollapsed(toggle, list, smartTypeCollapsed[typeId], typeLabel);
      });
      heading.addEventListener('click', (event) => {
        if (event.target instanceof Element && event.target.closest('button') !== null) return;
        toggle.click();
      });
      for (const group of typeGroups) appendSmartItem(group, list);
      typeBlock.append(heading, list);
      smartGroupList.appendChild(typeBlock);
    }
    if (!sectionEmpty && smartGroupList.childElementCount === 0) {
      smartGroupList.appendChild(
        renderEmptyState(doc, {
          icon: NAV_ICON_PATHS.search,
          className: 'lightink-library-nav-empty',
          title: labels().noMatch,
        }),
      );
    }
  }

  function renderSources(): void {
    sourceList.replaceChildren();
    setNavSectionCollapsed(
      sourceToggle,
      sourceBody,
      desktopOnlyCollapsed(sourceListCollapsed),
      labels().sources,
    );
    syncSectionFilterLabels(sourceFilter, labels().filterSources);
    const query = sourceFilterQuery.trim().toLowerCase();
    const matches = (text: string): boolean => query === '' || text.toLowerCase().includes(query);
    const visibleSources = sources.filter(
      (source) => matches(source.title) || matches(source.url),
    );
    sourceHeader.dataset.sectionEmpty =
      sources.length === 0 && sourceFilterQuery.trim() === '' ? 'true' : 'false';
    if (visibleSources.length === 0) {
      sourceList.appendChild(
        renderEmptyState(doc, {
          icon: NAV_ICON_PATHS.source,
          className: 'lightink-library-source-empty',
          title: query === '' ? labels().emptySources : labels().noMatch,
        }),
      );
      return;
    }
    for (const source of visibleSources) {
      const row = doc.createElement('div');
      row.className = 'lightink-library-source-row';
      row.dataset.sourceKind = source.kind;
      const choose = button(doc, source.title, 'lightink-library-source');
      choose.prepend(createNavIcon(doc, NAV_ICON_PATHS.source));
      choose.dataset.sourceId = source.id;
      choose.title = source.url;
      choose.classList.toggle('is-active', selectedSourceId === source.id);
      if (selectedSourceId === source.id) {
        choose.setAttribute('aria-current', 'page');
      }
      choose.addEventListener('click', () => void openCatalog(source.id));
      const editLabel = source.kind === 'webdav' ? labels().editWebDav : labels().editSource;
      const edit = button(doc, '', 'lightink-library-icon-button lightink-library-source-edit');
      edit.title = editLabel;
      edit.setAttribute('aria-label', `${editLabel}: ${source.title}`);
      edit.addEventListener('click', () => openSourceForm(source));
      const remove = button(doc, '', 'lightink-library-icon-button lightink-library-source-remove');
      remove.title = labels().deleteSource;
      remove.setAttribute('aria-label', `${labels().deleteSource}: ${source.title}`);
      remove.addEventListener('click', () => void removeSource(source));
      row.append(choose, edit, remove);
      sourceList.appendChild(row);
    }
  }

  function catalogBackLabel(): string {
    if (isMobileLibraryChrome()) {
      const path = catalogPathToSelection();
      if (path.length > 1) return path[path.length - 2]?.title ?? labels().backToSources;
      return labels().backToSources;
    }
    return labels().backToShelf;
  }

  function catalogTitle(): string {
    const path = catalogPathToSelection();
    const current = path[path.length - 1];
    if (current !== undefined && current.key !== '') return current.title;
    return selectedSource()?.title ?? labels().library;
  }

  function leaveCatalog(): void {
    if (isMobileLibraryChrome()) void showSourcesList();
    else void showMyBooks();
  }

  function goCatalogBack(): void {
    if (isMobileLibraryChrome()) {
      const path = catalogPathToSelection();
      if (path.length > 1) {
        void selectCatalogNode(path[path.length - 2]!);
        return;
      }
    }
    leaveCatalog();
  }

  function placeCatalogBack(): void {
    if (isMobileLibraryChrome() && catalogActive()) {
      if (catalogBack.parentElement !== headerMain) {
        headerMain.insertBefore(catalogBack, heading);
      }
      return;
    }
    if (catalogBack.parentElement !== catalogPane) {
      catalogPane.insertBefore(catalogBack, catalogHeading);
    }
  }

  function syncSearchPlaceholder(): void {
    const l = labels();
    if (catalogActive()) {
      const name = selectedSource()?.title ?? l.sources;
      const text = l.searchCatalogPlaceholder.replace('{name}', name);
      searchInput.placeholder = text;
      searchInput.setAttribute('aria-label', text);
      return;
    }
    searchInput.placeholder = (doc.defaultView?.innerWidth ?? Infinity) <= 720 ? l.search : l.searchPlaceholder;
    searchInput.setAttribute('aria-label', l.searchPlaceholder);
  }

  function catalogFolderDisplays(): DisplayItem[] {
    if (!catalogActive() || !isMobileLibraryChrome()) return [];
    if (searchInput.value.trim() !== '') return [];
    const node = findCatalogNode(selectedCatalogKey);
    if (node === null) return [];
    const source = selectedSource();
    return node.children.flatMap((child) => {
      if (child.url === undefined) return [];
      return [
        {
          item: {
            id: `catalog-folder:${child.key}`,
            sourceId: source?.id ?? '',
            sourceKind: catalogItemKind(),
            title: child.title,
            authors: [],
            updatedAt: 0,
          },
          entry: {
            id: child.key,
            title: child.title,
            authors: [],
            links: [],
            kind: 'navigation',
            navigationUrl: child.url,
          },
          links: [],
        },
      ];
    });
  }

  function renderFolderRow(display: DisplayItem): HTMLButtonElement {
    const row = button(doc, '', 'lightink-library-item lightink-library-catalog-folder');
    row.dataset.itemId = display.item.id;
    row.setAttribute('role', 'option');
    const title = doc.createElement('span');
    title.textContent = displayBookTitle(display.item);
    row.append(
      createNavIcon(doc, NAV_ICON_PATHS.folder),
      title,
      createNavIcon(doc, NAV_ICON_PATHS.chevron, 'lightink-library-collapse-chevron'),
    );
    row.addEventListener('click', () => void openSelected(display));
    return row;
  }

  function renderCatalogTree(): void {
    catalogTree.replaceChildren();
    const backLabel = catalogBackLabel();
    const label = doc.createElement('span');
    label.className = 'lightink-library-back-to-shelf-label';
    label.textContent = backLabel;
    catalogBack.replaceChildren(
      createNavIcon(
        doc,
        isMobileLibraryChrome() ? NAV_ICON_PATHS.chevronLeft : NAV_ICON_PATHS.library,
      ),
      label,
    );
    catalogBack.title = backLabel;
    catalogBack.setAttribute('aria-label', backLabel);
    placeCatalogBack();
    catalogHeading.textContent = selectedSource()?.title ?? labels().library;
    catalogPane.setAttribute('aria-label', catalogHeading.textContent);
    if (catalogActive()) heading.textContent = catalogTitle();
    if (catalogRoot === null) return;
    const appendNode = (node: CatalogTreeNode, depth: number): void => {
      const wrapper = doc.createElement('div');
      wrapper.className = 'lightink-library-catalog-node lightink-library-custom-group';
      wrapper.dataset.catalogKey = node.key;
      wrapper.style.setProperty('--lightink-group-depth', String(depth));
      const row = doc.createElement('div');
      row.className = 'lightink-library-custom-group-row';
      const toggle = button(doc, '', 'lightink-library-group-toggle');
      toggle.appendChild(
        createNavIcon(doc, NAV_ICON_PATHS.chevron, 'lightink-library-collapse-chevron'),
      );
      const expandable = !node.loaded || node.children.length > 0;
      toggle.disabled = !expandable;
      toggle.classList.toggle('is-expanded', node.expanded);
      toggle.setAttribute('aria-label', node.title);
      toggle.setAttribute('aria-expanded', String(node.expanded));
      toggle.addEventListener('click', (event) => {
        event.stopPropagation();
        void toggleCatalogNode(node);
      });
      const choose = button(doc, node.title, 'lightink-library-group');
      choose.prepend(createNavIcon(doc, depth === 0 ? NAV_ICON_PATHS.source : NAV_ICON_PATHS.folder));
      if (node.url !== undefined) choose.dataset.navigationUrl = node.url;
      choose.dataset.catalogKey = node.key;
      const active = selectedCatalogKey === node.key;
      choose.classList.toggle('is-active', active);
      if (active) choose.setAttribute('aria-current', 'true');
      choose.addEventListener('click', () => void selectCatalogNode(node));
      row.append(toggle, choose);
      wrapper.appendChild(row);
      catalogTree.appendChild(wrapper);
      if (node.expanded) {
        for (const child of node.children) appendNode(child, depth + 1);
      }
    };
    appendNode(catalogRoot, 0);
  }

  async function selectCatalogNode(node: CatalogTreeNode): Promise<void> {
    catalogSearchSnapshot = null;
    if (!node.loaded) {
      await loadFeed(node.url);
      return;
    }
    selectedCatalogKey = node.key;
    currentUrl = node.url;
    items = node.publications;
    selected = null;
    lastAction = () => loadFeed(node.url);
    syncCatalogTrail();
    renderCatalogTree();
    renderBreadcrumbs();
    renderItems();
    renderDetail();
    syncPageChrome();
  }

  async function toggleCatalogNode(node: CatalogTreeNode): Promise<void> {
    if (!node.loaded) {
      await selectCatalogNode(node);
      return;
    }
    if (node.children.length === 0) return;
    node.expanded = !node.expanded;
    renderCatalogTree();
  }

  function renderBreadcrumbs(): void {
    breadcrumbs.replaceChildren();
    const source = selectedSource();
    const hidePath = isMobileLibraryChrome() || trail.length === 0;
    if (source !== undefined && !hidePath) {
      const rootCrumb = button(doc, source.title);
      rootCrumb.addEventListener('click', () => {
        if (catalogRoot !== null) void selectCatalogNode(catalogRoot);
        else void openCatalog(source.id);
      });
      breadcrumbs.appendChild(rootCrumb);
      for (const [index, crumb] of trail.entries()) {
        const separator = doc.createElement('span');
        separator.textContent = '/';
        const crumbButton = button(doc, crumb.title);
        crumbButton.addEventListener('click', () => {
          const node = findCatalogNode(catalogNodeKey(crumb.url));
          if (node !== null) {
            void selectCatalogNode(node);
            return;
          }
          trail.splice(index + 1);
          void loadFeed(crumb.url);
        });
        breadcrumbs.append(separator, crumbButton);
      }
    }
    breadcrumbs.hidden = hidePath || breadcrumbs.childElementCount === 0;
    previousButton.disabled = feed?.previousUrl == null || feed.previousUrl === '';
    nextButton.disabled = feed?.nextUrl == null || feed.nextUrl === '';
    pager.hidden = previousButton.disabled && nextButton.disabled;
    navigation.hidden = breadcrumbs.hidden && pager.hidden;
  }

  interface WallJacketSlot {
    id: string;
    title: string;
    coverless: boolean;
  }

  let wallJacketSlots: WallJacketSlot[] = [];
  let wallJacketFaces = new Map<string, PlacedJacket>();

  function assignCoverlessFaces(): void {
    const coverless = wallJacketSlots.filter((slot) => slot.coverless);
    const faces = placeJacketFaces(coverless.map((slot) => slot.title));
    wallJacketFaces = new Map();
    coverless.forEach((slot, index) => {
      const face = faces[index];
      if (face !== undefined) wallJacketFaces.set(slot.id, face);
    });
  }

  function syncWallJacketFaces(shown: readonly DisplayItem[], heroId: string | null): void {
    wallJacketSlots = [];
    // The reading card is also visible on the shelf, so count its artwork first.
    const hero = heroId === null ? undefined : shown.find(({ item }) => item.id === heroId);
    for (const display of hero === undefined ? shown : [hero, ...shown.filter((book) => book !== hero)]) {
      wallJacketSlots.push({
        id: display.item.id,
        title: displayBookTitle(display.item),
        coverless: safeCoverUrl(display.item, sources) === undefined,
      });
    }
    assignCoverlessFaces();
  }

  function wallJacketCover(itemId: string): HTMLElement | null {
    for (const row of itemList.querySelectorAll<HTMLElement>('.lightink-library-item--cover')) {
      if (row.dataset.itemId !== itemId) continue;
      return row.querySelector<HTMLElement>('.lightink-library-cover--jacket');
    }
    return null;
  }

  function paintPlacedJacket(itemId: string, face: PlacedJacket): void {
    const cover = wallJacketCover(itemId);
    if (cover === null) return;
    cover.style.setProperty('--lightink-library-jacket-hue', String(face.hue));
    cover.dataset.jacketPalette = String(jacketPaletteIndex(face.hue));
    cover.dataset.jacketMotif = face.motif;
  }

  /**
   * A failed image joins the coverless row. Repaint every jacket already on
   * the wall, including books after the failure: their faces were placed
   * while this slot still counted as a picture.
   */
  function adoptFailedCover(item: LibraryItem): void {
    const slot = wallJacketSlots.find((entry) => entry.id === item.id);
    if (slot === undefined) return;
    slot.coverless = true;
    assignCoverlessFaces();
    for (const [id, face] of wallJacketFaces) {
      if (id === item.id) continue;
      paintPlacedJacket(id, face);
    }
  }

  function appendCover(cover: HTMLElement, display: DisplayItem, plainJacket = false): void {
    cover.setAttribute('aria-hidden', 'true');
    const coverUrl = safeCoverUrl(display.item, sources);
    if (coverUrl !== undefined) {
      const image = doc.createElement('img');
      image.src = coverUrl;
      image.alt = '';
      image.loading = 'lazy';
      image.referrerPolicy = 'no-referrer';
      image.classList.add('lightink-library-cover-img');
      image.addEventListener('load', () => image.classList.add('is-loaded'));
      image.addEventListener('error', () => {
        image.remove();
        adoptFailedCover(display.item);
        appendJacket(cover, display.item, plainJacket);
      });
      cover.appendChild(image);
    } else {
      appendJacket(cover, display.item, plainJacket);
    }
    appendCoverFinish(cover, display.item);
  }

  /**
   * 纸光（v4）：书封收尾层——纸面高光/内框、格式徽标。
   * 纯装饰（aria-hidden），不参与封面内容布局；图片封面同样获得实体纸感。
   */
  function appendCoverFinish(cover: HTMLElement, item: LibraryItem): void {
    const glaze = doc.createElement('span');
    glaze.className = 'lightink-library-cover-glaze';
    glaze.setAttribute('aria-hidden', 'true');
    cover.appendChild(glaze);
    const extension = item.extension?.trim();
    if (extension !== undefined && extension !== '') {
      const kind = doc.createElement('span');
      kind.className = 'lightink-library-cover-kind';
      kind.setAttribute('aria-hidden', 'true');
      kind.textContent = extension.toUpperCase();
      cover.appendChild(kind);
    }
  }

  /**
   * Books without artwork get a typeset jacket (title + author on a hue keyed
   * to the title) instead of a grey tile with one letter. Small covers (rows,
   * continue strip) use a shorter, single-line treatment.
   */
  function appendJacket(cover: HTMLElement, item: LibraryItem, plain = false): void {
    const title = displayBookTitle(item);
    const base = { hue: jacketHue(title), motif: jacketMotif(title) };
    const placed = !plain || cover.classList.contains('lightink-library-cover--thumb')
      ? (wallJacketFaces.get(item.id) ?? base)
      : base;
    const initial = extractCoverInitial(title);
    cover.classList.add('lightink-library-cover--jacket');
    cover.style.setProperty('--lightink-library-jacket-hue', String(placed.hue));
    cover.dataset.jacketPalette = String(jacketPaletteIndex(placed.hue));
    cover.dataset.jacketMotif = placed.motif;
    cover.dataset.coverInitial = initial;
    // Only the title is printed on a thumbnail. Keep the text out of the option name.
    if (plain) {
      cover.dataset.coverLabel = title || initial;
      return;
    }
    // R4：4 套出版装帧无封面构图（band/split/frame/seal）+ 左侧书脊光影压痕，移除生硬 LIGHTINK 硬水印。
    const spine = doc.createElement('span');
    spine.className = 'lightink-library-cover-spine';
    spine.setAttribute('aria-hidden', 'true');
    cover.appendChild(spine);
    const motif = doc.createElement('span');
    motif.className = 'lightink-library-cover-motif';
    motif.setAttribute('aria-hidden', 'true');
    cover.appendChild(motif);
    // Decorative like an <img alt="">: the row text already names the book.
    const jacketTitle = doc.createElement('span');
    jacketTitle.className = 'lightink-library-cover-jacket-title';
    jacketTitle.setAttribute('aria-hidden', 'true');
    jacketTitle.textContent = title === '' ? '?' : title;
    // CJK needs roughly twice the horizontal space of Latin characters.
    const units = title.replace(/[^\x00-\xff]/gu, 'xx').length;
    if (units > 24) cover.dataset.titleLength = 'long';
    else if (units > 12) cover.dataset.titleLength = 'medium';
    jacketTitle.dataset.coverInitial = initial;
    cover.appendChild(jacketTitle);
    const author = itemAuthors(item)[0];
    if (author !== undefined && author !== '') {
      const jacketAuthor = doc.createElement('span');
      jacketAuthor.className = 'lightink-library-cover-jacket-author';
      jacketAuthor.setAttribute('aria-hidden', 'true');
      jacketAuthor.textContent = author;
      cover.appendChild(jacketAuthor);
    }
  }

  function appendImportedProgress(
    row: HTMLElement,
    text: HTMLElement,
    display: DisplayItem,
    options: { readonly continueCue: boolean },
  ): void {
    const shelfProgress = progressFor(display);
    if (shelfProgress === null) return;
    row.dataset.progressStatus = shelfProgress.status;
    const fill = coverProgressFillPercent(shelfProgress);
    if (fill !== null) {
      row.dataset.progressFill = String(fill);
      row.style.setProperty('--lightink-library-progress-fill', `${fill}%`);
    }
    const shortHomeProgress = activeSection === 'shelf' && !catalogActive();
    const progressText = shortHomeProgress
      ? homeProgressLabel(shelfProgress)
      : progressLabel(shelfProgress);
    if (progressText !== '') {
      const progress = doc.createElement('span');
      progress.className = 'lightink-library-item-progress';
      progress.textContent = progressText;
      progress.title = progressText;
      text.appendChild(progress);
    }
    if (!shortHomeProgress && shelfProgress.status === 'in-progress' && options.continueCue) {
      const cue = doc.createElement('span');
      cue.className = 'lightink-library-item-continue';
      cue.textContent = labels().continueReading;
      text.appendChild(cue);
    }
  }

  async function addItemToGroup(groupId: string, itemId: string): Promise<void> {
    if (memberships.some((entry) => entry.groupId === groupId && entry.itemId === itemId)) return;
    try {
      if (deps.library.setGroupMember === undefined) return;
      await deps.library.setGroupMember(groupId, itemId, true);
      memberships.push({ groupId, itemId });
      renderItems();
      deps.onLocalChange?.();
    } catch (error) {
      notifyError(error);
    }
  }

  /**
   * 手动「标为读完 / 标为在读」：经 library-progress 的 helper 写回
   * ReadingProgress（保持 v2 形状、刷新 updatedAt），随后与其它本地
   * 元数据变更一样通知调度同步，并立即重投影书架。
   */
  function applyReadingStatus(display: DisplayItem, status: 'finished' | 'in-progress'): void {
    const storage = continueStorage();
    if (storage === null) return;
    if (!setLibraryProgressStatus(storage, display.item, status)) return;
    deps.onLocalChange?.();
    refreshSmartGroups();
    renderGroups();
    renderContinueBar();
    renderItems();
    renderDetail();
  }

  function canTranslateDisplay(display: DisplayItem): boolean {
    const path = display.item.localPath;
    return (
      deps.bookTranslation !== undefined &&
      isLocalItem(display.item) &&
      path != null &&
      path !== '' &&
      bookTranslationSupported(display.item.extension)
    );
  }

  function launchBookTranslation(display: DisplayItem): void {
    const path = display.item.localPath;
    if (path == null || path === '' || deps.bookTranslation === undefined) {
      return;
    }
    void deps.bookTranslation.launch({
      path,
      title: display.item.title,
      extension: display.item.extension ?? '',
    });
  }

  /** Items that open another surface get an ellipsis so the next step is visible. */
  function marksNextStep(label: string): string {
    return label.endsWith('…') ? label : `${label}…`;
  }

  function menuSeparator(id: string): MenuItem {
    return { id, label: '', separator: true, action: () => undefined };
  }

  function openItemCollectionMenu(
    display: DisplayItem,
    position: { x: number; y: number },
    trigger?: HTMLElement,
  ): void {
    // 右键菜单保持短：分组走「加入分组」打开既有勾选对话框，不把全部分组摊平
    // 进菜单。动作分成阅读、整理、移出；整理项标出还会进入下一步。
    const custom = flattenedCustomGroups();
    const reading: MenuItem[] = [
      {
        id: 'details',
        label: labels().details,
        action: () => {
          void selectItem(display);
        },
      },
    ];
    const shelfProgress = progressFor(display);
    if (shelfProgress?.status === 'in-progress' || shelfProgress?.status === 'finished') {
      reading.push({
        id: 'progress-status',
        label:
          shelfProgress.status === 'finished' ? labels().markInProgress : labels().markFinished,
        action: () => {
          applyReadingStatus(
            display,
            shelfProgress.status === 'finished' ? 'in-progress' : 'finished',
          );
        },
      });
    }
    if (canTranslateDisplay(display)) {
      const path = display.item.localPath ?? '';
      const status = deps.bookTranslation?.statusFor(path);
      const resumable = status?.phase === 'paused' || status?.phase === 'error';
      if (aiConfigured) {
        reading.push({
          id: 'translate-book',
          label: translate(
            deps.getLocale(),
            resumable ? 'library.translate.resume' : 'library.translate.entry',
          ),
          action: () => launchBookTranslation(display),
        });
      } else {
        // R3：未配置不再隐藏入口——徽标点明缺前置条件，点击进配置向导；
        // 配置事件后既有重绘链路把这一项转成正常翻译入口。
        reading.push({
          id: 'translate-book',
          label: translate(deps.getLocale(), 'library.translate.entry'),
          badge: translate(deps.getLocale(), 'library.translate.needsConfig'),
          action: () => {
            openAiConfigWizard(doc, {
              labels: () =>
                aiWizardLabels((key, vars) => translate(deps.getLocale(), key, vars)),
              themeHost: root,
            });
          },
        });
      }
    }
    const organize: MenuItem[] = [];
    if (deps.library.setItemTags !== undefined) {
      organize.push({
        id: 'tags',
        label: marksNextStep(labels().manageTags),
        action: () => openTagDialog({ kind: 'assign', itemId: display.item.id }),
      });
    }
    if (custom.length === 0) {
      organize.push({
        id: 'add',
        label: marksNextStep(labels().addToGroup),
        action: () => {
          pendingAddItemId = display.item.id;
          openGroupEditor({ kind: 'create' });
        },
      });
    } else {
      organize.push({
        id: 'add',
        label: marksNextStep(labels().addToGroup),
        action: () => {
          openMembershipEditor(display.item.id);
        },
      });
      organize.push({
        id: 'new',
        label: marksNextStep(labels().newGroup),
        action: () => {
          pendingAddItemId = display.item.id;
          openGroupEditor({ kind: 'create' });
        },
      });
    }
    const removal: MenuItem[] = [];
    if (canRemoveFromLibrary(display)) {
      removal.push({
        id: 'remove',
        label: labels().remove,
        action: () => {
          void removeItem(display.item);
        },
      });
    }
    const items: MenuItem[] = [...reading];
    if (organize.length > 0) {
      items.push(menuSeparator('sep-organize'), ...organize);
    }
    if (removal.length > 0) {
      items.push(menuSeparator('sep-remove'), ...removal);
    }
    createContextMenu(items, position, doc, { trigger });
  }

  function createItemMenuButton(display: DisplayItem): HTMLButtonElement {
    const menuButton = button(doc, '', 'lightink-library-icon-button lightink-library-item-menu');
    menuButton.append(createIcon(doc, 'more'));
    const title = displayBookTitle(display.item);
    menuButton.setAttribute('aria-label', `${labels().itemMenu}: ${title === '' ? labels().open : title}`);
    menuButton.setAttribute('aria-haspopup', 'menu');
    menuButton.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const rect = menuButton.getBoundingClientRect();
      openItemCollectionMenu(display, { x: rect.left, y: rect.bottom + 5 }, menuButton);
    });
    return menuButton;
  }

  function closeMembershipEditor(): void {
    membershipItemId = null;
    membershipBatchItemIds = null;
    membershipOverlay.hidden = true;
    header.removeAttribute('inert');
    body.removeAttribute('inert');
    restoreFormOrigin(membershipOverlay, multiSelectActive ? batchSelectAllBtn : addGroupButton);
  }

  function openBatchMembershipEditor(itemIds: readonly string[]): void {
    const custom = flattenedCustomGroups();
    if (custom.length === 0) {
      deps.notify(labels().noCustomGroups, 'warning');
      return;
    }
    membershipItemId = null;
    membershipBatchItemIds = [...itemIds];
    membershipTitle.textContent = labels().batchGroupTitle.replace(
      '{count}',
      String(itemIds.length),
    );
    membershipTitle.id = 'lightink-library-membership-title';
    membershipForm.setAttribute('aria-labelledby', membershipTitle.id);
    membershipForm.removeAttribute('aria-label');
    membershipOptions.replaceChildren();
    for (const entry of custom) {
      const label = doc.createElement('label');
      label.style.setProperty('--lightink-group-depth', String(entry.depth));
      const checkbox = doc.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.name = 'membership';
      checkbox.value = entry.group.id;
      let hits = 0;
      for (const itemId of itemIds) {
        if (memberships.some((m) => m.itemId === itemId && m.groupId === entry.group.id)) {
          hits += 1;
        }
      }
      const allAssigned = itemIds.length > 0 && hits === itemIds.length;
      const partialAssigned = hits > 0 && hits < itemIds.length;
      checkbox.checked = allAssigned;
      checkbox.indeterminate = partialAssigned;
      checkbox.dataset.mixed = partialAssigned ? 'true' : 'false';
      const text = doc.createElement('span');
      text.textContent = entry.group.name;
      label.append(checkbox, text);
      membershipOptions.appendChild(label);
    }
    membershipSave.textContent = labels().saveGroups;
    membershipCancel.textContent = labels().cancel;
    membershipDismiss.title = labels().cancel;
    membershipDismiss.setAttribute('aria-label', labels().cancel);
    rememberFormOrigin(membershipOverlay);
    mountLibraryOverlay(membershipOverlay, root);
    membershipOverlay.hidden = false;
    header.setAttribute('inert', '');
    body.setAttribute('inert', '');
    membershipOptions.querySelector<HTMLInputElement>('input')?.focus();
  }

  function openMembershipEditor(itemId: string): void {
    const custom = flattenedCustomGroups();
    const display = items.find((candidate) => candidate.item.id === itemId);
    const canPin =
      display !== undefined &&
      isManagedItem(display.item) &&
      deps.library.setOfflinePinned !== undefined;
    if (custom.length === 0 && !canPin) {
      deps.notify(labels().noCustomGroups, 'warning');
      return;
    }
    membershipBatchItemIds = null;
    membershipItemId = itemId;
    membershipTitle.textContent = `${labels().organizeBook}: ${
      display === undefined ? '' : displayBookTitle(display.item)
    }`;
    membershipTitle.id = 'lightink-library-membership-title';
    membershipForm.setAttribute('aria-labelledby', membershipTitle.id);
    membershipForm.removeAttribute('aria-label');
    membershipOptions.replaceChildren();
    if (canPin && display !== undefined) {
      const pinLabel = doc.createElement('label');
      pinLabel.className = 'lightink-library-membership-offline';
      const pin = doc.createElement('input');
      pin.type = 'checkbox';
      pin.name = 'offlinePinned';
      pin.checked = display.item.offlinePinned === true;
      const text = doc.createElement('span');
      text.textContent = labels().keepOffline;
      pinLabel.append(pin, text);
      membershipOptions.appendChild(pinLabel);
    }
    const assigned = new Set(
      memberships.filter((entry) => entry.itemId === itemId).map((entry) => entry.groupId),
    );
    for (const entry of custom) {
      const label = doc.createElement('label');
      label.style.setProperty('--lightink-group-depth', String(entry.depth));
      const checkbox = doc.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.name = 'membership';
      checkbox.value = entry.group.id;
      checkbox.checked = assigned.has(entry.group.id);
      const text = doc.createElement('span');
      text.textContent = entry.group.name;
      label.append(checkbox, text);
      membershipOptions.appendChild(label);
    }
    membershipSave.textContent = labels().saveGroups;
    membershipCancel.textContent = labels().cancel;
    membershipDismiss.title = labels().cancel;
    membershipDismiss.setAttribute('aria-label', labels().cancel);
    rememberFormOrigin(membershipOverlay);
    mountLibraryOverlay(membershipOverlay, root);
    membershipOverlay.hidden = false;
    header.setAttribute('inert', '');
    body.setAttribute('inert', '');
    membershipOptions.querySelector<HTMLInputElement>('input')?.focus();
  }

  function tagFilterChip(tag: LibraryTag): HTMLButtonElement {
    const chip = button(doc, tag.name, 'lightink-library-tag-chip');
    chip.dataset.tagId = tag.id;
    chip.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      applyTagFilter(tag.id);
    });
    return chip;
  }

  function renderCoverCard(
    display: DisplayItem,
    options: { readonly selectOnClick?: boolean } = {},
  ): HTMLElement {
    const shelfWall = activeSection === 'shelf' && !catalogActive();
    const listMode = shelfWall && shelfViewMode === 'list';
    const row = button(
      doc,
      '',
      listMode
        ? 'lightink-library-item lightink-library-item--list'
        : 'lightink-library-item lightink-library-item--cover',
    );
    row.dataset.itemId = display.item.id;
    row.dataset.bookKind = classifyLibraryKind(display.item);
    row.title = displayBookTitle(display.item);
    row.setAttribute('role', 'option');
    const checkedHere = shelfWall && multiSelectActive && selectedIds.has(display.item.id);
    const selectedHere =
      checkedHere || (options.selectOnClick === true && selected?.item.id === display.item.id);
    row.setAttribute('aria-selected', selectedHere ? 'true' : 'false');
    row.classList.toggle('is-selected', selectedHere);
    row.classList.toggle('is-checked', checkedHere);
    row.setAttribute('aria-keyshortcuts', 'G');
    row.draggable = !multiSelectActive;
    if (shelfWall && multiSelectActive) {
      const check = doc.createElement('span');
      check.className = 'lightink-library-select-check';
      check.setAttribute('aria-hidden', 'true');
      check.textContent = checkedHere ? '✓' : '';
      row.appendChild(check);
    }
    const cover = doc.createElement('div');
    cover.className = listMode
      ? 'lightink-library-cover lightink-library-cover--thumb'
      : 'lightink-library-cover';
    appendCover(cover, display, listMode);
    const text = doc.createElement('span');
    text.className = 'lightink-library-item-text';
    const title = doc.createElement('strong');
    title.textContent = displayBookTitle(display.item);
    text.append(title);
    if (listMode) {
      const authorsEl = doc.createElement('span');
      authorsEl.className = 'lightink-library-list-author';
      authorsEl.textContent = itemAuthors(display.item).join(', ') || '—';
      const formatEl = doc.createElement('span');
      formatEl.className = 'lightink-library-list-format';
      const ext = display.item.extension?.trim();
      formatEl.textContent = ext !== undefined && ext !== '' ? ext.toUpperCase() : '';
      const progressSlot = doc.createElement('span');
      progressSlot.className = 'lightink-library-list-progress';
      appendImportedProgress(row, progressSlot, display, { continueCue: false });
      row.append(cover, text, authorsEl, formatEl, progressSlot);
    } else {
      const metaParts = shelfWall
        ? []
        : [itemAuthors(display.item).join(', '), display.item.series].filter(
            (part): part is string => typeof part === 'string' && part !== '',
          );
      if (metaParts.length > 0) {
        const meta = doc.createElement('span');
        meta.textContent = metaParts.join(' · ');
        text.appendChild(meta);
      }
      if (shelfWall) {
        const caption = doc.createElement('span');
        caption.className = 'lightink-library-cover-caption';
        const extension = display.item.extension?.trim();
        if (extension) {
          const format = doc.createElement('span');
          format.className = 'lightink-library-cover-format';
          format.textContent = extension.toUpperCase();
          caption.append(format);
        }
        appendImportedProgress(row, caption, display, { continueCue: false });
        if (caption.childElementCount > 0) text.append(caption);
      } else {
        appendImportedProgress(row, text, display, { continueCue: false });
      }
      row.append(cover, text);
    }
    const shell = doc.createElement('div');
    shell.className = listMode
      ? 'lightink-library-item-shell lightink-library-item-shell--list'
      : 'lightink-library-item-shell';
    shell.dataset.itemId = display.item.id;
    shell.classList.toggle('is-checked', checkedHere);
    shell.append(row, createItemMenuButton(display));
    shell.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      event.stopPropagation();
      openItemCollectionMenu(display, { x: event.clientX, y: event.clientY });
    });
    shell.addEventListener('keydown', (event) => {
      if (event.key.toLocaleLowerCase() === 'g' && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        event.stopPropagation();
        openMembershipEditor(display.item.id);
      }
    });
    const assignedTags =
      catalogActive() || shelfWall ? [] : tagsForItem(display.item.id);
    if (assignedTags.length > 0) {
      const strip = doc.createElement('div');
      strip.className = 'lightink-library-item-tags';
      const shown = assignedTags.slice(0, TAG_CHIP_LIMIT);
      for (const tag of shown) strip.appendChild(tagFilterChip(tag));
      const hiddenTags = assignedTags.slice(TAG_CHIP_LIMIT);
      if (hiddenTags.length > 0) {
        const more = button(
          doc,
          `+${hiddenTags.length}`,
          'lightink-library-tag-chip lightink-library-tag-chip--more',
        );
        more.dataset.tagOverflow = String(hiddenTags.length);
        more.title = labels().tagsOverflow.replace('{count}', String(hiddenTags.length));
        const rest = doc.createElement('span');
        rest.className = 'lightink-library-tag-chip-rest';
        rest.hidden = true;
        for (const tag of hiddenTags) rest.appendChild(tagFilterChip(tag));
        more.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          rest.hidden = !rest.hidden;
        });
        strip.append(more, rest);
      }
      shell.appendChild(strip);
    }
    // 长按先于 click/contextmenu 绑定：触发后吞掉紧随的合成 click/原生
    // contextmenu（at-target 阶段按注册顺序派发），避免误打开书或菜单双开。
    // 按住期间 .is-pressing 洗色反馈（onPressStart/Cancel，T3）。
    bindLongPress(row, {
      onLongPress: (position) => openItemCollectionMenu(display, position),
      onPressStart: () => {
        row.classList.add('is-pressing');
      },
      onPressCancel: () => {
        row.classList.remove('is-pressing');
      },
    });
    if (options.selectOnClick === true) {
      row.addEventListener('click', () => void selectItem(display));
      row.addEventListener('dblclick', () => void openSelected(display));
    } else {
      row.addEventListener('click', (event) => {
        if (shelfWall) {
          if (event.shiftKey) {
            event.preventDefault();
            handleShelfCardSelection(display.item.id, 'range');
            return;
          }
          if (event.ctrlKey || event.metaKey || multiSelectActive) {
            event.preventDefault();
            handleShelfCardSelection(display.item.id, 'toggle');
            return;
          }
        }
        void openSelected(display);
      });
    }
    row.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      event.stopPropagation();
      openItemCollectionMenu(display, { x: event.clientX, y: event.clientY });
    });
    row.addEventListener('keydown', (event) => {
      if (shelfWall && event.key === ' ' && (multiSelectActive || event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        event.stopPropagation();
        handleShelfCardSelection(display.item.id, event.shiftKey ? 'range' : 'toggle');
        return;
      }
      if (
        event.key.toLocaleLowerCase() === 'i' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        event.preventDefault();
        event.stopPropagation();
        if (selected?.item.id === display.item.id && !detail.hidden) {
          closeDetail();
        } else {
          void selectItem(display);
        }
        return;
      }
      if (event.key.toLocaleLowerCase() === 'g' && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        event.stopPropagation();
        openMembershipEditor(display.item.id);
      }
    });
    row.addEventListener('dragstart', (event) => {
      event.dataTransfer?.setData('application/x-lightink-library-item', display.item.id);
      event.dataTransfer?.setData('text/plain', display.item.title);
      if (event.dataTransfer !== null) event.dataTransfer.effectAllowed = 'copy';
    });
    return shell;
  }

  function renderContinueBar(): void {
    continueHost.replaceChildren();
    if (
      activeSection !== 'shelf' ||
      shelfHomeFiltered() ||
      multiSelectActive ||
      status.dataset.status === 'error' ||
      status.dataset.status === 'loading'
    ) {
      continueHost.hidden = true;
      return;
    }
    const latest = latestInProgress();
    const fingerprint = latest === null ? null : continueFingerprint(latest);
    if (latest === null || fingerprint === null || fingerprint === dismissedContinue) {
      continueHost.hidden = true;
      return;
    }
    const progress = progressFor(latest);
    const open = button(doc, '', 'lightink-library-continue-open');
    const titleText = displayBookTitle(latest.item);
    open.title = titleText;
    open.dataset.itemId = latest.item.id;
    if (progress !== null) open.dataset.progressStatus = progress.status;
    open.setAttribute('aria-label', `${labels().continueReading}: ${titleText}`);
    const cover = doc.createElement('div');
    cover.className = 'lightink-library-cover';
    appendCover(cover, latest, true);
    const text = doc.createElement('span');
    text.className = 'lightink-library-item-text';
    const cue = doc.createElement('span');
    cue.className = 'lightink-library-resume-label';
    cue.append(createIcon(doc, 'book'), labels().continueReading);
    const title = doc.createElement('strong');
    title.textContent = titleText;
    text.append(cue, title);
    const context = [itemAuthors(latest.item)[0]?.trim(), latest.item.extension?.trim().toUpperCase()]
      .filter(Boolean).join(' · ');
    if (context) {
      const line = doc.createElement('span');
      line.className = 'lightink-library-continue-context';
      line.textContent = context;
      line.title = context;
      text.append(line);
    }
    if (progress !== null) {
      const progressText = homeProgressLabel(progress);
      if (progressText !== '') {
        const meta = doc.createElement('span');
        meta.className = 'lightink-library-item-progress';
        meta.textContent = progressText;
        meta.title = progressText;
        text.appendChild(meta);
      }
      const fill = coverProgressFillPercent(progress);
      if (fill !== null) {
        const meterRow = doc.createElement('span');
        meterRow.className = 'lightink-library-continue-meter-row';
        meterRow.setAttribute('aria-hidden', 'true');
        const meter = doc.createElement('span');
        meter.className = 'lightink-library-continue-meter';
        const bar = doc.createElement('i');
        bar.style.width = `${fill}%`;
        meter.append(bar);
        const pct = doc.createElement('span');
        pct.className = 'lightink-library-continue-percent';
        pct.textContent = `${Math.round(fill)}%`;
        meterRow.append(meter);
        // A percentage-only record already has a localized label beside the bar.
        if (positionLabel(progress) !== '') meterRow.append(pct);
        text.append(meterRow);
      }
    }
    open.append(cover, text);
    open.addEventListener('click', () => void openSelected(latest));
    open.addEventListener('keydown', (event) => {
      if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.key.toLowerCase() !== 'i') return;
      event.preventDefault();
      void selectItem(latest);
    });
    open.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      event.stopPropagation();
      openItemCollectionMenu(latest, { x: event.clientX, y: event.clientY });
    });
    bindLongPress(open, {
      onLongPress: (position) => openItemCollectionMenu(latest, position),
    });
    // The cover and the primary action open the same book. The secondary actions
    // are separate buttons so keyboard and touch users can reach them directly.
    const aside = doc.createElement('div');
    aside.className = 'lightink-library-continue-aside';
    const inProgressTotal = shelfGroupCount('in-progress');
    if (inProgressTotal > 1) {
      const readingAllBtn = button(
        doc,
        `${groupLabel(labels(), 'in-progress')} · ${inProgressTotal}`,
        'lightink-library-continue-reading-all',
      );
      readingAllBtn.title = `${groupLabel(labels(), 'in-progress')} · ${inProgressTotal}`;
      readingAllBtn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        selectShelfGroup('in-progress');
      });
      readingAllBtn.append(createIcon(doc, 'chevronRight'));
      aside.append(readingAllBtn);
    }
    const actionCluster = doc.createElement('div');
    actionCluster.className = 'lightink-library-continue-actions';
    const detailsBtn = button(
      doc,
      labels().details,
      'lightink-library-continue-details',
    );
    detailsBtn.title = `${labels().details}: ${titleText}`;
    detailsBtn.setAttribute('aria-label', `${labels().details}: ${titleText}`);
    detailsBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      void selectItem(latest);
    });
    const continueCue = button(doc, labels().continueShort, 'lightink-library-continue-cue');
    continueCue.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      void openSelected(latest);
    });
    continueCue.append(createIcon(doc, 'arrowRight'));
    actionCluster.append(continueCue, detailsBtn);
    const dismiss = button(doc, '', 'lightink-library-icon-button lightink-library-continue-dismiss');
    dismiss.append(createIcon(doc, 'close'));
    dismiss.title = labels().dismissContinue;
    dismiss.setAttribute('aria-label', labels().dismissContinue);
    dismiss.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const origin = captureShelfFocus(latest.item.id);
      dismissedContinue = fingerprint;
      writeDismissedContinue(fingerprint);
      renderItems();
      if (origin !== null) restoreShelfFocus(origin);
    });
    aside.prepend(createItemMenuButton(latest), dismiss);
    continueHost.append(open, actionCluster, aside);
    continueHost.hidden = false;
  }

  /** 非空本地书墙不再末尾渲染虚线导入磁贴（R10）：仅空书库呈现引导卡，非空书库由顶栏导入按钮与拖放承担。 */
  function shouldShowHomeEmpty(filtered: boolean): boolean {
    return !filtered && activeSection === 'shelf' && !catalogActive() && items.length === 0;
  }

  /** 空书库引导：导入本地书籍或添加书库源，不显示空骨架。 */
  function renderHomeEmpty(): HTMLElement {
    const card = doc.createElement('div');
    card.className = 'lightink-library-home-empty';
    const art = doc.createElement('div');
    art.className = 'lightink-library-empty-art';
    art.setAttribute('aria-hidden', 'true');
    const title = doc.createElement('h2');
    title.textContent = labels().homeEmptyTitle;
    const hint = doc.createElement('p');
    hint.textContent = labels().homeEmptyHint;
    const actions = doc.createElement('div');
    actions.className = 'lightink-library-home-empty-actions';
    const importButton = button(doc, labels().importLocal, 'lightink-library-primary');
    importButton.dataset.libraryAction = 'empty-import';
    importButton.addEventListener('click', () => void importLocalBook());
    const sourceButton = button(doc, labels().homeAddSource);
    sourceButton.dataset.libraryAction = 'empty-source';
    sourceButton.addEventListener('click', () => {
      void showSourcesList().then(() => openSourceForm());
    });
    importButton.prepend(createIcon(doc, 'plus'));
    sourceButton.prepend(createIcon(doc, 'cloud'));
    actions.append(importButton, sourceButton);
    card.append(art, title, hint, actions);
    if (emptyFailure !== '') {
      const failure = doc.createElement('p');
      failure.className = 'lightink-library-home-empty-error';
      failure.dataset.libraryEmptyError = '';
      failure.textContent = emptyFailure;
      card.append(failure);
    }
    return card;
  }

  function renderItems(): void {
    if (
      activeSection === 'shelf' &&
      shelfSearchEpoch !== 0 &&
      shelfSearchEpoch === requestGeneration
    ) {
      showPendingWallHeading();
      renderContinueBar();
      syncShelfControls();
      syncBatchBar();
      renderActiveFiltersBar(0);
      itemList.replaceChildren();
      return;
    }
    if (activeSection === 'shelf') {
      if (items.length > 0) emptyFailure = '';
      renderContinueBar();
      syncWallHeading();
      const unfilteredShelf =
        searchInput.value.trim() === '' &&
        selectedGroup === 'all' &&
        selectedCustomGroupId === null &&
        selectedSmartGroupId === null &&
        selectedTagId === null &&
        !catalogActive();
      shelfHeadTitle.textContent = continueHost.hidden ? labels().myBooks : labels().otherBooks;
      shelfHead.hidden = !unfilteredShelf || status.hidden === false || items.length === 0;
    }
    const shown = visibleItems();
    syncShelfControls();
    renderActiveFiltersBar(shown.length);
    syncBatchBar();
    itemList.replaceChildren();
    if (!status.hidden && shown.length === 0) {
      return;
    }
    const folders = catalogFolderDisplays();
    if (shown.length === 0) {
      const query = searchInput.value.trim();
      const hasOtherFilter =
        selectedGroup !== 'all' ||
        selectedCustomGroupId !== null ||
        selectedSmartGroupId !== null ||
        selectedTagId !== null;
      const filtered = query !== '' || hasOtherFilter;
      if (shouldShowHomeEmpty(filtered)) {
        itemList.appendChild(renderHomeEmpty());
        setDetailVisible(false);
        return;
      }
      if (folders.length > 0) {
        for (const folder of folders) itemList.appendChild(renderFolderRow(folder));
        setDetailVisible(false);
        mountCatalogMoreSentinel();
        return;
      }
      const emptyIcon =
        query !== ''
          ? NAV_ICON_PATHS.search
          : catalogActive()
            ? NAV_ICON_PATHS.folder
            : filtered
              ? NAV_ICON_PATHS.tag
              : NAV_ICON_PATHS.library;
      const emptyTitle =
        query !== ''
          ? labels().emptySearch
          : catalogActive()
            ? labels().emptyCatalog
            : filtered
              ? labels().emptyFilter
              : labels().empty;
      // 空态恢复动作：有搜索词时提供「清除搜索」；有分组/标签筛选时同时提供一键「清除筛选」。
      const filterOnly = filtered && query === '';
      const emptyActions: EmptyStateAction[] = [];
      if (query !== '') {
        emptyActions.push({
          label: translate(deps.getLocale(), 'library.empty.clearSearch'),
          onClick: () => searchClear.click(),
        });
      }
      if (hasOtherFilter && !catalogActive()) {
        emptyActions.push({
          label: translate(deps.getLocale(), 'library.empty.clearFilter'),
          onClick: () => clearAllFilters(),
        });
      }
      itemList.appendChild(
        renderEmptyState(doc, {
          icon: emptyIcon,
          className: `lightink-library-empty${filtered ? ' lightink-library-empty--filtered' : ''}`,
          title: emptyTitle,
          description: filterOnly ? labels().emptyFilterHint : undefined,
          actions: emptyActions,
        }),
      );
      setDetailVisible(false);
      return;
    }
    for (const folder of folders) itemList.appendChild(renderFolderRow(folder));
    const heroId = activeSection === 'shelf' && !continueHost.hidden
      ? (continueHost.querySelector<HTMLElement>('.lightink-library-continue-open')?.dataset.itemId ?? null)
      : null;
    syncWallJacketFaces(shown, heroId);
    let renderedCatalogGroup: string | undefined;
    let renderedWallCount = 0;
    for (const display of shown) {
      if (heroId !== null && display.item.id === heroId) continue;
      if (
        catalogActive() &&
        display.catalogGroupKey !== undefined &&
        display.catalogGroupKey !== renderedCatalogGroup
      ) {
        renderedCatalogGroup = display.catalogGroupKey;
        if (display.catalogGroupTitle !== undefined) {
          const groupHeading = doc.createElement('h3');
          groupHeading.className = 'lightink-library-opds-group-title';
          groupHeading.textContent = display.catalogGroupTitle;
          itemList.appendChild(groupHeading);
        }
      }
      itemList.appendChild(
        catalogActive()
          ? renderCoverCard(display, { selectOnClick: true })
          : renderCoverCard(display),
      );
      renderedWallCount += 1;
    }
    if (activeSection === 'shelf') {
      shelfHeadCount.textContent = String(renderedWallCount);
      if (renderedWallCount === 0) {
        shelfHead.hidden = true;
        if (heroId !== null) shelfControls.hidden = true;
      }
    }
    if (selected === null) setDetailVisible(false);
    mountCatalogMoreSentinel();
  }

  function catalogHasMore(): boolean {
    return catalogActive() && feed?.nextUrl != null && feed.nextUrl !== '';
  }

  function mountCatalogMoreSentinel(): void {
    catalogMoreRelease?.();
    catalogMoreRelease = null;
    if (!catalogHasMore()) return;
    const more = doc.createElement('button');
    more.type = 'button';
    more.className = 'lightink-library-catalog-more';
    more.textContent = catalogLoadingMore ? labels().searching : labels().loadMore;
    more.disabled = catalogLoadingMore;
    more.addEventListener('click', () => {
      void loadMoreCatalog();
    });
    itemList.appendChild(more);
    catalogMoreRelease = observeLoadMore(itemList, more, () => {
      void loadMoreCatalog();
    });
  }

  function catalogListNeedsMore(): boolean {
    return itemList.scrollHeight <= itemList.clientHeight + 48;
  }

  function continueCatalogStream(): void {
    if (catalogAwaitingSearch || !catalogHasMore()) return;
    if (catalogLoadingMore && catalogLoadEpoch === catalogFeedEpoch) return;
    if (catalogStreamPages >= CATALOG_STREAM_PAGE_CAP && !catalogListNeedsMore()) return;
    void loadMoreCatalog({ quiet: true });
  }

  async function loadMoreCatalog(options?: { readonly quiet?: boolean }): Promise<void> {
    const nextUrl = feed?.nextUrl;
    const source = selectedSource();
    const epoch = catalogFeedEpoch;
    const generation = requestGeneration;
    if (catalogAwaitingSearch || source === undefined || nextUrl == null || nextUrl === '') {
      return;
    }
    if (catalogLoadingMore && catalogLoadEpoch === epoch) {
      return;
    }
    const quiet = options?.quiet === true;
    const seq = ++catalogLoadSeq;
    catalogLoadingMore = true;
    catalogLoadEpoch = epoch;
    if (quiet) catalogStreamPages += 1;
    const more = itemList.querySelector<HTMLButtonElement>('.lightink-library-catalog-more');
    if (!quiet && more !== null) {
      more.disabled = true;
      more.textContent = labels().searching;
    }
    try {
      const loaded =
        source.kind === 'webdav'
          ? await deps.webdavSource!.browse(source.id, nextUrl)
          : await deps.opds.browse(source.id, nextUrl);
      if (
        epoch !== catalogFeedEpoch ||
        generation !== requestGeneration ||
        catalogAwaitingSearch ||
        selectedSource()?.id !== source.id
      ) {
        return;
      }
      applyCatalogFeed(source.id, loaded, nextUrl, { append: true });
      renderBreadcrumbs();
      renderItems();
      if (quiet && catalogHasMore() && catalogListNeedsMore() && catalogStreamPages < CATALOG_STREAM_PAGE_CAP) {
        catalogLoadingMore = false;
        await loadMoreCatalog({ quiet: true });
        return;
      }
    } catch {
      if (!quiet && more !== null && epoch === catalogFeedEpoch) {
        more.disabled = false;
        more.textContent = labels().loadMore;
      }
    } finally {
      if (seq === catalogLoadSeq) {
        catalogLoadingMore = false;
      }
    }
  }

  function rememberDisplay(display: DisplayItem): DisplayItem {
    const index = items.findIndex((candidate) => candidate.item.id === display.item.id);
    if (index >= 0) {
      items[index] = display;
    }
    const shelfIndex = shelfItems.findIndex((candidate) => candidate.item.id === display.item.id);
    if (shelfIndex >= 0) {
      shelfItems[shelfIndex] = display;
    }
    if (selected?.item.id === display.item.id) {
      selected = display;
    }
    return display;
  }

  async function ensureLinks(display: DisplayItem): Promise<DisplayItem> {
    if (isLocalItem(display.item)) return display;
    const fallback = acquisitionFromItem(display.item);
    try {
      const stored = await deps.library.listAcquisitionLinks(display.item.id);
      const links = stored.length > 0 ? stored : display.links.length > 0 ? display.links : fallback === undefined ? [] : [fallback];
      return rememberDisplay({ ...display, links });
    } catch {
      if (display.links.length > 0) return display;
      return rememberDisplay({
        ...display,
        links: fallback === undefined ? [] : [fallback],
      });
    }
  }

  interface ShelfFocus {
    readonly itemId: string;
    readonly index: number;
    readonly scrollTop: number;
  }

  let returnFocus: ShelfFocus | null = null;
  let detailOrigin: ShelfFocus | null = null;
  let opening = false;
  let detailRequest = 0;

  function shelfTargets(): HTMLButtonElement[] {
    return Array.from(home.querySelectorAll<HTMLButtonElement>(
      '.lightink-library-continue-open, .lightink-library-item[data-item-id]',
    ));
  }

  function captureShelfFocus(itemId: string): ShelfFocus | null {
    if (activeSection !== 'shelf') return null;
    return {
      itemId,
      index: shelfTargets().findIndex((target) => target.dataset.itemId === itemId),
      scrollTop: home.scrollTop,
    };
  }

  function restoreShelfFocus(origin: ShelfFocus): void {
    if (activeSection !== 'shelf' || root.hidden) return;
    home.scrollTop = origin.scrollTop;
    const targets = shelfTargets();
    const target = targets.find((row) => row.dataset.itemId === origin.itemId)
      ?? targets[Math.min(origin.index, targets.length - 1)];
    if (target !== undefined) {
      target.focus({ preventScroll: true });
      target.scrollIntoView?.({ block: 'nearest' });
    } else if (!booksHeading.hidden) {
      booksHeading.tabIndex = -1;
      booksHeading.focus();
    } else {
      searchInput.focus();
    }
  }

  async function selectItem(display: DisplayItem): Promise<void> {
    const request = ++detailRequest;
    const generation = requestGeneration;
    const origin = captureShelfFocus(display.item.id);
    const restoreFocus =
      doc.activeElement instanceof HTMLButtonElement && itemList.contains(doc.activeElement);
    if (selected?.item.id !== display.item.id) {
      detailEditingItemId = null;
      detailEditDraft = null;
      detailEditError = '';
      detailEditSaving = false;
    }
    const resolved = await ensureLinks(display);
    if (request !== detailRequest || generation !== requestGeneration) return;
    detailOrigin = origin;
    selected = resolved;
    const index = items.findIndex((candidate) => candidate.item.id === selected?.item.id);
    if (index >= 0) items[index] = selected;
    renderItems();
    renderDetail();
    detail.scrollTop = 0;
    if (origin !== null || !detailBackdrop.hidden) {
      detail.querySelector<HTMLButtonElement>('.lightink-library-detail-close')?.focus();
    } else if (restoreFocus) {
      Array.from(itemList.querySelectorAll<HTMLButtonElement>('.lightink-library-item'))
        .find((row) => row.dataset.itemId === display.item.id)
        ?.focus();
    }
  }

  function updateItemInMemory(item: LibraryItem): void {
    const index = items.findIndex((candidate) => candidate.item.id === item.id);
    if (index >= 0) {
      items[index] = { ...items[index]!, item };
    }
    const shelfIndex = shelfItems.findIndex((candidate) => candidate.item.id === item.id);
    if (shelfIndex >= 0) {
      shelfItems[shelfIndex] = { ...shelfItems[shelfIndex]!, item };
    }
    if (selected?.item.id === item.id) {
      selected = { ...selected, item };
    }
  }

  function selectedAcquisition(display: DisplayItem | null = selected): AcquisitionLink | undefined {
    const select = detail.querySelector<HTMLSelectElement>('.lightink-library-acquisition');
    const href = select?.value;
    return (
      display?.links.find((link) => link.href === href) ??
      display?.links[0] ??
      (display === null ? undefined : acquisitionFromItem(display.item))
    );
  }

  function requestFor(display: DisplayItem): LibraryOpenRequest {
    const catalog =
      selectedSource() ?? sources.find((source) => source.id === display.item.sourceId);
    return {
      item: display.item,
      acquisition: selectedAcquisition(display),
      source: catalog === undefined ? undefined : withoutCatalogKind(catalog),
    };
  }

  async function openSelected(display = selected): Promise<void> {
    if (display === null || opening) return;
    opening = true;
    try {
      await openDisplay(display);
    } finally {
      opening = false;
    }
  }

  async function openDisplay(display: DisplayItem): Promise<void> {
    if (
      display.entry?.kind === 'navigation' &&
      display.entry.navigationUrl != null &&
      display.entry.navigationUrl !== ''
    ) {
      const node = findCatalogNode(catalogNodeKey(display.entry.navigationUrl));
      if (node !== null) {
        await selectCatalogNode(node);
        return;
      }
      trail.push({ title: display.item.title, url: display.entry.navigationUrl });
      await loadFeed(display.entry.navigationUrl);
      return;
    }
    const generation = requestGeneration;
    const resolved = await ensureLinks(display);
    if (generation !== requestGeneration || root.hidden) return;
    const request = requestFor(resolved);
    if (!isLocalItem(resolved.item) && request.acquisition === undefined) {
      deps.notify(labels().noAcquisition, 'warning');
      return;
    }
    const controller = new AbortController();
    activeOperations.add(controller);
    const remote = !isLocalItem(resolved.item);
    const knownSize = request.acquisition?.size ?? resolved.item.size;
    const progress = beginOpenProgress({
      title: displayBookTitle(resolved.item),
      label: remote ? labels().downloading : labels().opening,
      cancelLabel: labels().cancel,
      ratio: remote && knownSize !== undefined && knownSize > 0 ? 0 : undefined,
      onCancel: () => controller.abort(),
    });
    const requestWithProgress: LibraryOpenRequest = {
      ...request,
      onProgress: (event) => {
        if (event.phase === 'download') {
          const total = event.total ?? knownSize;
          const loaded = event.loaded;
          progress.update({
            label: labels().downloading,
            ratio:
              total !== undefined && loaded !== undefined && total > 0
                ? Math.min(1, loaded / total)
                : undefined,
          });
          return;
        }
        progress.update({ label: labels().opening, ratio: undefined });
      },
    };
    try {
      const origin = captureShelfFocus(resolved.item.id);
      await deps.onOpen(requestWithProgress, controller.signal);
      // Successful desktop navigation hides the shelf (and aborts its pending operations)
      // synchronously. Preserve its return target, but never record an aborted open.
      if (controller.signal.aborted) {
        if (root.hidden) returnFocus = origin;
        return;
      }
      returnFocus = origin;
      lastOpenedItemId = resolved.item.id;
      writeLastOpenedItemId(resolved.item.id);
      activeOperations.delete(controller);
      hide({ notifyVisibility: false });
    } catch (error) {
      if (!controller.signal.aborted) notifyError(error);
    } finally {
      progress.close();
      activeOperations.delete(controller);
    }
  }

  function syncDetailLayout(): void {
    const width = workArea.clientWidth;
    const overlay = !detail.hidden && (
      isMobileLibraryChrome() || (doc.defaultView?.innerWidth ?? 0) < 900 ||
      (width > 0 && width < 660)
    );
    const wasModal = !detailBackdrop.hidden;
    if (overlay !== wasModal) {
      detailBackdrop.hidden = !overlay;
      const moveFocus = overlay && detailBackground.some((node) => node.contains(doc.activeElement));
      for (const node of detailBackground) node.inert = overlay;
      if (moveFocus) {
        detail.querySelector<HTMLButtonElement>('.lightink-library-detail-close')?.focus();
      }
    }
    if (overlay) {
      detail.setAttribute('role', 'dialog');
      detail.setAttribute('aria-modal', 'true');
      detail.style.setProperty('--detail-top', `${header.getBoundingClientRect().bottom}px`);
    } else {
      detail.removeAttribute('role');
      detail.removeAttribute('aria-modal');
      detail.style.removeProperty('--detail-top');
    }
  }

  function setDetailVisible(visible: boolean): void {
    detail.hidden = !visible;
    syncDetailLayout();
  }

  function closeDetail(): void {
    detailRequest += 1;
    const origin = detailOrigin;
    const catalogId = catalogActive() && !detailBackdrop.hidden ? selected?.item.id : undefined;
    detailOrigin = null;
    selected = null;
    detailEditingItemId = null;
    detailEditDraft = null;
    detailEditError = '';
    detailEditSaving = false;
    renderDetail();
    if (origin !== null) restoreShelfFocus(origin);
    else if (catalogId !== undefined) {
      const row = Array.from(itemList.querySelectorAll<HTMLButtonElement>('.lightink-library-item'))
        .find((item) => item.dataset.itemId === catalogId);
      (row ?? itemList).focus({ preventScroll: true });
    }
  }

  function cancelDetailMetadataEdit(): void {
    detailEditingItemId = null;
    detailEditDraft = null;
    detailEditError = '';
    detailEditSaving = false;
    renderDetail();
    detail.querySelector<HTMLButtonElement>('.lightink-library-detail-edit')?.focus();
  }

  function canEditItemMetadata(display: DisplayItem): boolean {
    return (
      !catalogActive() &&
      display.entry === undefined &&
      isLocalItem(display.item) &&
      deps.library.upsertItem !== undefined
    );
  }

  function startDetailMetadataEdit(display: DisplayItem): void {
    if (!canEditItemMetadata(display)) return;
    detailEditingItemId = display.item.id;
    detailEditDraft = {
      title: display.item.title,
      authors: itemAuthors(display.item).join(', '),
      series: display.item.series?.trim() ?? '',
    };
    detailEditError = '';
    detailEditSaving = false;
    renderDetail();
    detail.scrollTop = 0;
    const titleInput = detail.querySelector<HTMLInputElement>('input[name="metaTitle"]');
    titleInput?.focus();
    titleInput?.select();
  }

  function appendDetailMetadataEditor(display: DisplayItem): void {
    const l = labels();
    const draft = detailEditDraft ?? {
      title: display.item.title,
      authors: itemAuthors(display.item).join(', '),
      series: display.item.series?.trim() ?? '',
    };
    const form = doc.createElement('form');
    form.className = 'lightink-library-detail-edit-form';
    form.noValidate = true;

    const makeField = (
      name: string,
      labelText: string,
      value: string,
      placeholder = '',
    ): { readonly wrap: HTMLLabelElement; readonly input: HTMLInputElement } => {
      const wrap = doc.createElement('label');
      wrap.className = 'lightink-library-field';
      const caption = doc.createElement('span');
      caption.textContent = labelText;
      const input = doc.createElement('input');
      input.type = 'text';
      input.name = name;
      input.value = value;
      input.autocomplete = 'off';
      if (placeholder !== '') input.placeholder = placeholder;
      wrap.append(caption, input);
      return { wrap, input };
    };

    const titleField = makeField('metaTitle', l.metaTitle, draft.title);
    titleField.input.required = true;
    const authorsField = makeField('metaAuthors', l.metaAuthors, draft.authors, l.metaAuthorsHint);
    const seriesField = makeField('metaSeries', l.metaSeries, draft.series);

    const errorEl = doc.createElement('p');
    errorEl.className = 'lightink-library-detail-edit-error';
    errorEl.setAttribute('role', 'alert');
    errorEl.textContent = detailEditError;
    errorEl.hidden = detailEditError === '';
    if (detailEditError !== '') {
      titleField.input.setAttribute('aria-invalid', String(titleField.input.value.trim() === ''));
    }

    const syncDraft = (): void => {
      detailEditDraft = {
        title: titleField.input.value,
        authors: authorsField.input.value,
        series: seriesField.input.value,
      };
    };
    titleField.input.addEventListener('input', () => {
      syncDraft();
      if (detailEditError !== '' && titleField.input.value.trim() !== '') {
        detailEditError = '';
        errorEl.textContent = '';
        errorEl.hidden = true;
        titleField.input.removeAttribute('aria-invalid');
      }
    });
    authorsField.input.addEventListener('input', syncDraft);
    seriesField.input.addEventListener('input', syncDraft);

    const editActions = doc.createElement('div');
    editActions.className = 'lightink-library-detail-edit-actions';
    const saveBtn = button(doc, l.save, 'lightink-library-primary');
    saveBtn.type = 'submit';
    saveBtn.disabled = detailEditSaving;
    const cancelBtn = button(doc, l.cancel);
    cancelBtn.disabled = detailEditSaving;
    cancelBtn.addEventListener('click', () => {
      cancelDetailMetadataEdit();
    });
    editActions.append(saveBtn, cancelBtn);

    form.append(titleField.wrap, authorsField.wrap, seriesField.wrap, errorEl, editActions);
    form.addEventListener('keydown', (event) => {
      if (event.isComposing || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      cancelDetailMetadataEdit();
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (detailEditSaving || deps.library.upsertItem === undefined) return;
      syncDraft();
      const parsed = normalizeBookMetadataEdit({
        title: titleField.input.value,
        authors: authorsField.input.value,
        series: seriesField.input.value,
      });
      if (!parsed.ok) {
        detailEditError = labels().metaTitleRequired;
        errorEl.textContent = detailEditError;
        errorEl.hidden = false;
        titleField.input.setAttribute('aria-invalid', 'true');
        titleField.input.focus();
        return;
      }
      const nextItem: LibraryItem = {
        ...display.item,
        title: parsed.title,
        authors: [...parsed.authors],
        series: parsed.series,
        updatedAt: Date.now(),
      };
      detailEditSaving = true;
      detailEditError = '';
      saveBtn.disabled = true;
      cancelBtn.disabled = true;
      try {
        await deps.library.upsertItem(nextItem);
        updateItemInMemory(nextItem);
        detailEditingItemId = null;
        detailEditDraft = null;
        detailEditError = '';
        detailEditSaving = false;
        refreshSmartGroups();
        renderGroups();
        renderContinueBar();
        renderItems();
        renderDetail();
        if (selected?.item.id === nextItem.id && !detailBackdrop.hidden) {
          detail.querySelector<HTMLButtonElement>('.lightink-library-detail-close')?.focus();
        }
        deps.onLocalChange?.();
      } catch (error) {
        detailEditSaving = false;
        detailEditError = errorText(error, labels().operationFailed);
        errorEl.textContent = detailEditError;
        errorEl.hidden = false;
        saveBtn.disabled = false;
        cancelBtn.disabled = false;
        notifyError(error);
      }
    });
    detail.appendChild(form);
  }

  function appendDetailOrganizeActions(actions: HTMLElement, display: DisplayItem, hasTags: boolean): void {
    if (!hasTags && deps.library.setItemTags !== undefined) {
      const tagsButton = button(doc, labels().manageTags);
      tagsButton.prepend(createIcon(doc, 'tag'));
      tagsButton.addEventListener('click', () => {
        openTagDialog({ kind: 'assign', itemId: display.item.id });
      });
      actions.appendChild(tagsButton);
    }
    const custom = flattenedCustomGroups();
    const add = button(doc, labels().addToGroup);
    add.prepend(createIcon(doc, 'folder'));
    add.addEventListener('click', () => {
      if (flattenedCustomGroups().length === 0) {
        pendingAddItemId = display.item.id;
        openGroupEditor({ kind: 'create' });
        return;
      }
      openMembershipEditor(display.item.id);
    });
    actions.appendChild(add);
    if (custom.length > 0) {
      const create = button(doc, labels().newGroup);
      create.prepend(createIcon(doc, 'plus'));
      create.addEventListener('click', () => {
        pendingAddItemId = display.item.id;
        openGroupEditor({ kind: 'create' });
      });
      actions.appendChild(create);
    }
  }

  // Annotation totals may arrive after the user has focused a control.
  // Update only the contents of the statistic, preserving the button itself.
  function syncAnnotationStat(stats: HTMLElement, item: LibraryItem): void {
    const summary = deps.getBookAnnotationSummary?.(item) ?? null;
    let stat = stats.querySelector<HTMLButtonElement>('[data-detail-stat="annotations"]');
    if (summary === null && deps.onOpenBookAnnotations === undefined) {
      stat?.remove();
      return;
    }
    if (stat === null) {
      stat = button(doc, '', 'lightink-library-detail-stat lightink-library-detail-stat-btn');
      stat.dataset.detailStat = 'annotations';
      stat.addEventListener('click', () => {
        if (deps.onOpenBookAnnotations !== undefined) deps.onOpenBookAnnotations(item);
        else void openSelected();
      });
      stats.append(stat);
    }
    const { annotations = 0, bookmarks = 0 } = summary ?? {};
    const english = deps.getLocale() === 'en';
    const label = doc.createElement('span');
    label.className = 'lightink-library-detail-stat-label';
    label.textContent = english ? 'Notes & marks' : '标注与书签';
    const count = doc.createElement('strong');
    count.className = 'lightink-library-detail-stat-value';
    count.textContent = String(annotations + bookmarks);
    const breakdown = doc.createElement('small');
    breakdown.className = 'lightink-library-detail-stat-sub';
    breakdown.textContent = english
      ? `${annotations} ${annotations === 1 ? 'note' : 'notes'} · ${bookmarks} ${bookmarks === 1 ? 'mark' : 'marks'}`
      : `${annotations} 标注 · ${bookmarks} 书签`;
    stat.replaceChildren(label, count, breakdown, createIcon(doc, 'chevronRight'));
  }

  function renderDetail(): void {
    detail.replaceChildren();
    if (selected === null) {
      setDetailVisible(false);
      return;
    }
    setDetailVisible(true);
    if (isMobileLibraryChrome()) {
      const handle = button(doc, '', 'lightink-library-detail-handle');
      handle.setAttribute('aria-label', labels().closeDetails);
      handle.addEventListener('click', () => closeDetail());
      detail.appendChild(handle);
    }
    const headerRow = doc.createElement('div');
    headerRow.className = 'lightink-library-detail-header';
    const editingMetadataHere =
      detailEditingItemId === selected.item.id && canEditItemMetadata(selected);
    const detailHeading = doc.createElement('h2');
    detailHeading.textContent = editingMetadataHere ? labels().editMetadata : labels().details;
    labelModal(detail, detailHeading);
    const close = button(doc, '', 'lightink-library-icon-button lightink-library-detail-close');
    close.append(createIcon(doc, 'close'));
    close.title = labels().closeDetails;
    close.setAttribute('aria-label', close.title);
    close.addEventListener('click', () => closeDetail());
    close.addEventListener('keydown', (event) => {
      if (event.key.toLowerCase() !== 'i' || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      event.preventDefault();
      closeDetail();
    });
    headerRow.append(detailHeading, close);
    const hero = doc.createElement('div');
    hero.className = 'lightink-library-detail-hero';
    const cover = doc.createElement('div');
    cover.className = 'lightink-library-cover';
    appendCover(cover, selected);
    const identity = doc.createElement('div');
    identity.className = 'lightink-library-detail-identity';
    const title = doc.createElement('h3');
    title.textContent = displayBookTitle(selected.item);
    title.title = title.textContent;
    identity.append(title);
    const authorText = itemAuthors(selected.item).join(', ');
    if (authorText !== '') {
      const authors = doc.createElement('p');
      authors.className = 'lightink-library-detail-authors';
      authors.textContent = authorText;
      authors.title = authorText;
      identity.append(authors);
    }
    const extension = selected.item.extension?.trim();
    if (extension !== undefined && extension !== '') {
      const format = doc.createElement('p');
      format.className = 'lightink-library-detail-format';
      format.textContent = extension.toUpperCase();
      identity.append(format);
    }
    hero.append(cover, identity);
    detail.append(headerRow, hero);
    if (editingMetadataHere) {
      appendDetailMetadataEditor(selected);
      return;
    }
    const primaryActions = doc.createElement('div');
    primaryActions.className = 'lightink-library-detail-actions-primary';
    detail.append(primaryActions);
    const facts: Array<[string, string | undefined]> = [
      [labels().series, selected.item.series?.trim()],
      [labels().number, selected.item.number],
      [labels().volume, selected.item.volume],
      [labels().pages, selected.item.pageCount?.toLocaleString()],
      [
        labels().direction,
        selected.item.readingDirection === 'rtl'
          ? labels().directionRtl
          : selected.item.readingDirection === 'ltr'
            ? labels().directionLtr
            : undefined,
      ],
      [
        labels().coverPage,
        selected.item.coverPage === undefined
          ? undefined
          : String(selected.item.coverPage + 1),
      ],
    ];
    const availableFacts = facts.filter(
      (fact): fact is [string, string] => fact[1] !== undefined && fact[1] !== '',
    );
    if (availableFacts.length > 0) {
      const metadata = doc.createElement('dl');
      metadata.className = 'lightink-library-comic-metadata';
      for (const [label, value] of availableFacts) {
        const term = doc.createElement('dt');
        term.textContent = label;
        const description = doc.createElement('dd');
        description.textContent = value;
        metadata.append(term, description);
      }
      detail.appendChild(metadata);
    }
    // R4/R8：作品详情数据概览条（阅读进度、累计与今日时长、标注/书签计数及直达入口）。
    const detailProgress = progressFor(selected);
    const detailLocale = deps.getLocale();
    const isEnDetail = detailLocale === 'en';
    const readTodayMsForItem = (item: LibraryItem): number => {
      if (deps.getBookTodayReadingMs !== undefined) {
        const ms = deps.getBookTodayReadingMs(item);
        return Number.isFinite(ms) && ms > 0 ? ms : 0;
      }
      const store = continueStorage();
      if (store === null) return 0;
      try {
        const raw = store.getItem('lightink.reader.dailyStats.v1');
        if (raw == null || raw === '') return 0;
        const parsed = JSON.parse(raw) as Record<string, { byBook?: Record<string, number> }> | null;
        if (parsed === null || typeof parsed !== 'object') return 0;
        const now = new Date();
        const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const day = parsed[todayKey];
        const byBook = day?.byBook;
        if (byBook == null || typeof byBook !== 'object') return 0;
        const keys = [item.id, item.blobHash, item.localPath].filter(
          (k): k is string => typeof k === 'string' && k !== '',
        );
        for (const k of keys) {
          const ms = byBook[k];
          if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) return ms;
        }
      } catch {
        // ignore malformed stats
      }
      return 0;
    };

    const todayReadingMs = readTodayMsForItem(selected.item);
    const totalReadingMs = detailProgress !== null ? libraryProgressReadingMs(detailProgress) : 0;
    const totalDuration = formatLibraryReadingDuration(totalReadingMs, detailLocale);
    const todayDuration = formatLibraryReadingDuration(todayReadingMs, detailLocale);

    const statsStrip = doc.createElement('div');
    statsStrip.className = 'lightink-library-detail-stats';
    statsStrip.dataset.detailStats = 'true';

    // 1) 进度卡
    const progressStat = doc.createElement('div');
    progressStat.className = 'lightink-library-detail-stat';
    progressStat.dataset.detailStat = 'progress';
    const progressStatLabel = doc.createElement('span');
    progressStatLabel.className = 'lightink-library-detail-stat-label';
    progressStatLabel.textContent = labels().progress;
    const progressStatValue = doc.createElement('strong');
    progressStatValue.className = 'lightink-library-detail-stat-value';
    if (detailProgress === null || detailProgress.status === 'not-started') {
      progressStatValue.textContent = labels().notStarted;
    } else if (detailProgress.status === 'finished') {
      progressStatValue.textContent = labels().readPercent.replace('{percent}', '100');
    } else if (isDisplayablePercent(detailProgress.percent)) {
      progressStatValue.textContent = labels().readPercent.replace(
        '{percent}', String(Math.min(100, Math.round(detailProgress.percent))),
      );
    } else {
      progressStatValue.textContent = labels().inReading;
    }
    progressStat.append(progressStatLabel, progressStatValue);
    statsStrip.append(progressStat);

    // 2) 阅读时长卡（累计 + 今日）
    const timeStat = doc.createElement('div');
    timeStat.className = 'lightink-library-detail-stat';
    timeStat.dataset.detailStat = 'readingTime';
    const timeStatLabel = doc.createElement('span');
    timeStatLabel.className = 'lightink-library-detail-stat-label';
    timeStatLabel.textContent = labels().readingTime;
    const timeStatValue = doc.createElement('strong');
    timeStatValue.className = 'lightink-library-detail-stat-value';
    timeStatValue.textContent = totalDuration || (isEnDetail ? '0m' : '0 分钟');
    timeStat.append(timeStatLabel, timeStatValue);
    if (todayDuration !== '') {
      const todaySub = doc.createElement('small');
      todaySub.className = 'lightink-library-detail-stat-sub';
      todaySub.textContent = isEnDetail ? `Today ${todayDuration}` : `今日 ${todayDuration}`;
      timeStat.append(todaySub);
    }
    statsStrip.append(timeStat);

    syncAnnotationStat(statsStrip, selected.item);
    detail.appendChild(statsStrip);

    // Position and recency complement the progress row. Keep totals in one place.
    if (detailProgress !== null && detailProgress.status !== 'not-started') {
      const progressFacts: Array<[string, string]> = [];
      const positionText = positionLabel(detailProgress);
      if (positionText !== '') {
        progressFacts.push([labels().position, positionText]);
      }
      const clock = progressClock(detailProgress);
      if (clock > 0) {
        progressFacts.push([labels().lastRead, formatReadingClock(clock, deps.getLocale())]);
      }
      if (progressFacts.length > 0) {
        const progressMeta = doc.createElement('dl');
        progressMeta.className = 'lightink-library-comic-metadata lightink-library-detail-progress';
        for (const [label, value] of progressFacts) {
          const term = doc.createElement('dt');
          term.textContent = label;
          const description = doc.createElement('dd');
          description.textContent = value;
          progressMeta.append(term, description);
        }
        detail.appendChild(progressMeta);
      }
      const fill = coverProgressFillPercent(detailProgress);
      if (fill !== null) {
        const meter = doc.createElement('div');
        meter.className = 'lightink-library-detail-meter';
        meter.setAttribute('role', 'meter');
        meter.setAttribute('aria-valuemin', '0');
        meter.setAttribute('aria-valuemax', '100');
        meter.setAttribute('aria-valuenow', String(fill));
        meter.setAttribute('aria-label', labels().progress);
        const bar = doc.createElement('span');
        bar.style.width = `${fill}%`;
        meter.append(bar);
        progressStat.append(meter);
      }
    }
    // 详情标签：已赋标签逐枚可移除；「编辑标签」打开同一套标签编辑页。
    const detailItemId = selected.item.id;
    const assignedTags = tagsForItem(detailItemId);
    const canEditTags = deps.library.setItemTags !== undefined;
    if (assignedTags.length > 0) {
      const tagBlock = doc.createElement('div');
      tagBlock.className = 'lightink-library-detail-tags';
      const tagHeading = doc.createElement('h2');
      tagHeading.textContent = labels().tags;
      const tagListEl = doc.createElement('div');
      tagListEl.className = 'lightink-library-detail-tag-list';
      for (const tag of assignedTags) {
        const chip = doc.createElement('span');
        chip.className = 'lightink-library-tag-chip';
        chip.dataset.tagId = tag.id;
        const chipName = doc.createElement('span');
        chipName.textContent = tag.name;
        chip.appendChild(chipName);
        if (canEditTags) {
          const remove = button(
            doc,
            '',
            'lightink-library-icon-button lightink-library-tag-chip-remove',
          );
          remove.append(createIcon(doc, 'close'));
          const removeLabel = `${labels().removeTag}: ${tag.name}`;
          remove.title = removeLabel;
          remove.setAttribute('aria-label', removeLabel);
          remove.addEventListener('click', () => {
            void removeItemTag(detailItemId, tag.id);
          });
          chip.appendChild(remove);
        }
        tagListEl.appendChild(chip);
      }
      tagBlock.append(tagHeading);
      if (canEditTags) {
        const manage = button(doc, labels().manageTags, 'lightink-library-detail-tags-edit');
        manage.addEventListener('click', () => {
          openTagDialog({ kind: 'assign', itemId: detailItemId });
        });
        tagBlock.appendChild(manage);
      }
      tagBlock.appendChild(tagListEl);
      detail.appendChild(tagBlock);
    }
    if (selected.entry?.summary !== undefined && selected.entry.summary !== '') {
      const summary = doc.createElement('p');
      summary.className = 'lightink-library-summary';
      summary.textContent = selected.entry.summary;
      detail.appendChild(summary);
    }
    if (selected.links.length > 1) {
      const acquisition = doc.createElement('select');
      acquisition.className = 'lightink-library-acquisition';
      acquisition.setAttribute('aria-label', labels().open);
      for (const link of selected.links) {
        const option = doc.createElement('option');
        option.value = link.href;
        option.textContent = [link.title ?? link.mediaType, link.extension?.toUpperCase(), link.size === undefined ? undefined : bytesLabel(link.size)]
          .filter((part): part is string => part !== undefined && part !== '')
          .join(' · ');
        acquisition.appendChild(option);
      }
      primaryActions.appendChild(acquisition);
    }
    const actions = doc.createElement('div');
    actions.className = 'lightink-library-detail-actions';
    const organizeActions = doc.createElement('div');
    organizeActions.className = 'lightink-library-detail-actions-organize';
    const dangerActions = doc.createElement('div');
    dangerActions.className = 'lightink-library-detail-actions-danger';
    const selectedProgress = detailProgress;
    const open = button(
      doc,
      selectedProgress?.status === 'in-progress' ? labels().continueReading : labels().open,
      'lightink-library-primary',
    );
    const managedBodyMissing = isManagedItem(selected.item) && !isManagedBodyAvailable(selected.item);
    open.disabled =
      selected.entry?.kind === 'navigation'
        ? selected.entry.navigationUrl == null || selected.entry.navigationUrl === ''
        : (!isLocalItem(selected.item) && selected.links.length === 0) ||
          (managedBodyMissing && deps.onDownload === undefined);
    open.prepend(createIcon(doc, selected.entry?.kind === 'navigation' ? 'folder' : 'book'));
    open.addEventListener('click', () => void openSelected());
    primaryActions.appendChild(open);
    if (selectedProgress?.status === 'in-progress' || selectedProgress?.status === 'finished') {
      const statusToggle = button(
        doc,
        selectedProgress.status === 'finished' ? labels().markInProgress : labels().markFinished,
        'lightink-library-progress-toggle',
      );
      statusToggle.prepend(createIcon(doc, selectedProgress.status === 'finished' ? 'book' : 'check'));
      statusToggle.addEventListener('click', () => {
        if (selected === null) return;
        applyReadingStatus(
          selected,
          selectedProgress.status === 'finished' ? 'in-progress' : 'finished',
        );
      });
      organizeActions.appendChild(statusToggle);
    }
    appendDetailOrganizeActions(organizeActions, selected, assignedTags.length > 0);
    if (canEditItemMetadata(selected)) {
      const editMeta = button(doc, labels().editMetadata, 'lightink-library-detail-edit');
      editMeta.prepend(createIcon(doc, 'edit'));
      editMeta.dataset.detailAction = 'edit-meta';
      const targetDisplay = selected;
      editMeta.addEventListener('click', () => {
        startDetailMetadataEdit(targetDisplay);
      });
      organizeActions.appendChild(editMeta);
    }
    if (managedBodyMissing && deps.onDownload !== undefined) {
      const download = button(doc, labels().downloadBook);
      download.prepend(createIcon(doc, 'download'));
      const itemId = selected.item.id;
      download.addEventListener('click', async () => {
        const current = items.find((candidate) => candidate.item.id === itemId)?.item;
        if (current === undefined || deps.onDownload === undefined) return;
        download.disabled = true;
        download.textContent = labels().downloadingBook;
        const controller = new AbortController();
        activeOperations.add(controller);
        try {
          const path = await deps.onDownload(current, controller.signal);
          if (controller.signal.aborted) return;
          const next: LibraryItem = {
            ...current,
            ...(path === undefined ? {} : { localPath: path }),
            availability: 'local',
          };
          updateItemInMemory(next);
          renderDetail();
          renderItems();
        } catch (error) {
          if (!controller.signal.aborted) notifyError(error);
        } finally {
          activeOperations.delete(controller);
          if (download.isConnected) {
            download.disabled = false;
            download.replaceChildren(createIcon(doc, 'download'), labels().downloadBook);
          }
        }
      });
      organizeActions.appendChild(download);
    }
    if (isManagedItem(selected.item) && deps.library.setOfflinePinned !== undefined) {
      const pinLabel = doc.createElement('label');
      pinLabel.className = 'lightink-library-offline-toggle';
      const pin = doc.createElement('input');
      pin.type = 'checkbox';
      pin.checked = selected.item.offlinePinned === true;
      pin.addEventListener('change', async () => {
        if (selected === null || deps.library.setOfflinePinned === undefined) return;
        const nextPinned = pin.checked;
        pin.disabled = true;
        try {
          await deps.library.setOfflinePinned(selected.item.id, nextPinned);
          updateItemInMemory({ ...selected.item, offlinePinned: nextPinned });
          pinText.textContent = nextPinned ? labels().removeOffline : labels().keepOffline;
          renderItems();
          deps.onLocalChange?.();
        } catch (error) {
          pin.checked = !nextPinned;
          pinText.textContent = pin.checked ? labels().removeOffline : labels().keepOffline;
          notifyError(error);
        } finally {
          pin.disabled = false;
        }
      });
      const pinText = doc.createElement('span');
      pinText.textContent = pin.checked ? labels().removeOffline : labels().keepOffline;
      pinLabel.append(pin, pinText);
      organizeActions.appendChild(pinLabel);
    }
    if (!isLocalItem(selected.item)) {
      const cache = button(doc, labels().cacheBook);
      cache.prepend(createIcon(doc, 'download'));
      cache.disabled = selected.links.length === 0;
      cache.addEventListener('click', async () => {
        if (selected === null) return;
        cache.disabled = true;
        cache.textContent = labels().caching;
        const controller = new AbortController();
        activeOperations.add(controller);
        try {
          await deps.onCache(requestFor(selected), controller.signal);
          await manage.refreshCache();
        } catch (error) {
          if (!controller.signal.aborted) notifyError(error);
        } finally {
          activeOperations.delete(controller);
          cache.disabled = false;
          cache.replaceChildren(createIcon(doc, 'download'), labels().cacheBook);
        }
      });
      organizeActions.appendChild(cache);
    }
    if (canRemoveFromLibrary(selected)) {
      const remove = button(doc, labels().remove, 'lightink-library-danger');
      remove.prepend(createIcon(doc, 'trash'));
      const item = selected.item;
      remove.addEventListener('click', () => void removeItem(item));
      dangerActions.appendChild(remove);
    }
    if (organizeActions.childElementCount > 0) {
      actions.appendChild(organizeActions);
    }
    if (dangerActions.childElementCount > 0) {
      actions.appendChild(dangerActions);
    }
    // 整本翻译进度（R4）：入口已改到封面右键；详情只在运行/暂停/出错时显示进度。
    const translateController = deps.bookTranslation;
    const translatePath = selected.item.localPath;
    if (
      translateController !== undefined &&
      isLocalItem(selected.item) &&
      translatePath != null &&
      translatePath !== '' &&
      bookTranslationSupported(selected.item.extension)
    ) {
      const status = translateController.statusFor(translatePath);
      if (status !== null && status.phase !== 'done') {
        detail.appendChild(
          renderTranslateProgress(
            doc,
            translateController,
            status,
            translatePath,
            deps.getLocale(),
          ),
        );
      }
    }
    detail.appendChild(actions);
  }

  function needsLocalEnrich(item: LibraryItem): boolean {
    const extension = (item.extension ?? '').toLowerCase();
    return (
      isLocalItem(item) &&
      item.localPath != null &&
      item.localPath !== '' &&
      !isShelfCoverUrl(item.coverUrl) &&
      (extension === 'epub' || extension === 'cbz')
    );
  }

  async function hydrateLocalCovers(generation: number): Promise<void> {
    if (deps.enrichLocalItem === undefined) return;
    for (const display of [...items]) {
      if (generation !== requestGeneration) return;
      if (!needsLocalEnrich(display.item)) continue;
      try {
        const next = await deps.enrichLocalItem(display.item);
        if (generation !== requestGeneration) return;
        const index = items.findIndex((candidate) => candidate.item.id === next.id);
        if (index >= 0) {
          items[index] = { ...items[index]!, item: next };
        }
      } catch {
        /* keep the placeholder cover */
      }
    }
    if (generation !== requestGeneration) return;
    const focused = doc.activeElement;
    const origin = focused instanceof HTMLElement && home.contains(focused) && focused.dataset.itemId
      ? captureShelfFocus(focused.dataset.itemId) : null;
    renderItems();
    if (origin) restoreShelfFocus(origin);
  }

  async function loadPersistedItems(): Promise<void> {
    const generation = ++requestGeneration;
    beginBlockingLoad();
    lastAction = loadPersistedItems;
    try {
      const [loaded, loadedGroups, loadedMemberships, loadedTags, loadedTagMemberships] =
        await Promise.all([
          deps.library.listItems(),
          deps.library.listGroups?.() ?? Promise.resolve([]),
          deps.library.listGroupMemberships?.() ?? Promise.resolve([]),
          deps.library.listTags?.() ?? Promise.resolve([]),
          deps.library.listTagMemberships?.() ?? Promise.resolve([]),
        ]);
      if (generation !== requestGeneration) return;
      rememberImportedItems(loaded);
      items = loaded.map(displayFromPersistedItem);
      shelfItems = items;
      groups = loadedGroups;
      memberships = loadedMemberships;
      tags = loadedTags;
      tagMemberships = loadedTagMemberships;
      forgetMissingCustomGroup();
      forgetMissingTag();
      refreshSmartGroups();
      selected = null;
      feed = null;
      currentUrl = undefined;
      trail.splice(0);
      setStatus('');
      renderGroups();
      renderContinueBar();
      renderItems();
      void hydrateLocalCovers(generation);
    } catch (error) {
      if (generation !== requestGeneration) return;
      items = [];
      setStatus(errorText(error, labels().libraryLoadFailed), true);
      renderContinueBar();
      renderItems();
    }
  }

  async function loadFeed(url?: string): Promise<void> {
    catalogSearchSnapshot = null;
    const source = selectedSource();
    if (source === undefined) return;
    const generation = ++requestGeneration;
    catalogFeedEpoch += 1;
    catalogStreamPages = 0;
    catalogAwaitingSearch = false;
    const painted = catalogHasPaintedContent();
    if (!painted) {
      setStatus(labels().loading);
      itemList.replaceChildren();
    }
    currentUrl = url;
    lastAction = () => loadFeed(currentUrl);
    try {
      if (source.kind === 'webdav' && deps.webdavSource === undefined) {
        throw new Error(labels().offline);
      }
      const loaded =
        source.kind === 'webdav'
          ? await deps.webdavSource!.browse(source.id, url)
          : await deps.opds.browse(source.id, url);
      if (generation !== requestGeneration) return;
      applyCatalogFeed(source.id, loaded, url);
      refreshSmartGroups();
      setStatus('');
      renderCatalogTree();
      renderBreadcrumbs();
      renderItems();
      renderDetail();
    } catch (error) {
      if (generation !== requestGeneration) return;
      if (!painted) items = [];
      setStatus(errorText(error, labels().offline), true);
      renderCatalogTree();
      renderBreadcrumbs();
      renderItems();
      if (!painted) renderDetail();
    }
  }

  async function showMyBooks(): Promise<void> {
    requestGeneration += 1;
    activeSection = 'shelf';
    selectedSourceId = null;
    selected = null;
    feed = null;
    currentUrl = undefined;
    trail.splice(0);
    resetCatalogTree();
    items = shelfItems;
    syncPageChrome();
    renderGroups();
    if (status.textContent === labels().searching) setStatus('');
    renderContinueBar();
    renderItems();
    await loadPersistedItems();
  }

  async function activateShelf(): Promise<void> {
    dismissNavDrawer();
    if (activeSection === 'shelf') {
      syncPageChrome();
      renderContinueBar();
      renderItems();
      return;
    }
    await showMyBooks();
  }

  async function showManage(): Promise<void> {
    dismissNavDrawer();
    requestGeneration += 1;
    activeSection = 'manage';
    selectedSourceId = null;
    selected = null;
    feed = null;
    currentUrl = undefined;
    trail.splice(0);
    resetCatalogTree();
    searchInput.value = '';
    syncSearchClear();
    closeSourceForm();
    setStatus('');
    manage.showHome();
    syncPageChrome();
    await refreshSources().catch(() => undefined);
    renderSources();
    await manage.refreshCache();
  }

  function closeCatalog(): void {
    requestGeneration += 1;
    selectedSourceId = null;
    selected = null;
    feed = null;
    currentUrl = undefined;
    trail.splice(0);
    resetCatalogTree();
    items = [];
    syncPageChrome();
    renderSources();
    renderBreadcrumbs();
  }

  async function openCatalog(sourceId: string): Promise<void> {
    dismissNavDrawer();
    const sameSource = catalogActive() && selectedSourceId === sourceId && catalogRoot !== null;
    activeSection = 'sources';
    selectedSourceId = sourceId;
    searchInput.value = '';
    syncSearchClear();
    clearCatalogSearchTimer();
    if (!sameSource) {
      trail.splice(0);
      items = [];
      selected = null;
      resetCatalogTree();
      const source = selectedSource();
      if (source !== undefined) ensureCatalogRoot(source);
      itemList.replaceChildren();
      setDetailVisible(false);
    }
    syncPageChrome();
    renderCatalogTree();
    renderBreadcrumbs();
    try {
      rememberImportedItems(await deps.library.listItems());
    } catch {
      /* keep the last known imported set */
    }
    await loadFeed(undefined);
  }

  /** 书源 Tab：停留在书源列表，不进入任何 catalog。再点一次也回到列表。 */
  async function showSourcesList(): Promise<void> {
    requestGeneration += 1;
    activeSection = 'sources';
    selectedSourceId = null;
    selected = null;
    feed = null;
    currentUrl = undefined;
    trail.splice(0);
    resetCatalogTree();
    items = [];
    searchInput.value = '';
    syncSearchClear();
    clearCatalogSearchTimer();
    setStatus('');
    syncPageChrome();
    await refreshSources().catch(() => undefined);
    renderSources();
  }

  /** 移动底部 Tab 切换：书架/书源/管理直达。书源 Tab 始终落书源列表。 */
  async function activateMobileTab(tab: LibraryTabId): Promise<void> {
    if (tab === 'shelf') {
      await activateShelf();
      return;
    }
    if (tab === 'manage') {
      await showManage();
      return;
    }
    await showSourcesList();
  }

  function noteCatalogSearchOrigin(): void {
    if (catalogSearchSnapshot !== null) return;
    if (!catalogActive() || selectedSource()?.kind === 'webdav') return;
    catalogSearchSnapshot = { url: currentUrl, catalogKey: selectedCatalogKey };
  }

  async function search(): Promise<void> {
    const query = searchInput.value.trim();
    if (query === '') {
      if (!catalogActive()) {
        shelfSearchQuery = '';
        shelfSearchEpoch = 0;
        // 先结束「正在搜索」，再画继续阅读。无 error/loading 的封面墙不单独藏起它。
        if (status.textContent === labels().searching) setStatus('');
        renderContinueBar();
      }
      if (catalogActive() && selectedSourceId !== null) {
        if (selectedSource()?.kind === 'webdav') {
          catalogSearchSnapshot = null;
          const node = findCatalogNode(selectedCatalogKey);
          items = node?.publications ?? items;
          selected = null;
          setStatus('');
          renderItems();
          renderDetail();
          return;
        }
        const snapshot = catalogSearchSnapshot;
        catalogSearchSnapshot = null;
        if (snapshot !== null) {
          selectedCatalogKey = snapshot.catalogKey;
          await loadFeed(snapshot.url);
          return;
        }
        await openCatalog(selectedSourceId);
        return;
      }
      await showMyBooks();
      return;
    }
    if (!catalogActive() || selectedSourceId === null) {
      if (activeSection !== 'shelf') {
        const loaded = await deps.library.listItems();
        rememberImportedItems(loaded);
        const displays = loaded.map(displayFromPersistedItem);
        items = displays.filter((display) => matchesShelfQuery(display.item, query));
        refreshSmartGroups();
        selected = null;
        renderContinueBar();
        renderItems();
        return;
      }
      const generation = ++requestGeneration;
      shelfSearchEpoch = generation;
      shelfSearchQuery = query;
      lastAction = search;
      setStatus(labels().searching);
      renderItems();
      try {
        const loaded = await deps.library.listItems();
        if (generation !== requestGeneration) {
          if (shelfSearchEpoch === generation) shelfSearchEpoch = 0;
          return;
        }
        shelfSearchEpoch = 0;
        if (activeSection !== 'shelf') return;
        const currentQuery = catalogComposing ? query : searchInput.value.trim();
        if (currentQuery === '') {
          setStatus('');
          renderContinueBar();
          renderItems();
          return;
        }
        rememberImportedItems(loaded);
        const displays = loaded.map(displayFromPersistedItem);
        shelfItems = displays;
        items = displays.filter((display) => matchesShelfQuery(display.item, currentQuery));
        refreshSmartGroups();
        selected = null;
        setStatus('');
        renderContinueBar();
        renderItems();
      } catch (error) {
        if (generation !== requestGeneration) {
          if (shelfSearchEpoch === generation) shelfSearchEpoch = 0;
          return;
        }
        if (shelfSearchEpoch === generation) shelfSearchEpoch = 0;
        if (activeSection !== 'shelf') return;
        items = [];
        setStatus(errorText(error, labels().libraryLoadFailed), true);
        renderContinueBar();
        renderItems();
      }
      return;
    }
    if (selectedSource()?.kind === 'webdav') {
      const lowered = query.toLocaleLowerCase();
      const pool = findCatalogNode(selectedCatalogKey)?.publications ?? items;
      items = pool.filter((display) => itemTitle(display.item).toLocaleLowerCase().includes(lowered));
      selected = null;
      setStatus('');
      renderItems();
      renderDetail();
      return;
    }
    noteCatalogSearchOrigin();
    const generation = ++requestGeneration;
    catalogFeedEpoch += 1;
    catalogAwaitingSearch = true;
    catalogSearchAbort?.abort();
    catalogSearchAbort = new AbortController();
    const signal = catalogSearchAbort.signal;
    catalogStreamPages = 0;
    const painted = catalogHasPaintedContent();
    catalogBusy.start();
    lastAction = search;
    try {
      const loaded = await deps.opds.search(selectedSourceId, query, { signal });
      catalogBusy.clear();
      if (generation !== requestGeneration || signal.aborted) {
        catalogAwaitingSearch = false;
        return;
      }
      feed = loaded;
      items = publicationsFromFeed(selectedSourceId, loaded, catalogItemKind());
      currentUrl = loaded.sourceUrl;
      refreshSmartGroups();
      selected = null;
      trail.splice(0, trail.length, { title: `${labels().search}: ${query}`, url: loaded.sourceUrl });
      setStatus('');
      renderCatalogTree();
      renderBreadcrumbs();
      renderItems();
      renderDetail();
      catalogAwaitingSearch = false;
      continueCatalogStream();
    } catch (error) {
      catalogBusy.clear();
      catalogAwaitingSearch = false;
      if (generation !== requestGeneration || signal.aborted || isAbortError(error)) return;
      if (!painted) items = [];
      setStatus(errorText(error, labels().offline), true);
      renderItems();
    }
  }

  async function refreshSources(): Promise<void> {
    const opdsList = await deps.opds.listSources();
    let webdavList: OpdsSource[] = [];
    if (deps.webdavSource !== undefined) {
      try {
        webdavList = await deps.webdavSource.listSources();
      } catch {
        webdavList = [];
      }
    }
    sources = [...asCatalogSources('opds', opdsList), ...asCatalogSources('webdav', webdavList)];
  }

  function sourceInputFromForm(editing?: CatalogSource): {
    input: OpdsSourceInput;
    kind: CatalogSourceKind;
    url: string;
    allowHttp: boolean;
  } {
    const data = new FormData(sourceForm);
    const kind: CatalogSourceKind = data.get('kind') === 'webdav' ? 'webdav' : 'opds';
    const auth = String(data.get('auth') ?? 'none');
    const url = String(data.get('url') ?? '');
    const allowHttp = data.get('allowHttp') === 'on';
    return {
      kind,
      url,
      allowHttp,
      input: {
        id: editing?.id,
        title: String(data.get('title') ?? ''),
        url,
        allowHttp,
        credentialRef: auth === 'keep' ? editing?.credentialRef : undefined,
        clearCredential:
          editing?.credentialRef !== undefined && auth === 'none' ? true : undefined,
        credential:
          auth === 'basic'
            ? {
                kind: 'basic',
                username: String(data.get('username') ?? ''),
                password: String(data.get('password') ?? ''),
              }
            : auth === 'bearer'
              ? { kind: 'bearer', token: String(data.get('token') ?? '') }
              : undefined,
      },
    };
  }

  function setFormStatus(message: string, kind: 'error' | 'success' | '' = ''): void {
    const statusEl = sourceForm.querySelector<HTMLElement>('.lightink-library-source-form-status');
    if (statusEl === null) return;
    statusEl.textContent = message;
    statusEl.hidden = message === '';
    if (kind === '') delete statusEl.dataset.status;
    else statusEl.dataset.status = kind;
  }

  function renderSourceForm(source?: CatalogSource, kind: CatalogSourceKind = 'opds'): void {
    sourceForm.replaceChildren();
    editingSourceKind = source?.kind ?? kind;
    const isWebDav = editingSourceKind === 'webdav';
    const makeInput = (name: string, type = 'text'): HTMLInputElement => {
      const input = doc.createElement('input');
      input.name = name;
      input.type = type;
      input.required = true;
      input.placeholder = labels()[name as keyof Labels] ?? name;
      input.setAttribute('aria-label', input.placeholder);
      return input;
    };
    const labeled = (field: HTMLElement, text: string): HTMLLabelElement => {
      const wrap = doc.createElement('label');
      wrap.className = 'lightink-library-field';
      const caption = doc.createElement('span');
      caption.textContent = text;
      wrap.append(caption, field);
      return wrap;
    };
    const actions = doc.createElement('div');
    actions.className = 'lightink-library-source-form-actions';
    const save = button(doc, labels().save, 'lightink-library-primary');
    save.type = 'submit';
    const cancel = button(doc, labels().cancel);
    cancel.addEventListener('click', () => {
      closeSourceForm();
    });
    actions.append(save);
    if (isWebDav && deps.webdavSource !== undefined) {
      const test = button(doc, labels().testConnection);
      test.addEventListener('click', () => void testWebDavSource());
      actions.append(test);
    }
    actions.append(cancel);
    const fields: HTMLElement[] = [];
    if (source === undefined && deps.webdavSource !== undefined) {
      const kindSelect = doc.createElement('select');
      kindSelect.name = 'kind';
      kindSelect.setAttribute('aria-label', labels().sourceKind);
      for (const value of ['opds', 'webdav'] as const) {
        const option = doc.createElement('option');
        option.value = value;
        option.textContent = value === 'opds' ? labels().opdsSource : labels().webdavSource;
        kindSelect.appendChild(option);
      }
      kindSelect.value = editingSourceKind;
      kindSelect.addEventListener('change', () => {
        editingSourceKind = kindSelect.value === 'webdav' ? 'webdav' : 'opds';
        // Keep public fields when correcting the protocol. Credentials and
        // the permission for insecure connections stay specific to a source.
        const name = title.value;
        const address = url.value;
        renderSourceForm(undefined, editingSourceKind);
        const nextName = sourceForm.querySelector<HTMLInputElement>('input[name="title"]')!;
        const nextUrl = sourceForm.querySelector<HTMLInputElement>('input[name="url"]')!;
        nextName.value = name;
        nextUrl.value = address;
        sourceForm.querySelector('select')?.focus();
      });
      fields.push(labeled(kindSelect, labels().sourceKind));
    } else {
      const hiddenKind = doc.createElement('input');
      hiddenKind.type = 'hidden';
      hiddenKind.name = 'kind';
      hiddenKind.value = editingSourceKind;
      fields.push(hiddenKind);
    }
    const title = makeInput('title');
    const url = makeInput('url', 'url');
    url.setAttribute('aria-label', isWebDav ? labels().webdavUrl : labels().url);
    url.placeholder = isWebDav ? 'https://example.org/dav/books/' : 'https://example.org/opds';
    url.spellcheck = false;
    const auth = doc.createElement('select');
    auth.name = 'auth';
    auth.setAttribute('aria-label', labels().auth);
    const username = makeInput('username');
    const password = makeInput('password', 'password');
    const token = makeInput('token', 'password');
    const credentials = doc.createElement('div');
    credentials.className = 'lightink-library-source-credentials';
    const userField = labeled(username, labels().username);
    const passwordField = labeled(password, labels().password);
    const tokenField = labeled(token, labels().token);
    credentials.append(userField, passwordField, tokenField);
    // autocomplete 令牌：url/username/current-password 让密码管理器与浏览器
    // 自动填充能认出凭据字段；title/token 是应用数据，显式关掉避免误填。
    // （'url' 不在 TS AutoFill 联合类型内，统一走 setAttribute。）
    title.setAttribute('autocomplete', 'off');
    url.setAttribute('autocomplete', 'url');
    username.setAttribute('autocomplete', 'username');
    password.setAttribute('autocomplete', 'current-password');
    token.setAttribute('autocomplete', 'off');
    username.required = false;
    password.required = false;
    token.required = false;
    username.hidden = password.hidden = token.hidden = true;
    const allowLabel = doc.createElement('label');
    const allow = doc.createElement('input');
    allow.type = 'checkbox';
    allow.name = 'allowHttp';
    allowLabel.append(allow, doc.createTextNode(labels().allowHttp));
    auth.addEventListener('change', () => {
      username.hidden = password.hidden = auth.value !== 'basic';
      token.hidden = auth.value !== 'bearer';
      userField.hidden = passwordField.hidden = username.hidden;
      tokenField.hidden = token.hidden;
      credentials.hidden = username.hidden && token.hidden;
      username.required = password.required = auth.value === 'basic';
      token.required = auth.value === 'bearer';
    });
    if (source?.credentialRef !== undefined) {
      const option = doc.createElement('option');
      option.value = 'keep';
      option.textContent = labels().keepAuth;
      auth.appendChild(option);
    }
    for (const value of ['none', 'basic', 'bearer'] as const) {
      const option = doc.createElement('option');
      option.value = value;
      option.textContent = labels()[value];
      auth.appendChild(option);
    }
    const formStatus = doc.createElement('p');
    formStatus.className = 'lightink-library-source-form-status';
    formStatus.setAttribute('role', 'status');
    formStatus.hidden = true;
    const editLabel = isWebDav ? labels().editWebDav : labels().editSource;
    const sourceLabel = source === undefined ? labels().addSource : editLabel;
    sourceDialogTitle.textContent = sourceLabel;
    sourceDialog.removeAttribute('aria-label');
    labelModal(sourceDialog, sourceDialogTitle);
    sourceDismiss.title = labels().cancel;
    sourceDismiss.setAttribute('aria-label', labels().cancel);
    sourceForm.append(
      ...fields,
      labeled(title, labels().title),
      labeled(url, isWebDav ? labels().webdavUrl : labels().url),
      labeled(auth, labels().auth),
      credentials,
      allowLabel,
      formStatus,
      actions,
    );
    title.value = source?.title ?? '';
    url.value = source?.url ?? '';
    allow.checked = source?.allowHttp ?? false;
    auth.value =
      source?.credentialRef !== undefined ? 'keep' : isWebDav && source === undefined ? 'basic' : 'none';
    auth.dispatchEvent(new Event('change'));
  }

  function showSourceOverlay(): void {
    ignoreSourceBackdrop = true;
    addSourceButton.classList.add('is-open');
    mountLibraryOverlay(sourceOverlay, root);
    sourceOverlay.hidden = false;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        ignoreSourceBackdrop = false;
      });
    });
  }

  function closeSourceForm(): void {
    editingSourceId = null;
    editingSourceKind = 'opds';
    sourceForm.reset();
    sourceOverlay.hidden = true;
    addSourceButton.classList.remove('is-open');
    restoreFormOrigin(sourceOverlay, addSourceButton);
  }

  function openSourceForm(source?: CatalogSource): void {
    rememberFormOrigin(sourceOverlay);
    editingSourceId = source?.id ?? null;
    editingSourceKind = source?.kind ?? 'opds';
    renderSourceForm(source, editingSourceKind);
    showSourceOverlay();
    sourceForm.querySelector<HTMLInputElement>('input[name="title"]')?.focus();
  }

  async function testWebDavSource(): Promise<void> {
    if (deps.webdavSource === undefined) return;
    const editing = sources.find(
      (candidate) => candidate.id === editingSourceId && candidate.kind === 'webdav',
    );
    const { input, url, allowHttp } = sourceInputFromForm(editing);
    if (httpRequiresAllow(url) && !allowHttp) {
      setFormStatus(labels().httpNotAllowed, 'error');
      return;
    }
    try {
      await deps.webdavSource.test(input);
      setFormStatus(labels().testConnectionOk, 'success');
    } catch (error) {
      setFormStatus(errorText(error, labels().offline), 'error');
    }
  }

  async function saveSource(): Promise<void> {
    const editing = sources.find(
      (candidate) =>
        candidate.id === editingSourceId && candidate.kind === editingSourceKind,
    );
    const { input, kind, url, allowHttp } = sourceInputFromForm(editing);
    if (httpRequiresAllow(url) && !allowHttp) {
      setFormStatus(labels().httpNotAllowed, 'error');
      return;
    }
    try {
      const saved =
        kind === 'webdav'
          ? deps.webdavSource === undefined
            ? undefined
            : await deps.webdavSource.addSource(input)
          : await deps.opds.addSource(input);
      if (saved === undefined) return;
      emptyFailure = '';
      await refreshSources();
      closeSourceForm();
      await openCatalog(saved.id);
    } catch (error) {
      const message = errorText(error, labels().offline);
      setFormStatus(message, 'error');
      if (items.length === 0 && shelfItems.length === 0) {
        emptyFailure = message;
        closeSourceForm();
        await activateShelf();
      }
    }
  }

  async function removeSource(source: CatalogSource): Promise<void> {
    // 与删除书籍/清缓存同一防误触标准：先过确认弹层，再调客户端删除。
    const name = source.title === '' ? labels().deleteSource : source.title;
    const choice = await showConfirmDialog(doc, {
      title: labels().deleteSource,
      message: labels().deleteSourceConfirm.replace('{name}', name),
      buttons: [
        { id: 'remove', label: labels().deleteSource, kind: 'danger' },
        { id: 'cancel', label: labels().cancel, kind: 'plain' },
      ],
      cancelId: 'cancel',
      themeHost: root,
    });
    if (choice !== 'remove') return;
    try {
      if (source.kind === 'webdav') {
        if (deps.webdavSource === undefined) return;
        await deps.webdavSource.removeSource(source.id);
      } else {
        await deps.opds.removeSource(source.id);
      }
      sources = sources.filter(
        (candidate) => !(candidate.id === source.id && candidate.kind === source.kind),
      );
      if (editingSourceId === source.id) closeSourceForm();
      if (selectedSourceId === source.id) closeCatalog();
      else renderSources();
    } catch (error) {
      notifyError(error);
    }
  }

  async function confirmRemoveItem(item: LibraryItem): Promise<boolean> {
    const name = displayBookTitle(item);
    const choice = await showConfirmDialog(doc, {
      title: labels().remove,
      message: labels().removeConfirm.replace('{name}', name === '' ? labels().remove : name),
      buttons: [
        { id: 'remove', label: labels().remove, kind: 'danger' },
        { id: 'cancel', label: labels().cancel, kind: 'plain' },
      ],
      cancelId: 'cancel',
      themeHost: root,
    });
    return choice === 'remove';
  }

  function applyItemRemovedLocally(itemId: string): void {
    importedItemIds.delete(itemId);
    items = items.filter((candidate) => candidate.item.id !== itemId);
    shelfItems = shelfItems.filter((candidate) => candidate.item.id !== itemId);
    memberships = memberships.filter((entry) => entry.itemId !== itemId);
    tagMemberships = tagMemberships.filter((entry) => entry.itemId !== itemId);
    selectedIds.delete(itemId);
    if (selected?.item.id === itemId) {
      selected = null;
      detailEditingItemId = null;
      detailEditDraft = null;
      detailEditError = '';
    }
  }

  async function removeItem(item: LibraryItem): Promise<void> {
    if (!(await confirmRemoveItem(item))) return;
    try {
      await deps.library.removeItem(item.id);
      applyItemRemovedLocally(item.id);
      refreshSmartGroups();
      renderGroups();
      renderContinueBar();
      renderItems();
      renderDetail();
      deps.onLocalChange?.();
    } catch (error) {
      notifyError(error);
    }
  }

  async function initialLoad(): Promise<void> {
    const generation = ++requestGeneration;
    beginBlockingLoad();
    lastAction = initialLoad;
    try {
      await refreshSources();
    } catch (error) {
      if (generation !== requestGeneration) return;
      if (catalogActive()) {
        setStatus(errorText(error, labels().offline), true);
        return;
      }
      items = [];
      setStatus(errorText(error, labels().sourceListFailed), true);
      renderContinueBar();
      renderItems();
      return;
    }
    if (generation !== requestGeneration) return;
    try {
      if (catalogActive()) {
        syncPageChrome();
        renderSources();
        await loadFeed(currentUrl);
        return;
      }
      if (activeSection === 'sources') {
        syncPageChrome();
        renderSources();
        return;
      }
      if (activeSection === 'manage') {
        syncPageChrome();
        renderSources();
        await manage.refreshCache();
        return;
      }
      activeSection = 'shelf';
      selectedSourceId = null;
      syncPageChrome();
      renderGroups();
      await loadPersistedItems();
    } catch (error) {
      if (generation !== requestGeneration) return;
      if (catalogActive()) {
        setStatus(errorText(error, labels().offline), true);
        return;
      }
      items = [];
      setStatus(errorText(error, labels().libraryLoadFailed), true);
      renderContinueBar();
      renderItems();
    }
  }

  function retranslate(): void {
    const l = labels();
    root.setAttribute('aria-label', l.library);
    shelfThemeToggle.title = translate(deps.getLocale(), 'view.toggleTheme');
    shelfThemeToggle.setAttribute('aria-label', shelfThemeToggle.title);
    manageNavButton.textContent = l.manage;
    manageNavButton.prepend(createNavIcon(doc, NAV_ICON_PATHS.settings));
    manageNavButton.title = l.manage;
    manageNavButton.setAttribute('aria-label', l.manage);
    sourceTitle.textContent = l.sources;
    tabbar?.setLabels(tabbarLabels());
    headerImport.title = l.importLocal;
    headerImport.setAttribute('aria-label', l.importLocal);
    headerImportLabel.textContent = l.importShort;
    headerAssistant.title = l.assistantEntry;
    headerAssistant.setAttribute('aria-label', l.assistantEntry);
    headerAssistantLabel.textContent = l.assistantEntry;
    const paletteShortcut = deps.formatShortcut?.('Ctrl+Shift+P') ?? 'Ctrl+Shift+P';
    const paletteHint = `${l.commandPalette} (${paletteShortcut})`;
    headerPalette.title = paletteHint;
    headerPalette.setAttribute('aria-label', paletteHint);
    searchClear.title = l.clear;
    searchClear.setAttribute('aria-label', l.clear);
    searchButton.textContent = l.search;
    navResize.title = l.resizeNav;
    navResize.setAttribute('aria-label', l.resizeNav);
    addSourceButton.title = l.addSource;
    addSourceButton.setAttribute('aria-label', l.addSource);
    if (bookSourcesButton !== null) {
      bookSourcesButton.title = l.bookSources;
      bookSourcesButton.setAttribute('aria-label', l.bookSources);
    }
    bookSourcePanel?.retranslate();
    previousButton.textContent = l.prev;
    nextButton.textContent = l.next;
    setNavRailCollapsed(navRailCollapsed, false);
    groupHeader.title = l.groups;
    smartGroupHeader.title = l.smartGroups;
    sourceHeader.title = l.sources;
    manage.retranslate();
    syncPageChrome();
    renderGroups();
    renderSources();
    renderBreadcrumbs();
    renderContinueBar();
    renderItems();
    if (catalogActive()) renderDetail();
    renderSourceForm(
      sources.find((source) => source.id === editingSourceId && source.kind === editingSourceKind),
      editingSourceKind,
    );
    if (membershipItemId !== null) openMembershipEditor(membershipItemId);
    if (membershipBatchItemIds !== null) openBatchMembershipEditor(membershipBatchItemIds);
    if (tagDialogMode?.kind === 'assign' || tagDialogMode?.kind === 'batch-assign') {
      openTagDialog(tagDialogMode);
    }
    // R1：引导对话框打开期间语言切换——按当前 LABELS 重渲染（getter 持有）。
    onboardingGuide?.retranslate();
  }

  function syncSearchClear(): void {
    const empty = searchInput.value.trim() === '';
    searchClear.hidden = empty;
    searchForm.dataset.hasQuery = empty ? 'false' : 'true';
  }

  function clearCatalogSearchTimer(): void {
    if (catalogSearchTimer !== null) {
      clearTimeout(catalogSearchTimer);
      catalogSearchTimer = null;
    }
  }

  function scheduleCatalogLiveSearch(immediate: boolean): void {
    clearCatalogSearchTimer();
    const query = searchInput.value.trim();
    if (selectedSource()?.kind === 'webdav' || query === '') {
      void search();
      return;
    }
    if (query.length < liveSearchMinChars(query)) return;
    if (immediate) {
      void search();
      return;
    }
    catalogSearchTimer = setTimeout(() => {
      catalogSearchTimer = null;
      void search();
    }, CATALOG_SEARCH_DEBOUNCE_MS);
  }

  searchInput.addEventListener('compositionstart', () => {
    catalogComposing = true;
  });
  searchInput.addEventListener('compositionend', () => {
    catalogComposing = false;
    syncSearchClear();
    if (catalogActive()) scheduleCatalogLiveSearch(false);
    else void search();
  });
  searchInput.addEventListener('input', (event) => {
    syncSearchClear();
    if (catalogComposing || (event instanceof InputEvent && event.isComposing)) return;
    if (catalogActive()) {
      if (searchInput.value.trim() !== '') noteCatalogSearchOrigin();
      scheduleCatalogLiveSearch(false);
      return;
    }
    void search();
  });
  searchInput.addEventListener('keydown', (event) => {
    if (catalogComposing || event.isComposing || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (searchInput.value !== '') {
      searchInput.value = '';
      syncSearchClear();
      clearCatalogSearchTimer();
      void search();
      return;
    }
    searchInput.blur();
  });
  sortSelect.addEventListener('change', () => {
    const nextKey = sortSelect.value as ShelfSortKey;
    if (!SHELF_SORT_KEYS.includes(nextKey)) return;
    shelfSortKey = saveShelfSortKey(deps.themeStorage, nextKey);
    shelfSortDir = saveShelfSortDirection(deps.themeStorage, defaultSortDirectionFor(nextKey));
    syncShelfControls();
    renderItems();
  });
  sortDirButton.addEventListener('click', () => {
    shelfSortDir = saveShelfSortDirection(
      deps.themeStorage,
      shelfSortDir === 'asc' ? 'desc' : 'asc',
    );
    syncShelfControls();
    renderItems();
  });
  viewGridButton.addEventListener('click', () => {
    if (shelfViewMode === 'grid') return;
    shelfViewMode = saveShelfViewMode(deps.themeStorage, 'grid');
    syncShelfControls();
    renderItems();
  });
  viewListButton.addEventListener('click', () => {
    if (shelfViewMode === 'list') return;
    shelfViewMode = saveShelfViewMode(deps.themeStorage, 'list');
    syncShelfControls();
    renderItems();
  });
  selectToggleButton.addEventListener('click', () => {
    if (multiSelectActive) {
      exitMultiSelect();
      return;
    }
    multiSelectActive = true;
    renderItems();
    batchSelectAllBtn.focus({ preventScroll: true });
  });
  batchSelectAllBtn.addEventListener('click', () => {
    retryOffline = null;
    const shown = visibleItems();
    if (shown.length === 0) return;
    if (selectedIds.size === shown.length) {
      selectedIds = new Set();
      selectionAnchorId = null;
    } else {
      selectedIds = new Set(shown.map((display) => display.item.id));
      selectionAnchorId = shown[0]?.item.id ?? null;
    }
    syncSelection();
  });
  batchMoreBtn.addEventListener('click', () => {
    const rect = batchMoreBtn.getBoundingClientRect();
    const commands = [batchFinishedBtn, batchReadingBtn, batchOfflineBtn, batchRemoveBtn];
    const items = commands.map((action): MenuItem => ({
      id: action.dataset.batchAction!,
      label: action.textContent ?? '',
      enabled: () => !action.disabled,
      action: () => action.click(),
    }));
    items.splice(items.length - 1, 0, menuSeparator('remove-divider'));
    createContextMenu(items, { x: rect.left, y: rect.bottom + 5 }, doc, { trigger: batchMoreBtn });
  });
  batchGroupBtn.addEventListener('click', () => {
    const ids = selectedShelfDisplays().map((display) => display.item.id);
    if (ids.length === 0) return;
    openBatchMembershipEditor(ids);
  });
  batchTagsBtn.addEventListener('click', () => {
    const ids = selectedShelfDisplays().map((display) => display.item.id);
    if (ids.length === 0) return;
    openTagDialog({ kind: 'batch-assign', itemIds: ids });
  });
  const runBatchStatus = (statusTarget: 'finished' | 'in-progress'): void => {
    const chosen = selectedShelfDisplays();
    if (chosen.length === 0) return;
    const storage = continueStorage();
    if (storage === null) return;
    const actionLabel =
      statusTarget === 'finished' ? labels().batchMarkFinished : labels().batchMarkReading;
    void runBatchAndReport(actionLabel, chosen, (display) => {
      const updated = setLibraryProgressStatus(storage, display.item, statusTarget);
      return updated ? 'succeeded' : 'skipped';
    });
  };
  batchFinishedBtn.addEventListener('click', () => runBatchStatus('finished'));
  batchReadingBtn.addEventListener('click', () => runBatchStatus('in-progress'));
  batchOfflineBtn.addEventListener('click', () => {
    const chosen = selectedShelfDisplays();
    if (chosen.length === 0 || deps.library.setOfflinePinned === undefined) return;
    const managed = chosen.filter((display) => isManagedItem(display.item));
    if (managed.length === 0) return;
    const nextPinned = retryOffline?.pinned
      ?? !managed.every((display) => display.item.offlinePinned === true);
    const actionLabel = nextPinned ? labels().batchKeepOffline : labels().batchRemoveOffline;
    void runBatchAndReport(actionLabel, chosen, async (display) => {
      if (!isManagedItem(display.item)) return 'skipped';
      await deps.library.setOfflinePinned!(display.item.id, nextPinned);
      updateItemInMemory({ ...display.item, offlinePinned: nextPinned });
      return 'succeeded';
    }, nextPinned);
  });
  batchRemoveBtn.addEventListener('click', async () => {
    const chosen = selectedShelfDisplays();
    if (chosen.length === 0) return;
    const choice = await showConfirmDialog(doc, {
      title: labels().batchRemove,
      message: labels().batchRemoveConfirm.replace('{count}', String(chosen.length)),
      buttons: [
        { id: 'remove', label: labels().batchRemove, kind: 'danger' },
        { id: 'cancel', label: labels().cancel, kind: 'plain' },
      ],
      cancelId: 'cancel',
      themeHost: root,
    });
    if (choice !== 'remove') return;
    await runBatchAndReport(labels().batchRemove, chosen, async (display) => {
      await deps.library.removeItem(display.item.id);
      applyItemRemovedLocally(display.item.id);
    });
  });
  batchExitBtn.addEventListener('click', () => {
    exitMultiSelect();
  });
  searchClear.addEventListener('click', () => {
    searchInput.value = '';
    syncSearchClear();
    clearCatalogSearchTimer();
    void search();
  });
  searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    clearCatalogSearchTimer();
    void search();
    syncSearchClear();
  });
  function dismissNavDrawer(returnFocus = false): void {
    if (navBackdrop.hidden) return;
    setNavRailCollapsed(true, false);
    if (returnFocus) navCollapse.focus({ preventScroll: true });
  }

  navCollapse.addEventListener('click', () => {
    setNavRailCollapsed(!navRailCollapsed, !isNarrowDesktopViewport());
    if (!navBackdrop.hidden) {
      navPane.querySelector<HTMLButtonElement>('button.is-active, button[data-shelf-group]')?.focus();
    }
  });
  navBackdrop.addEventListener('click', () => dismissNavDrawer(true));
  headerMain.addEventListener('focusin', () => dismissNavDrawer());
  headerImport.addEventListener('click', () => {
    void importLocalBook();
  });
  let navResizePointerId: number | null = null;
  let navResizeBodyTransition = '';
  const finishNavResize = (event: PointerEvent): void => {
    if (navResizePointerId !== event.pointerId) return;
    navResizePointerId = null;
    body.style.transition = navResizeBodyTransition;
    try {
      navResize.releasePointerCapture(event.pointerId);
    } catch {
      /* already released */
    }
    if (navWidthPx !== null) saveNavWidth(deps.themeStorage, navWidthPx);
  };
  navResize.addEventListener('pointerdown', (event) => {
    if (navRailCollapsed || event.button !== 0) return;
    event.preventDefault();
    navResizePointerId = event.pointerId;
    navResizeBodyTransition = body.style.transition;
    body.style.transition = 'none';
    navResize.setPointerCapture(event.pointerId);
    applyNavWidth(event.clientX - navPane.getBoundingClientRect().left);
    if (navWidthPx !== null) saveNavWidth(deps.themeStorage, navWidthPx);
  });
  navResize.addEventListener('pointermove', (event) => {
    if (navResizePointerId !== event.pointerId) return;
    applyNavWidth(event.clientX - navPane.getBoundingClientRect().left);
    if (navWidthPx !== null) saveNavWidth(deps.themeStorage, navWidthPx);
  });
  navResize.addEventListener('pointerup', finishNavResize);
  navResize.addEventListener('pointercancel', finishNavResize);
  addGroupButton.addEventListener('click', () => {
    openGroupEditor({ kind: 'create' });
  });
  groupToggle.addEventListener('click', () => {
    groupListCollapsed = !groupListCollapsed;
    setNavSectionCollapsed(
      groupToggle,
      groupBody,
      desktopOnlyCollapsed(groupListCollapsed),
      labels().groups,
    );
  });
  smartGroupToggle.addEventListener('click', () => {
    smartGroupListCollapsed = !smartGroupListCollapsed;
    setNavSectionCollapsed(
      smartGroupToggle,
      smartGroupBody,
      desktopOnlyCollapsed(smartGroupListCollapsed),
      labels().smartGroups,
    );
  });
  tagToggle.addEventListener('click', () => {
    tagListCollapsed = !tagListCollapsed;
    setNavSectionCollapsed(
      tagToggle,
      tagBody,
      desktopOnlyCollapsed(tagListCollapsed),
      labels().tags,
    );
  });
  addTagButton.addEventListener('click', () => {
    openTagDialog({ kind: 'create' });
  });
  sourceToggle.addEventListener('click', () => {
    sourceListCollapsed = !sourceListCollapsed;
    setNavSectionCollapsed(
      sourceToggle,
      sourceBody,
      desktopOnlyCollapsed(sourceListCollapsed),
      labels().sources,
    );
  });
  // 点「智能分组」「书库源」整行折叠/展开；+ 与筛选按钮除外。
  for (const [heading, toggle] of [
    [groupHeader, groupToggle],
    [smartGroupHeader, smartGroupToggle],
    [tagHeader, tagToggle],
    [sourceHeader, sourceToggle],
  ] as const) {
    heading.addEventListener('click', (event) => {
      if (navRailCollapsed) {
        setNavRailCollapsed(false, !isNarrowDesktopViewport());
        return;
      }
      if (event.target instanceof Element && event.target.closest('button') !== null) return;
      toggle.click();
    });
  }
  // 分区筛选：搜索按钮展开/收起输入框，输入即过滤，Esc 清空或收起。
  // 分区折叠时输入框在 body 内不可见，先展开再显示筛选。
  function attachSectionFilter(
    refs: SectionFilterRefs,
    apply: (query: string) => void,
    expandSection?: () => void,
  ): void {
    refs.toggle.addEventListener('click', (event) => {
      event.stopPropagation();
      const show = refs.wrap.hidden;
      if (show) expandSection?.();
      refs.wrap.hidden = !show;
      refs.toggle.setAttribute('aria-expanded', String(show));
      refs.clear.hidden = refs.input.value.trim() === '';
      if (show) {
        refs.input.focus();
        return;
      }
      if (refs.input.value !== '') {
        refs.input.value = '';
        refs.clear.hidden = true;
        apply('');
      }
    });
    refs.clear.addEventListener('click', (event) => {
      event.stopPropagation();
      if (refs.input.value === '') {
        refs.wrap.hidden = true;
        refs.toggle.setAttribute('aria-expanded', 'false');
        refs.input.blur();
        return;
      }
      refs.input.value = '';
      refs.clear.hidden = true;
      apply('');
      refs.input.focus();
    });
    refs.input.addEventListener('input', () => {
      refs.clear.hidden = refs.input.value.trim() === '';
      apply(refs.input.value);
    });
    refs.input.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (refs.input.value !== '') {
        refs.input.value = '';
        refs.clear.hidden = true;
        apply('');
        return;
      }
      refs.wrap.hidden = true;
      refs.toggle.setAttribute('aria-expanded', 'false');
    });
  }
  attachSectionFilter(
    groupFilter,
    (query) => {
      groupFilterQuery = query;
      renderGroups();
    },
    () => {
      if (!groupListCollapsed) return;
      groupListCollapsed = false;
      setNavSectionCollapsed(groupToggle, groupBody, false, labels().groups);
    },
  );
  attachSectionFilter(
    smartGroupFilter,
    (query) => {
      smartGroupFilterQuery = query;
      renderSmartGroups();
    },
    () => {
      if (!smartGroupListCollapsed) return;
      smartGroupListCollapsed = false;
      setNavSectionCollapsed(smartGroupToggle, smartGroupBody, false, labels().smartGroups);
    },
  );
  attachSectionFilter(
    sourceFilter,
    (query) => {
      sourceFilterQuery = query;
      renderSources();
    },
    () => {
      if (!sourceListCollapsed) return;
      sourceListCollapsed = false;
      setNavSectionCollapsed(sourceToggle, sourceBody, false, labels().sources);
    },
  );
  attachSectionFilter(
    tagFilter,
    (query) => {
      tagFilterQuery = query;
      renderTags();
    },
    () => {
      if (!tagListCollapsed) return;
      tagListCollapsed = false;
      setNavSectionCollapsed(tagToggle, tagBody, false, labels().tags);
    },
  );
  groupEditor.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (groupEditorMode === null) return;
    const name = groupNameInput.value.trim();
    if (name === '') {
      deps.notify(labels().groupNameRequired, 'warning');
      return;
    }
    try {
      if (groupEditorMode.kind === 'create') {
        if (deps.library.createGroup === undefined) return;
        const parentId = groupParentSelect.value === '' ? undefined : groupParentSelect.value;
        if (!canPlaceGroup(groups, undefined, parentId)) {
          deps.notify(labels().invalidGroupMove, 'warning');
          return;
        }
        const created = await deps.library.createGroup(name, parentId);
        groupListCollapsed = false;
        if (created.parentId !== undefined) expandedGroupIds.add(created.parentId);
        if (pendingAddItemId !== null) {
          const itemId = pendingAddItemId;
          pendingAddItemId = null;
          await addItemToGroup(created.id, itemId);
        }
      } else {
        if (deps.library.updateGroup === undefined) return;
        await deps.library.updateGroup(groupEditorMode.groupId, name);
      }
      closeGroupEditor();
      await reloadGroups();
      deps.onLocalChange?.();
    } catch (error) {
      notifyError(error);
    }
  });
  groupEditorCancel.addEventListener('click', () => closeGroupEditor());
  filterToggle.addEventListener('click', () => {
    if (!isMobileLibraryChrome() || activeSection !== 'shelf') return;
    // 开合口径与 aria-expanded / 过渡状态机一致（data-open，T3-A2 FB3）：
    // conceal 窗口（hidden 延迟落地）内二次点击是「重开」，不再被吞成二次 close。
    if (filterSheet.dataset.open !== undefined) {
      closeFilterSheet();
      return;
    }
    openFilterSheet();
  });
  groupsButton.addEventListener('click', () => {
    if (groupsSheet.dataset.open !== undefined) {
      closeGroupsSheet();
      return;
    }
    openGroupsSheet();
  });
  const unbindGroupOverlayReveal = bindOverlayKeyboardReveal(groupOverlay);
  const unbindSourceOverlayReveal = bindOverlayKeyboardReveal(sourceOverlay);
  const unbindMembershipOverlayReveal = bindOverlayKeyboardReveal(membershipOverlay);
  const unbindGroupsSheetDrag = bindSheetDrag(groupsSheetHandle, {
    sheet: groupsSheetDialog,
    // 容器（data-open 宿主）是外层 sheet：拖拽开始时作废在途关闭（FB5）。
    container: groupsSheet,
    onClose: () => {
      closeGroupsSheet();
    },
  });
  const unbindFilterSheetDrag = bindSheetDrag(filterSheetHandle, {
    sheet: filterSheetDialog,
    container: filterSheet,
    onClose: () => {
      closeFilterSheet();
    },
  });
  filterSheetBackdrop.addEventListener('click', () => {
    closeFilterSheet();
  });
  groupsSheetBackdrop.addEventListener('click', () => {
    closeGroupsSheet();
  });
  groupOverlay.addEventListener('click', (event) => {
    if (ignoreGroupBackdrop || event.target !== groupOverlay) return;
    closeGroupEditor();
  });
  groupList.addEventListener('dragover', (event) => {
    if (event.dataTransfer?.types !== undefined) event.preventDefault();
  });
  groupList.addEventListener('drop', (event) => {
    event.preventDefault();
    const draggedGroup = event.dataTransfer?.getData('application/x-lightink-library-group') ?? '';
    if (draggedGroup !== '') void moveCustomGroup(draggedGroup, undefined, groups.length);
  });
  membershipForm.addEventListener('change', (event) => {
    if (
      event.target instanceof HTMLInputElement &&
      event.target.name === 'membership' &&
      event.target.dataset.mixed === 'true'
    ) {
      event.target.dataset.mixed = 'false';
      event.target.indeterminate = false;
    }
  });
  membershipForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const allCheckboxes = Array.from(
      membershipOptions.querySelectorAll<HTMLInputElement>('input[name="membership"]'),
    );
    const groupIds = allCheckboxes.filter((input) => input.checked).map((input) => input.value);
    if (membershipBatchItemIds !== null) {
      const addGroupIds = new Set<string>();
      const removeGroupIds = new Set<string>();
      for (const checkbox of allCheckboxes) {
        if (checkbox.dataset.mixed === 'true') continue;
        if (checkbox.checked) addGroupIds.add(checkbox.value);
        else removeGroupIds.add(checkbox.value);
      }
      const targetIds = membershipBatchItemIds;
      const targets = targetIds
        .map((id) => items.find((candidate) => candidate.item.id === id))
        .filter((entry): entry is DisplayItem => entry !== undefined);
      closeMembershipEditor();
      if (addGroupIds.size === 0 && removeGroupIds.size === 0) {
        deps.notify(`${labels().batchAddToGroup}: ${labels().batchNothingChanged}`, 'warning');
        return;
      }
      await runBatchAndReport(labels().batchAddToGroup, targets, async (display) => {
        const current = new Set(
          memberships
            .filter((entry) => entry.itemId === display.item.id)
            .map((entry) => entry.groupId),
        );
        const toAdd = Array.from(addGroupIds).filter((groupId) => !current.has(groupId));
        const toRemove = Array.from(removeGroupIds).filter((groupId) => current.has(groupId));
        if (toAdd.length === 0 && toRemove.length === 0) {
          return 'skipped';
        }
        if (deps.library.setGroupMember !== undefined) {
          for (const groupId of toAdd) {
            await deps.library.setGroupMember(groupId, display.item.id, true);
            memberships.push({ groupId, itemId: display.item.id });
          }
          for (const groupId of toRemove) {
            await deps.library.setGroupMember(groupId, display.item.id, false);
            memberships = memberships.filter(
              (entry) => !(entry.groupId === groupId && entry.itemId === display.item.id),
            );
          }
          return 'succeeded';
        }
        if (deps.library.setItemGroups !== undefined) {
          for (const groupId of toAdd) current.add(groupId);
          for (const groupId of toRemove) current.delete(groupId);
          const nextGroupIds = Array.from(current);
          await deps.library.setItemGroups(display.item.id, nextGroupIds);
          memberships = memberships.filter((entry) => entry.itemId !== display.item.id);
          memberships.push(...nextGroupIds.map((groupId) => ({ groupId, itemId: display.item.id })));
          return 'succeeded';
        }
        return 'skipped';
      });
      return;
    }
    if (membershipItemId === null) return;
    const itemId = membershipItemId;
    const offlinePin = membershipOptions.querySelector<HTMLInputElement>(
      'input[name="offlinePinned"]',
    );
    try {
      if (deps.library.setItemGroups !== undefined) {
        await deps.library.setItemGroups(itemId, groupIds);
        memberships = memberships.filter((entry) => entry.itemId !== itemId);
        memberships.push(...groupIds.map((groupId) => ({ groupId, itemId })));
      }
      if (offlinePin !== null && deps.library.setOfflinePinned !== undefined) {
        await deps.library.setOfflinePinned(itemId, offlinePin.checked);
        const current = items.find((candidate) => candidate.item.id === itemId)?.item;
        if (current !== undefined) {
          updateItemInMemory({ ...current, offlinePinned: offlinePin.checked });
        }
      }
      closeMembershipEditor();
      renderItems();
      deps.onLocalChange?.();
    } catch (error) {
      notifyError(error);
    }
  });
  membershipCancel.addEventListener('click', () => closeMembershipEditor());
  membershipOverlay.addEventListener('pointerdown', (event) => {
    if (event.target === membershipOverlay) closeMembershipEditor();
  });
  /*
   * 浮层收纳（§3.2/§4.8）：挂到 document.body 的浮层不再把 keydown 冒泡给
   * root，焦点进浮层后 Esc 关不掉——capture 脚本必须逐个点取消钮兜底。
   * 这里给每个 portaled 浮层挂自身的 Esc：逐层退（只关焦点所在的最上层），
   * root 键盘链仍覆盖焦点留在书架内的情形。
   */
  const bindPortaledOverlayKeys = (overlay: HTMLElement, close: () => void): void => {
    overlay.addEventListener('keydown', (event) => {
      if (event.isComposing || overlay.hidden) return;
      containTabKey(event, overlay);
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    });
  };
  bindPortaledOverlayKeys(membershipOverlay, closeMembershipEditor);
  bindPortaledOverlayKeys(groupOverlay, closeGroupEditor);
  bindPortaledOverlayKeys(sourceOverlay, closeSourceForm);
  bindPortaledOverlayKeys(groupsSheet, closeGroupsSheet);
  bindPortaledOverlayKeys(filterSheet, closeFilterSheet);
  bindPortaledOverlayKeys(tagEditor.element, closeTagDialog);
  tagEditor.form.addEventListener('change', (event) => {
    if (
      event.target instanceof HTMLInputElement &&
      event.target.name === 'tag' &&
      event.target.dataset.mixed === 'true'
    ) {
      event.target.dataset.mixed = 'false';
      event.target.indeterminate = false;
    }
  });
  tagEditor.form.addEventListener('submit', (event) => {
    event.preventDefault();
    void submitTagDialog();
  });
  tagEditor.form
    .querySelector<HTMLButtonElement>('[data-tag-editor-action="create"]')
    ?.addEventListener('click', () => void createTagFromDialog());
  tagEditor.form
    .querySelector<HTMLButtonElement>('[data-tag-editor-action="delete"]')
    ?.addEventListener('click', () => void submitTagDialog());
  tagEditor.form
    .querySelector<HTMLButtonElement>('[data-tag-editor-action="cancel"]')
    ?.addEventListener('click', () => closeTagDialog());
  tagEditor.element.addEventListener('pointerdown', (event) => {
    if (event.target === tagEditor.element) closeTagDialog();
  });
  root.addEventListener('keydown', (event) => {
    // 书源面板挂在 body 上，焦点留在面板外（如触发按钮）时 Esc 也要能关掉它。
    if (event.isComposing || catalogComposing) return;
    if (event.key === 'Escape' && bookSourcePanel !== null && bookSourcePanel.visible) {
      event.preventDefault();
      bookSourcePanel.hide();
      bookSourcesButton?.focus();
      return;
    }
    if (event.key === 'Escape' && !filterSheet.hidden) {
      event.preventDefault();
      closeFilterSheet();
      return;
    }
    if (event.key === 'Escape' && !groupsSheet.hidden) {
      event.preventDefault();
      closeGroupsSheet();
      return;
    }
    if (event.key === 'Escape' && !groupOverlay.hidden) {
      event.preventDefault();
      closeGroupEditor();
      return;
    }
    if (event.key === 'Escape' && !membershipOverlay.hidden) {
      event.preventDefault();
      closeMembershipEditor();
      return;
    }
    if (event.key === 'Escape' && !tagEditor.element.hidden) {
      event.preventDefault();
      closeTagDialog();
      return;
    }
    if (event.key === 'Escape' && !sourceOverlay.hidden) {
      event.preventDefault();
      closeSourceForm();
      return;
    }
    if (event.key === 'Escape' && tagIndex !== null) {
      event.preventDefault();
      closeTagIndex();
      return;
    }
    if (event.key === 'Escape' && !navBackdrop.hidden && !event.defaultPrevented) {
      event.preventDefault();
      dismissNavDrawer(true);
      return;
    }
    if (event.key === 'Escape' && !detail.hidden && detailEditingItemId !== null) {
      event.preventDefault();
      cancelDetailMetadataEdit();
      return;
    }
    if (event.key === 'Escape' && multiSelectActive) {
      event.preventDefault();
      exitMultiSelect();
      return;
    }
    if (event.key === 'Escape' && !detail.hidden) {
      event.preventDefault();
      closeDetail();
      return;
    }
    // 缓存上限弹层以 overlay 语义消费合成 Escape（Android 返回）；
    // 弹层未打开时不消费，交还既有分层链。
    if (event.key === 'Escape' && activeSection === 'manage' && manage.handleEscape()) {
      event.preventDefault();
    }
  });

  const isEditableKeyTarget = (target: EventTarget | null): boolean => {
    if (!(target instanceof HTMLElement)) return false;
    if (target.isContentEditable) return true;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  };
  const hasOpenLibraryOverlay = (): boolean => {
    if (bookSourcePanel !== null && bookSourcePanel.visible) return true;
    if (!filterSheet.hidden || !groupsSheet.hidden || !detailBackdrop.hidden) return true;
    if (
      !groupOverlay.hidden ||
      !membershipOverlay.hidden ||
      !tagEditor.element.hidden ||
      !sourceOverlay.hidden
    ) {
      return true;
    }
    if (tagIndex !== null) return true;
    if (doc.querySelector('.lightink-modal-overlay:not([hidden])') !== null) return true;
    return false;
  };
  const focusSearch = (): boolean => {
    if (root.hidden || catalogActive() || hasOpenLibraryOverlay()) return false;
    if (activeSection === 'manage') return manage.focusSearch();
    if (activeSection !== 'shelf') return false;
    activateSearch();
    searchInput.focus();
    searchInput.select();
    return true;
  };
  const onDocumentKeyDown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented) return;
    if (root.hidden || (activeSection !== 'shelf' && activeSection !== 'manage') || catalogActive()) return;
    if (event.isComposing || catalogComposing || event.keyCode === 229) return;
    if (hasOpenLibraryOverlay()) return;
    if (event.key === 'Escape' && !navBackdrop.hidden && doc.activeElement === doc.body) {
      event.preventDefault();
      dismissNavDrawer(true);
      return;
    }
    if (event.key === 'Escape' && multiSelectActive) {
      event.preventDefault();
      exitMultiSelect();
      return;
    }
    const isSlash = event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey;
    const isFind =
      event.key.toLocaleLowerCase() === 'f' &&
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      !event.shiftKey;
    if (!isSlash && !isFind) return;
    if (isEditableKeyTarget(event.target)) return;
    if (focusSearch()) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  doc.addEventListener('keydown', onDocumentKeyDown);
  detailBackdrop.addEventListener('click', () => closeDetail());
  manageNavButton.addEventListener('click', () => void showManage());
  root.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  addSourceButton.addEventListener('click', () => {
    if (sourceOverlay.hidden || editingSourceId !== null) openSourceForm();
    else closeSourceForm();
  });
  sourceOverlay.addEventListener('click', (event) => {
    if (ignoreSourceBackdrop || event.target !== sourceOverlay) return;
    closeSourceForm();
  });
  sourceForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void saveSource();
  });
  catalogBack.addEventListener('click', () => goCatalogBack());
  retryButton.addEventListener('click', () => void lastAction?.());
  previousButton.addEventListener('click', () => {
    if (feed?.previousUrl != null && feed.previousUrl !== '') {
      void loadFeed(feed.previousUrl);
    }
  });
  nextButton.addEventListener('click', () => {
    void loadMoreCatalog();
  });
  itemList.addEventListener('keydown', (event) => {
    const rows = Array.from(itemList.querySelectorAll<HTMLButtonElement>('.lightink-library-item'));
    if (rows.length === 0) return;
    const shown = visibleItems();
    const current = doc.activeElement instanceof HTMLButtonElement ? rows.indexOf(doc.activeElement) : -1;
    const horizontal = event.key === 'ArrowRight' || event.key === 'ArrowLeft';
    const vertical = event.key === 'ArrowDown' || event.key === 'ArrowUp';
    const jumpBoundary = event.key === 'Home' || event.key === 'End';
    if (jumpBoundary && (activeSection === 'shelf' || catalogActive())) {
      event.preventDefault();
      const targetIdx = event.key === 'Home' ? 0 : rows.length - 1;
      rows[targetIdx]?.focus();
      if (catalogActive()) {
        const display = shown.find((candidate) => candidate.item.id === rows[targetIdx]?.dataset.itemId);
        if (display !== undefined) void selectItem(display);
      }
      return;
    }
    if (vertical || (horizontal && (activeSection === 'shelf' || catalogActive()))) {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1;
      let next = Math.max(0, Math.min(rows.length - 1, current + delta));
      if (
        vertical &&
        current >= 0 &&
        itemList.classList.contains('lightink-library-cover-wall') &&
        rows.length > 1
      ) {
        const rects = rows.map((el) => el.getBoundingClientRect());
        const currentRect = rects[current]!;
        const hasRealGridRows = rects.some((rect) => Math.abs(rect.top - currentRect.top) > 8);
        if (hasRealGridRows) {
          const centerX = currentRect.left + currentRect.width / 2;
          const candidates = rects
            .map((rect, idx) => ({ rect, idx }))
            .filter(({ rect }) =>
              delta > 0 ? rect.top > currentRect.top + 8 : rect.top < currentRect.top - 8,
            );
          if (candidates.length > 0) {
            const targetRowTop =
              delta > 0
                ? Math.min(...candidates.map(({ rect }) => rect.top))
                : Math.max(...candidates.map(({ rect }) => rect.top));
            const sameRow = candidates.filter(
              ({ rect }) => Math.abs(rect.top - targetRowTop) <= 12,
            );
            sameRow.sort(
              (a, b) =>
                Math.abs(a.rect.left + a.rect.width / 2 - centerX) -
                Math.abs(b.rect.left + b.rect.width / 2 - centerX),
            );
            if (sameRow[0] !== undefined) {
              next = sameRow[0].idx;
            }
          }
        }
      }
      rows[next]?.focus();
      if (catalogActive()) {
        const display = shown.find((candidate) => candidate.item.id === rows[next]?.dataset.itemId);
        if (display !== undefined) void selectItem(display);
      }
    } else if (event.key === 'Enter' && current >= 0) {
      event.preventDefault();
      const row = rows[current];
      if (multiSelectActive && row?.dataset.itemId !== undefined) {
        handleShelfCardSelection(row.dataset.itemId, event.shiftKey ? 'range' : 'toggle');
        return;
      }
      if (row?.dataset.libraryAction === 'import') {
        row.click();
        return;
      }
      if (activeSection === 'shelf' && !catalogActive() && multiSelectActive && row?.dataset.itemId !== undefined) {
        handleShelfCardSelection(row.dataset.itemId, 'toggle');
        return;
      }
      const display = shown.find((candidate) => candidate.item.id === row?.dataset.itemId);
      void openSelected(display ?? null);
    }
  });

  renderSourceForm();
  retranslate();

  function hide(options?: LibraryHideOptions | Event): void {
    closeSavedEditor?.();
    closeSavedEditor = null;
    requestGeneration += 1;
    clearCatalogSearchTimer();
    catalogSearchAbort?.abort();
    catalogSearchAbort = null;
    catalogBusy.clear();
    catalogMoreRelease?.();
    catalogMoreRelease = null;
    for (const controller of activeOperations) controller.abort();
    activeOperations.clear();
    root.hidden = true;
    if (!(options instanceof Event) && options?.notifyVisibility === false) {
      return;
    }
    deps.onVisibilityChange?.(false);
  }

  return {
    element: root,
    get visible() {
      return !root.hidden;
    },
    async show() {
      root.hidden = false;
      deps.onVisibilityChange?.(true);
      activeSection = 'shelf';
      closeGroupsSheet();
      syncSearchClear();
      const origin = returnFocus;
      returnFocus = null;
      await initialLoad();
      if (root.hidden || activeSection !== 'shelf') return;
      if (origin !== null) restoreShelfFocus(origin);
      else if (!isMobileLibraryChrome()) {
        // The shelf accepts typing immediately. Save the strong focus ring for
        // deliberate keyboard or pointer interaction with the search field.
        searchForm.dataset.passiveFocus = 'true';
        searchInput.focus();
        if (doc.activeElement !== searchInput) activateSearch();
      }
      // 首次书架渲染（标记缺失）→ 引导对话框；关闭即恢复背景书架交互。
      maybeAutoOpenOnboardingGuide();
    },
    hide,
    async toggle() {
      if (root.hidden) await this.show();
      else hide();
    },
    refresh: initialLoad,
    retranslate,
    focusSearch,
    openOnboarding: openOnboardingGuideDialog,
    async openSourceSetup() {
      root.hidden = false;
      deps.onVisibilityChange?.(true);
      await showSourcesList();
      if (!root.hidden && activeSection === 'sources') openSourceForm();
    },
    async openSettings(sectionId?: SettingsSectionId) {
      root.hidden = false;
      deps.onVisibilityChange?.(true);
      await showManage();
      if (sectionId !== undefined) {
        manage.selectSection(sectionId);
      }
    },
    async closeSettings(options?: { readonly reloadShelf?: boolean }) {
      if (options?.reloadShelf === false) {
        requestGeneration += 1;
        activeSection = 'shelf';
        syncPageChrome();
        return;
      }
      await showMyBooks();
    },
    refreshDetail(itemId?: string) {
      if (
        selected !== null &&
        detailEditingItemId === null &&
        (itemId === undefined || selected.item.id === itemId)
      ) {
        const stats = detail.querySelector<HTMLElement>('[data-detail-stats]');
        if (stats !== null) syncAnnotationStat(stats, selected.item);
      }
    },
    refreshNavigationPreference() {
      wideNavCollapsedPref = loadNavCollapsed(deps.themeStorage);
      if (!isNarrowDesktopViewport()) setNavRailCollapsed(wideNavCollapsedPref, false);
    },
    refreshSavedFilters() {
      savedFilters = loadSavedFilters(deps.themeStorage);
      if (appliedFilter !== null && !savedFilters.some((f) => f.name === appliedFilter?.name)) {
        appliedFilter = null;
      }
      renderSavedFilters(savedList);
      if (isMobileLibraryChrome()) {
        renderMobileShelfFilters();
      }
    },
    isSettingsOpen() {
      return !root.hidden && activeSection === 'manage';
    },
    destroy() {
      closeSavedEditor?.();
      requestGeneration += 1;
      clearCatalogSearchTimer();
      catalogSearchAbort?.abort();
      catalogSearchAbort = null;
      catalogBusy.clear();
      catalogMoreRelease?.();
      catalogMoreRelease = null;
      for (const controller of activeOperations) controller.abort();
      activeOperations.clear();
      unsubscribeBookTranslation?.();
      if (typeof document !== 'undefined') {
        document.removeEventListener(READER_AI_CONFIGURED_EVENT, onAiConfiguredEvent);
      }
      // R1：宿主卸载只拆除引导（不写 done 标记）。
      onboardingGuide?.destroy();
      onboardingGuide = null;
      doc.removeEventListener('keydown', onDocumentKeyDown);
      doc.defaultView?.removeEventListener('resize', onLibraryViewportResize);
      detailResize?.disconnect();
      manage.destroy();
      unbindGroupOverlayReveal();
      unbindSourceOverlayReveal();
      unbindMembershipOverlayReveal();
      unbindGroupsSheetDrag();
      unbindFilterSheetDrag();
      deps.workspaceTravel?.remove();
      membershipOverlay.remove();
      tagEditor.element.remove();
      groupOverlay.remove();
      sourceOverlay.remove();
      bookSourcePanel?.destroy();
      groupsSheet.remove();
      filterSheet.remove();
      root.remove();
    },
  };
}

export const libraryViewInternals = { bytesLabel, itemFromEntry };
