/**
 * 捕获 LightInk 的 UI/UX 截图（合成 IPC 数据，仅用于视觉审阅与人工对比，
 * 不作为平台验收证据）。
 *
 * 用法：
 *   node scripts/capture-ui.mjs
 *   LIGHTINK_CAPTURE_WIDTHS=1440,1024 node scripts/capture-ui.mjs
 *   LIGHTINK_CAPTURE_THEMES=warm-light,midnight node scripts/capture-ui.mjs
 *   LIGHTINK_CAPTURE_AI=1 node scripts/capture-ui.mjs
 *   LIGHTINK_CAPTURE_WORKFLOW=1 node scripts/capture-ui.mjs
 * WORKFLOW 模式使用独立的读写往返场景，涵盖筛选、设置定位、源码、专注、历史、摘录和触控写作。
 * AI 模式使用内存配置、模拟流式回复与翻译，不读取密钥、不访问 AI 服务。
 *
 * 默认矩阵还覆盖：首次运行引导（onboarding 场景在独立页面清除完成标记，
 * 验证首跑自动弹出、跳过写标记与帮助菜单重开）、帮助菜单 / 使用指南 /
 * 关于对话框、错误 toast（含「技术详情」展开）、未配置整本翻译入口徽标与
 * AI 配置向导（preset → key → test → save 全程，保存后入口转正的刷新）。
 * 向导与未配置入口场景只在未配置（非 LIGHTINK_CAPTURE_AI）时运行：AI 模式
 * 下这些入口转为已配置翻译流程，由既有 ai:* 场景覆盖；AI 模式仍沿用独立
 * LIGHTINK_CAPTURE_OUT 目录约定。
 *
 * 书架与阅读器纸张主题独立于编辑器主题：深色编辑器主题（dark / midnight /
 * *-dark）默认截取 ink 书架与 night 纸张，浅色默认 gallery / sepia。可用
 * LIGHTINK_CAPTURE_LIBRARY_THEME 与 LIGHTINK_CAPTURE_READER_THEME 覆盖。
 *
 * 未检测到 dev server 时脚本会自行启动 `npm run dev`（端口 1420）并在结束时关闭。
 * 输出目录：docs/verification/ui（可用 LIGHTINK_CAPTURE_OUT 覆盖）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\\/g, '/').replace(/\/$/, '');
const out = process.env.LIGHTINK_CAPTURE_OUT ?? `${root}/docs/verification/ui`;
// Vite 默认只绑定 localhost（Windows 上解析到 ::1），因此探测与访问统一用 localhost。
// let：ensureDevServer 在 1420 被其他应用占用时会把实际可用的备选端口写回这里。
let baseUrl = process.env.LIGHTINK_PREVIEW_URL ?? 'http://localhost:1420';
const locale = process.env.LIGHTINK_CAPTURE_LOCALE ?? 'zh-CN';
const widths = (process.env.LIGHTINK_CAPTURE_WIDTHS ?? '1280,900,640').split(',').map(Number);
const themes = (process.env.LIGHTINK_CAPTURE_THEMES ?? 'warm-light,dark').split(',');
const headless = process.env.LIGHTINK_CAPTURE_HEADED !== '1';
const aiConfigured = process.env.LIGHTINK_CAPTURE_AI === '1';
fs.mkdirSync(out, { recursive: true });

const failures = [];
const captures = [];
const record = (entry) => {
  failures.push(entry);
  console.log('FAIL', JSON.stringify(entry));
};

/** 非关键交互失败不中断整套矩阵，只记录失败。 */
async function attempt(label, fn) {
  try {
    await fn();
    return true;
  } catch (error) {
    const text = String(error).replace(/\u001b\[[0-9;]*m/g, '');
    // Playwright 的拦截说明在日志尾部（"<div ...> intercepts pointer events"），保留尾部。
    const compact = text.replace(/\s+/g, ' ');
    const detail = compact.length <= 600 ? compact : compact.slice(0, 200) + ' … ' + compact.slice(-400);
    record({ label, error: detail });
    return false;
  }
}

/** 步骤失败时报告盖住视口的大面积浮层，便于定位「点击被拦截」。 */
async function obstructionReport(page) {
  return page.evaluate(() => {
    const center = document.elementFromPoint(Math.round(innerWidth / 2), Math.round(innerHeight / 2));
    const overlays = [...document.querySelectorAll('body *')]
      .filter((el) => {
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') return false;
        if (style.position !== 'fixed' && style.position !== 'absolute') return false;
        const rect = el.getBoundingClientRect();
        if (rect.width < innerWidth * 0.4 || rect.height < innerHeight * 0.4) return false;
        return rect.left <= 4 || rect.top <= 4;
      })
      .slice(0, 6)
      .map((el) => ({ tag: el.tagName, cls: String(el.className).slice(0, 70) }));
    const menus = [...document.querySelectorAll('[role="menu"], .lightink-context-menu')].length;
    return { centerHit: center === null ? null : `${center.tagName}.${String(center.className).slice(0, 70)}`, overlays, menus };
  });
}

/** 步骤开始前清理意外弹窗（如打开失败的应用内 alert），避免阻塞后续交互。 */
async function clearStrayModals(page, shot, step) {
  const modal = page.locator('.lightink-modal-overlay .lightink-modal-dialog:visible').first();
  if ((await modal.count()) > 0) {
    const text = (await modal.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 140);
    record({ label: 'stray-modal', step, text });
    await attempt(`stray-shot:${step}`, () => shot(`stray-${step.replace(/[^a-z0-9-]/gi, '_')}`));
    await page.keyboard.press('Escape').catch(() => undefined);
    if ((await modal.count()) > 0) {
      await modal.locator('button').last().click({ force: true, timeout: 2_000 }).catch(() => undefined);
    }
  }
  // 书库自定义浮层（分组勾选等）不在通用 modal 类名下，但同样会拦截全部点击。
  const membership = page.locator('.lightink-library-membership-overlay:not([hidden])').first();
  if ((await membership.count()) > 0) {
    record({ label: 'stray-membership', step });
    await page.keyboard.press('Escape').catch(() => undefined);
    if ((await membership.count()) > 0) {
      await page
        .locator('.lightink-library-membership-actions button')
        .last()
        .click({ force: true, timeout: 2_000 })
        .catch(() => undefined);
    }
    if ((await membership.count()) > 0) {
      // 点击浮层空白处（backdrop）关闭。
      await page.mouse.click(8, 8).catch(() => undefined);
      await page.waitForTimeout(150);
    }
  }
}

/** 统一页面诊断：pageerror 与 console error 过滤（矩阵页与 onboarding 页共用）。 */
function attachPageDiagnostics(page, theme, width) {
  page.on('pageerror', (error) => record({ label: 'pageerror', theme, width, error: String(error).slice(0, 300) }));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (text.includes('favicon') || text.includes('Failed to load resource: the server responded with a status of 404')) return;
    // 章节 iframe 使用 sandbox srcdoc（不含 allow-scripts），Chromium 会输出该拦截提示。
    if (text.includes("Blocked script execution in 'about:srcdoc'")) return;
    // dev server 重启期间的 HMR 重连噪音与页面状态无关。
    if (text.includes('[vite]') || text.includes('WebSocket connection to')) return;
    // 首次访问触发的依赖重优化（504 Outdated Optimize Dep）是 dev server 冷启动产物。
    if (text.includes('Outdated Optimize Dep')) return;
    record({ label: 'console', theme, width, error: text.slice(0, 300) });
  });
}

/** 步骤包装：失败记录 + 遮蔽报告 + 意外弹窗清理（矩阵页与 onboarding 页共用）。 */
function bindPageSteps(page, shot, theme, width) {
  return async function step(label, fn) {
    const started = Date.now();
    const ok = await attempt(label, fn);
    if (!ok) {
      await attempt(`${label}:obstruction`, async () => {
        record({ label: `${label}:obstruction`, theme, width, ...(await obstructionReport(page)) });
      });
    }
    await clearStrayModals(page, shot, label);
    console.log(`  · ${label} ${ok ? 'ok' : 'FAIL'} (${Date.now() - started}ms)`);
    return ok;
  };
}

// ---------------------------------------------------------------------------
// 合成数据
// ---------------------------------------------------------------------------

const DRAFT_CONTENT = `# 轻墨设计笔记

> 让写作与阅读在同一个窗口里自然切换。

## 本周计划

- [x] 调整书架封面墙的行距与留白
- [ ] 打磨阅读器的翻页手感
- [ ] 校对导出 HTML 的公式样式

## 排版原则

正文保持**单栏**与可读行长，标题通过 \`rem\` 逐级缩放，而不是字号突变。

| 元素 | 字号 | 行高 |
| --- | --- | --- |
| 正文 | 16px | 1.75 |
| 引用 | 0.95em | 1.8 |

行内公式 $E = mc^2$ ，块级公式：

$$
\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}
$$

\`\`\`ts
const doc = await open('notes.md');
console.log(doc.title, doc.words);
\`\`\`

## 发布流程

\`\`\`mermaid
flowchart LR
  subgraph 编辑[内容与结构]
    A[撰写 Markdown] --> B[检查目录]
    B --> C[校对格式]
  end
  subgraph 校验[自动校验]
    D[解析文档] --> E[链接检查]
    E --> F[流程图渲染]
    F --> G[导出预检]
  end
  subgraph 发布[交付]
    H[生成 HTML] --> I[生成 PDF]
    I --> J[归档版本]
  end
  C --> D
  G --> H
  F -. 失败时保留源码 .-> C
\`\`\`

更多内容见 [LightInk 仓库](https://example.com/lightink)。

## 交互备忘

1. 选择文本时浮出格式工具条
2. 输入 \`/\` 打开插入菜单
3. \`Ctrl+J\` 一键切换深浅主题
`;

const BOOK_TEXT = `第一章 潮汐

傍晚的海面像一块缓慢呼吸的金属。潮水退去以后，滩涂上留下细密的纹路，风从纹路之间穿过，把白天的余温一层层带走。

远处的灯塔还没有亮。守塔人沿着堤岸慢慢走，手里的铜铃随着脚步轻响。他说潮汐有自己的记忆，每一次涨落都会把上一次的痕迹抹平，又重新写上新的。

第二章 灯

灯亮起来的时候，整片海面忽然安静了。光线越过水面，像一封写得很慢的信，一行一行地送到对岸。

我在堤岸上坐下来，看船舱里的灯火一盏盏点亮。有人在甲板上收网，有人在低声唱歌。歌声被风拆散，又重新拼好，落在水面上。

第三章 归途

夜更深了。潮水开始回头，把白天的脚印一一收走。

守塔人把最后一盏灯交给我，说：记住，灯不是为了让海看见，而是为了让人知道岸在哪里。

我沿着来时的路往回走。身后的光越来越小，却始终没有熄灭。

第四章 早班船

天快亮的时候，第一班船从雾里出来。甲板上堆着渔网和木箱，船工们彼此点头，像是交换了某个只有清晨才知道的消息。

码头的钟敲了六下。卖热汤的小摊支起棚子，蒸汽在冷空气里散开，路过的人会停下来，把手放在碗边取暖。

我买了票，坐在靠窗的位置。船离岸时，灯塔正好熄灭——它也需要休息。

第五章 靠岸

午后的风把云推得很低。岸边的孩子追着浪跑，又被浪赶回来，笑声一层一层地叠在防波堤上。

我把这几天的见闻写进本子：潮汐的时间、灯的角度、船工的口音。写完之后，忽然明白守塔人那句话的意思——记下来，就是岸。
`;

const BOOKS = [
  {
    id: 'book-dune',
    title: '沙丘',
    author: '弗兰克·赫伯特',
    cover: ['#c2703d', '#7a3b2e'],
    kind: 'text',
    extension: 'txt',
    localPath: 'C:/Books/dune.txt',
    blobHash: '0123456789abcdef',
    progress: { index: 2, ratio: 0.35, total: 6, title: '第二章 灯', readingMs: 4920_000 },
    subjects: ['科幻', '史诗'],
    updatedAt: 1790758800,
  },
  {
    id: 'book-prince',
    title: '小王子',
    author: '安托万·德·圣埃克苏佩里',
    cover: ['#2f6f8f', '#183a4d'],
    kind: 'text',
    extension: 'epub',
    localPath: 'C:/Books/the-little-prince.epub',
    progress: { index: 8, ratio: 0.92, total: 9, title: '第 27 章' },
    subjects: ['童话'],
    updatedAt: 1790738800,
  },
  {
    id: 'book-mist',
    title: '迷雾中的旅人',
    author: '林一舟',
    cover: null,
    kind: 'text',
    extension: 'epub',
    localPath: 'C:/Books/mist.epub',
    progress: null,
    subjects: ['小说'],
    updatedAt: 1790718800,
  },
  {
    id: 'book-atlas',
    title: '星图与潮汐',
    author: '陈见山',
    cover: ['#6a5a86', '#332a45'],
    kind: 'comic',
    extension: 'cbz',
    localPath: 'C:/Books/atlas.cbz',
    progress: { index: 12, ratio: 0.1, total: 80, title: '第 12 页' },
    subjects: ['漫画'],
    updatedAt: 1790708800,
  },
  {
    id: 'book-notes',
    title: '人类简史',
    author: '尤瓦尔·赫拉利',
    cover: ['#a8862f', '#5f4a1a'],
    kind: 'text',
    extension: 'pdf',
    localPath: 'C:/Books/sapiens.pdf',
    progress: null,
    subjects: ['历史'],
    updatedAt: 1790698800,
  },
];

const svgCover = (title, author, from, to) =>
  'data:image/svg+xml,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="460">` +
      `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
      `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/>` +
      `</linearGradient></defs>` +
      `<rect width="320" height="460" fill="url(#g)"/>` +
      `<rect x="0" y="0" width="10" height="460" fill="rgba(0,0,0,.25)"/>` +
      `<text x="30" y="150" font-family="'Microsoft YaHei',serif" font-size="38" fill="rgba(255,255,255,.96)">${title}</text>` +
      `<text x="30" y="200" font-family="'Microsoft YaHei',sans-serif" font-size="19" fill="rgba(255,255,255,.72)">${author}</text>` +
      `<rect x="30" y="380" width="60" height="4" rx="2" fill="rgba(255,255,255,.5)"/>` +
      `</svg>`,
  );

// ---------------------------------------------------------------------------
// 页面内 mock：window.__TAURI_INTERNALS__（Tauri v2 IPC 表面）
// ---------------------------------------------------------------------------

export function installFixtures({
  theme,
  locale,
  books,
  draft,
  bookText,
  libraryTheme,
  readerTheme,
  aiConfigured = false,
  onboardingDone = true,
  annotationFixture = '',
}) {
  const encoder = new TextEncoder();
  const bookBytes = encoder.encode(bookText);
  const demoRule = {
    version: 1,
    baseUrl: 'https://books.example.invalid',
    search: { url: '/search?q={{key}}', item: 'book', title: 'title', link: 'url' },
  };
  const demoSources = [{
    id: 'demo-source', title: locale === 'en' ? 'Local collection' : '藏书选集',
    enabled: true, allowHttp: false, rule: demoRule, createdAt: 0, updatedAt: 0,
  }];
  // Two local vector pages with fine lines, colour and selectable type for zoom and filter checks.
  const buildCapturePdfBytes = () => {
    const pageContent = (id, page) => {
      const lines = [
        '0.14 0.32 0.32 rg',
        `BT /F1 9 Tf 58 786 Td (LIGHTINK    /    FIELD NOTES                                                      PLATE 0${page}) Tj ET`,
        '0.14 0.32 0.32 RG 0.6 w 58 768 m 537 768 l S',
        `BT /F1 30 Tf 58 710 Td (${page === 1 ? 'Coastal landforms' : 'Tides and currents'}) Tj ET`,
        'BT /F1 12 Tf 58 681 Td (A study of the shoreline at low tide) Tj ET',
        '0.91 0.94 0.93 rg 58 298 479 345 re f',
        'q 58 298 479 345 re W n 0.21 0.45 0.44 RG 0.8 w',
      ];
      for (let n = 0; n < 34; n++) {
        const y = 290 + 11 * n;
        const offset = Math.round(54 * Math.sin(n / 8 + page));
        lines.push(`56 ${y} m 242 ${y + offset} 326 ${y - 160} 547 ${y + 85} c S`);
      }
      lines.push(
        'Q 0.14 0.32 0.32 rg',
        'BT /F1 10 Tf 58 276 Td (FIG. 1    Shoreline contours at regular intervals.) Tj ET',
        'BT /F1 15 Tf 58 211 Td (Observation log) Tj ET',
        'BT /F1 12 Tf 58 177 Td (The tide falls slowly in the afternoon. A narrow band of sand appears along the) Tj ET',
        'BT /F1 12 Tf 58 158 Td (eastern edge of the bay. Each passing wave leaves a mark on the shore.) Tj ET',
      );
      const stream = lines.join('\n') + '\n';
      return `${id} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}endstream\nendobj\n`;
    };
    const objects = [
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
      '2 0 obj\n<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>\nendobj\n',
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
      pageContent(4, 1),
      '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
      '6 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 7 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
      pageContent(7, 2),
    ];
    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    for (const obj of objects) {
      offsets.push(pdf.length);
      pdf += obj;
    }
    const xrefPos = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i < offsets.length; i += 1) {
      pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
    return encoder.encode(pdf);
  };
  const pdfBytes = buildCapturePdfBytes();
  // Generate local portrait pages on demand. Unequal colours and panel framing expose
  // swapped spreads, clipped content and white-margin cropping in visual review.
  let comicPages;
  const comicPage = (page) => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 960;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fffdf7';
    ctx.fillRect(0, 0, 640, 960);
    const scene = (x, y, width, height, index) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.beginPath();
      ctx.rect(0, 0, width, height);
      ctx.clip();
      const night = (page + index) % 3 === 0;
      const sky = ctx.createLinearGradient(0, 0, 0, height * 0.8);
      sky.addColorStop(0, night ? '#344e66' : '#98c1bc');
      sky.addColorStop(1, night ? '#dfa98d' : '#fbe3bb');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = night ? '#fff8d8' : '#da6b42';
      ctx.beginPath();
      ctx.arc(width * (0.18 + page * 0.15), 0.28 * height, 0.09 * width, 0, Math.PI * 2);
      ctx.fill();
      ['#809e94', '#457879', '#244c56', '#172f39'].forEach((color, layer) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(0, height);
        for (let i = 0; i <= width; i += 2) {
          const a = layer * 9 + page * 7 + index + i / (50 + layer * 8);
          ctx.lineTo(i, height * (0.45 + layer * 0.14 + 0.13 * Math.sin(a)
            + 0.03 * Math.cos(a * 4) + 0.01 * Math.sin(i * 4)));
        }
        ctx.lineTo(width, height);
        ctx.fill();
      });
      ctx.restore();
      ctx.strokeStyle = '#1d3641';
      ctx.lineWidth = 3;
      ctx.strokeRect(x, y, width, height);
    };
    scene(24, 24, 592, 530, 0);
    scene(24, 574, 286, 362, 1);
    scene(330, 574, 286, 362, 2);
    return Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), (ch) => ch.charCodeAt(0));
  };
  const now = Date.now();
  const versions = [
    { id: 'v-3', created_at_ms: now - 3600_000, content: draft.replace('## 本周计划', '## 本周进度') },
    { id: 'v-2', created_at_ms: now - 86_400_000, content: draft.replace('## 排版原则', '## 版面与字体') },
    { id: 'v-1', created_at_ms: now - 3 * 86_400_000, content: draft.split('## 排版原则')[0] },
  ];
  let syncProfile = null;
  let syncStatus = { state: 'idle', uploaded: 0, downloaded: 0, conflicts: 0 };
  const callbacks = new Map();
  let callbackId = 0;
  const histories = new Map();
  // Capture-only controls; each page gets an isolated in-memory AI session.
  window.__LIGHTINK_CAPTURE_AI__ = { scenario: 'reply' };
  // 更新检查控制：默认返回已是最新（避免 4s 自动检查干扰常规截图），更新弹窗场景再显式切为有新版本。
  window.__LIGHTINK_CAPTURE_UPDATE__ = { hasUpdate: false };
  // 场景按需注入的命令失败（toast 场景）：命中集合的 invoke 直接抛错。
  window.__LIGHTINK_CAPTURE_FAIL__ = new Set();

  localStorage.setItem('lightink.locale', locale);
  if (theme !== undefined && theme !== '') {
    localStorage.setItem('lightink.theme', theme);
  }
  if (libraryTheme !== undefined && libraryTheme !== '') {
    localStorage.setItem('lightink.library.theme', libraryTheme);
  }
  if (readerTheme !== undefined && readerTheme !== '') {
    localStorage.setItem('lightink.reader.theme', readerTheme);
  }
  localStorage.setItem('lightink.statusBar.visible', 'true');
  localStorage.setItem('lightink.chrome.pinned', JSON.stringify({ menu: true, tabs: true }));
  // 首次运行引导默认视为已完成（warmUp 与基线矩阵不弹引导对话框）；
  // 专用 onboarding 场景传 onboardingDone=false 显式清除标记触发首跑路径。
  if (onboardingDone) {
    localStorage.setItem('lightink.onboarding.done', '1');
  } else {
    localStorage.removeItem('lightink.onboarding.done');
  }
  const todayDate = new Date(now);
  const todayKey =
    `${todayDate.getFullYear()}-` +
    `${String(todayDate.getMonth() + 1).padStart(2, '0')}-` +
    `${String(todayDate.getDate()).padStart(2, '0')}`;
  localStorage.setItem(
    'lightink.reader.dailyStats.v1',
    JSON.stringify({ [todayKey]: { totalMs: 1_560_000, byBook: { 'book-dune': 1_080_000 } } }),
  );
  for (const book of books) {
    if (book.progress !== null) {
      localStorage.setItem(
        `lightink.reader.progress.${book.id}`,
        JSON.stringify({ version: 2, kind: 'flow', ...book.progress, updatedAt: now }),
      );
      localStorage.setItem(`lightink.library.progressAlias.${book.id}`, book.id);
    }
  }

  const items = books.map((book, index) => ({
    id: book.id,
    sourceId: undefined,
    sourceKind: 'local',
    title: book.title,
    authors: [book.author],
    coverUrl: book.cover ?? undefined,
    localPath: book.localPath,
    acquisitionUrl: undefined,
    mediaType: undefined,
    extension: book.extension,
    size: 1024 * (400 + index * 137),
    etag: undefined,
    lastModified: undefined,
    series: undefined,
    number: undefined,
    volume: undefined,
    pageCount: book.kind === 'comic' ? 3 : undefined,
    readingDirection: book.kind === 'comic' ? 'rtl' : undefined,
    coverPage: undefined,
    blobHash: book.blobHash ?? undefined,
    offlinePinned: index === 0,
    subjects: book.subjects,
    updatedAt: book.updatedAt,
  }));

  const groups = [
    { id: 'group-fiction', parentId: undefined, name: '小说', kind: 'custom', sortOrder: 0 },
    { id: 'group-sci', parentId: 'group-fiction', name: '科幻', kind: 'custom', sortOrder: 1 },
    { id: 'group-reading', parentId: undefined, name: '在读短名单', kind: 'custom', sortOrder: 2 },
  ];
  const memberships = [
    { groupId: 'group-sci', itemId: 'book-dune' },
    { groupId: 'group-reading', itemId: 'book-dune' },
    { groupId: 'group-reading', itemId: 'book-atlas' },
  ];
  const tags = [
    { id: 'tag-night', name: '夜读', createdAt: now, updatedAt: now },
    { id: 'tag-trip', name: '旅途', createdAt: now, updatedAt: now },
  ];
  const tagMemberships = [
    { tagId: 'tag-night', itemId: 'book-dune' },
    { tagId: 'tag-trip', itemId: 'book-mist' },
  ];

  // 可变 AI 配置状态：向导的 storeKey / saveConfig / forgetKey 与取消回滚都
  // 经这些命令落态，ai_get_config 始终返回当前值（向导测试步会先落草稿配置
  // 再试连，取消时回滚到打开向导时的快照）。
  const AI_ENDPOINT_KINDS_FIXTURE = ['openai-responses', 'openai-chat', 'claude-messages'];
  const aiDefaults = [{ endpointKind: 'openai-chat', baseUrl: 'https://api.openai.com/v1' }];
  const aiConfig = {
    endpointKind: 'openai-chat',
    baseUrl: aiConfigured ? 'https://ai.example.test/v1' : '',
    model: aiConfigured ? 'capture-model' : '',
    allowHttp: false,
    targetLang: undefined,
    hasKey: aiConfigured,
  };
  const aiStatus = () => {
    const missing = [];
    if (aiConfig.baseUrl === '') missing.push('baseUrl');
    if (aiConfig.model === '') missing.push('model');
    return { ...aiConfig, configured: missing.length === 0, missing, defaults: aiDefaults };
  };

  const fallback = () => null;

  window.__TAURI_INTERNALS__ = {
    metadata: {
      currentWindow: { label: 'main' },
      currentWebview: { label: 'main', windowLabel: 'main' },
    },
    convertFileSrc: (path) => path,
    transformCallback(callback, once = false) {
      callbackId += 1;
      callbacks.set(callbackId, (data) => {
        if (once) callbacks.delete(callbackId);
        return callback(data);
      });
      return callbackId;
    },
    unregisterCallback(id) {
      callbacks.delete(id);
    },
    runCallback(id, data) {
      const callback = callbacks.get(id);
      if (callback) callback(data);
    },
    async invoke(command, args = {}) {
      if (window.__LIGHTINK_CAPTURE_FAIL__.has(command)) {
        throw new Error('CAPTURE_INJECTED_FAILURE');
      }
      if (command.startsWith('plugin:event|')) return 1;
      if (command.startsWith('plugin:dialog|open')) return 'C:/Notes/lightink-design.md';
      if (command.startsWith('plugin:dialog|save')) return 'C:/Exports/out.html';
      switch (command) {
        case 'take_pending_file':
          return null;
        case 'list_untitled_drafts':
          return [{ key: 'untitled-8f3a2c11', content: draft }];
        case 'read_stale_snapshot':
          return null;
        case 'list_recents':
          return ['C:/Books/dune.txt', 'C:/Notes/lightink-design.md'];
        case 'library_list_items':
          return items;
        case 'library_upsert_item': {
          const next = args.item;
          if (next && typeof next.id === 'string') {
            const idx = items.findIndex((entry) => entry.id === next.id);
            if (idx >= 0) items[idx] = { ...items[idx], ...next };
            else items.push(next);
          }
          return null;
        }
        case 'library_list_groups':
          return groups;
        case 'library_list_group_memberships':
          return memberships;
        case 'library_list_tags':
          return tags;
        case 'library_list_tag_memberships':
          return tagMemberships;
        case 'library_cache_stats':
          return { bytesCached: 734003200, limitBytes: 2147483648 };
        case 'book_source_list':
          return demoSources;
        case 'book_source_builtins':
          return [{
            id: 'demo-preset', title: locale === 'en' ? 'Sample library' : '示例书库',
            license: 'CC0', url: 'https://demo.example.invalid', rule: demoRule,
          }];
        case 'book_source_export':
          return JSON.stringify(demoSources, null, 2);
        case 'book_source_search':
          return books.slice(0, 3).map((book) => ({
            title: book.title, author: book.author, sourceId: 'demo-source',
            sourceTitle: demoSources[0].title, url: demoRule.baseUrl + '/' + book.id,
          }));
        case 'book_source_self_check':
          return { ok: true, issues: [] };
        case 'opds_list_sources':
        case 'webdav_source_list':
        case 'managed_document_list':
        case 'managed_document_list_drafts':
        case 'sync_list_conflicts':
          return [];
        case 'library_materialize_item': {
          const book = books.find((entry) => entry.id === args.itemId) ?? books[0];
          return { itemId: book.id, path: book.localPath, availability: 'local' };
        }
        case 'library_create_group': {
          const group = {
            id: `group-new-${groups.length}`,
            parentId: args.parentId,
            name: args.name,
            kind: 'custom',
            sortOrder: 9,
          };
          groups.push(group);
          return group;
        }
        case 'library_update_group':
          return { id: args.groupId, name: args.name, kind: 'custom', sortOrder: 0 };
        case 'library_create_tag':
          return { id: `tag-new-${Math.random().toString(36).slice(2, 7)}`, name: args.name, createdAt: now, updatedAt: now };
        case 'library_rename_tag':
          return { id: args.tagId, name: args.name, createdAt: now, updatedAt: now };
        case 'reader_file_size': {
          const isPdf = typeof args.path === 'string' && args.path.toLowerCase().endsWith('.pdf');
          return isPdf ? pdfBytes.byteLength : bookBytes.byteLength;
        }
        case 'read_file_bytes': {
          const isPdf = typeof args.path === 'string' && args.path.toLowerCase().endsWith('.pdf');
          const source = isPdf ? pdfBytes : bookBytes;
          const offset = Number(args.offset ?? 0);
          const length = args.length === undefined ? undefined : Number(args.length);
          return source.buffer.slice(
            offset,
            length === undefined ? source.byteLength : offset + length,
          );
        }
        case 'archive_open':
          comicPages ??= [1, 2, 3].map(comicPage);
          return {
            archiveId: 'capture-comic-1',
            format: 'zip',
            accessMode: 'random',
            solid: false,
            encrypted: false,
            multivolume: false,
            entries: comicPages.map((bytes, i) => ({
              id: `p${i + 1}`, filename: `00${i + 1}.png`,
              size: bytes.byteLength, compressedSize: bytes.byteLength,
              encrypted: false, solid: false, split: false,
            })),
          };
        case 'archive_read_entry':
          return comicPages[Number(args.entryId.slice(1)) - 1].buffer.slice(0);
        case 'archive_close':
        case 'archive_cancel':
        case 'archive_cancel_open':
          return null;
        case 'plugin:app|version':
          return '0.3.11';
        case 'updater_platform_info':
          return {
            platform: 'windows',
            inAppInstallSupported: true,
            releasePageUrl: 'https://github.com/sakullla/LightInk/releases/latest',
          };
        case 'plugin:updater|check':
          throw new Error('CAPTURE_FALLBACK_TO_GITHUB');
        case 'check_github_release_update': {
          const hasUpdate = window.__LIGHTINK_CAPTURE_UPDATE__?.hasUpdate === true;
          return {
            currentVersion: '0.3.11',
            latestVersion: hasUpdate ? '0.4.0' : '0.3.11',
            hasUpdate,
            notes: locale === 'en'
              ? '### Highlights\n- Unified Settings Center with two-column navigation\n- Desktop split-screen Companion Notes\n- In-app update check and signature verification'
              : '### 更新亮点\n- 全新双栏统一设置中心，支持快速检索与分组导航\n- 桌面端左读右写分屏伴读笔记\n- 应用内更新检测与签名校验安装',
            releaseUrl: 'https://github.com/sakullla/LightInk/releases/tag/v0.4.0',
            publishedAt: '2026-12-23T00:00:00Z',
          };
        }
        case 'open_in_browser':
          return null;
        case 'read_file':
          return draft;
        case 'read_version':
        case 'restore_version':
          return versions.find(({ id }) => id === args.versionId)?.content ?? '';
        case 'stat_file':
          return { mtime_ms: now, size: bookBytes.byteLength, fingerprint: 'capture-fp' };
        case 'content_hash':
          return '0123456789abcdef';
        case 'read_annotations':
          if (annotationFixture !== '') return annotationFixture;
          if (args.contentHash === '0123456789abcdef') {
            return JSON.stringify({
              version: 3,
              annotations: [
                {
                  id: 'capture-bm-1',
                  kind: 'bookmark',
                  locator: { format: 'text', chapter: 0, start: 0, end: 0, quote: '', prefix: '', suffix: '' },
                  createdAt: now - 60_000,
                },
              ],
            });
          }
          return '';
        case 'book_translation_read_state':
          return '';
        case 'assistant_read_history':
          return histories.get(args.contentHash) ?? '';
        case 'assistant_write_history':
          histories.set(args.contentHash, args.json);
          return null;
        case 'assistant_clear_history':
          histories.delete(args.contentHash);
          return null;
        case 'sync_get_profile':
          return syncProfile;
        case 'sync_forget_profile':
          syncProfile = null;
          syncStatus = { state: 'idle', uploaded: 0, downloaded: 0, conflicts: 0 };
          return null;
        case 'sync_test_profile':
        case 'sync_save_profile': {
          const { name, authType, allowHttp, url } = args.input;
          syncProfile = { id: 'capture', name, url, authType, allowHttp, needsCredential: false, updatedAt: now };
          return command === 'sync_save_profile' ? syncProfile : {
            reachable: true, supportsPropfind: true, supportsMkcol: true,
            supportsMove: true, supportsConditionalPut: true, finalUrl: url,
          };
        }
        case 'sync_list_records':
          return [];
        case 'sync_write_record':
          return null;
        case 'sync_run':
          syncStatus = {
            state: 'running', phase: 'upload-books', current: 4, total: 12,
            uploaded: 3, downloaded: 1, conflicts: 0,
          };
          return syncStatus;
        case 'sync_cancel':
          syncStatus = { ...syncStatus, state: 'cancelled' };
          return null;
        case 'sync_status':
          return syncStatus;
        case 'sync_device_id':
          return 'capture-device';
        case 'managed_document_save_draft':
          return {
            id: 'draft-capture-1',
            documentId: undefined,
            blobHash: 'capture-blob',
            title: undefined,
            deviceId: 'capture-device',
            createdAt: now,
            updatedAt: now,
          };
        case 'list_versions':
          return versions.map(({ id, created_at_ms }) => ({ id, created_at_ms }));
        case 'create_version': {
          const version = { id: 'v-' + (versions.length + 1), created_at_ms: now };
          versions.unshift({ ...version, content: String(args.content ?? '') });
          return version;
        }
        case 'ai_get_config':
          return aiStatus();
        case 'ai_store_key':
          if (typeof args.key === 'string' && args.key !== '') aiConfig.hasKey = true;
          return aiStatus();
        case 'ai_forget_key':
          aiConfig.hasKey = false;
          return aiStatus();
        case 'ai_save_config': {
          const input = args.input ?? {};
          if (AI_ENDPOINT_KINDS_FIXTURE.includes(input.endpointKind)) {
            aiConfig.endpointKind = input.endpointKind;
          }
          aiConfig.baseUrl = typeof input.baseUrl === 'string' ? input.baseUrl : '';
          aiConfig.model = typeof input.model === 'string' ? input.model : '';
          aiConfig.allowHttp = input.allowHttp === true;
          aiConfig.targetLang =
            typeof input.targetLang === 'string' && input.targetLang !== '' ? input.targetLang : undefined;
          return aiStatus();
        }
        case 'ai_test_connection':
          return { latencyMs: 248, reply: 'OK' };
        case 'ai_translate_selection':
          if (!aiStatus().configured) throw new Error('AI_NOT_CONFIGURED');
          return {
            text: 'At dusk, the sea was like a sheet of slowly breathing metal. As the tide receded, delicate patterns remained on the shore, carrying away the warmth of the day.',
            targetLang: args.targetLang,
            truncated: false,
          };
        case 'ai_chat_stream': {
          if (!aiStatus().configured) throw new Error('AI_NOT_CONFIGURED');
          const scenario = window.__LIGHTINK_CAPTURE_AI__.scenario;
          await new Promise((resolve) => setTimeout(resolve, 450));
          if (scenario === 'error') throw new Error('AI_NETWORK_ERROR');
          if (scenario === 'tool-search' || scenario === 'tool-pending') {
            window.__LIGHTINK_CAPTURE_AI__.scenario = 'reply';
            const call = scenario === 'tool-search'
              ? { id: 'capture-search', name: 'library_search', arguments: JSON.stringify({ action: 'books', query: '沙丘' }) }
              : { id: 'capture-group', name: 'library_create_group', arguments: JSON.stringify({ name: 'AI 阅读计划' }) };
            window.__TAURI_INTERNALS__.runCallback(args.onEvent.id, { index: 0, message: { type: 'tool_call', ...call } });
            window.__TAURI_INTERNALS__.runCallback(args.onEvent.id, { index: 1, end: true });
            return { finish: 'tool_calls', totalChars: 0, toolCalls: [call] };
          }
          const reply = locale === 'en'
            ? '### Reading notes\n\nThe passage connects **tides, light, and memory**.\n\n- The tide suggests change and renewal.\n- The lighthouse gives the traveller a sense of direction.\n- Writing preserves the journey.\n\n> Writing it down is a way of finding the shore.\n\nYou can ask about the imagery or make a short reading plan.'
            : '### 阅读笔记\n\n这段文字围绕**潮汐、灯光与记忆**展开。\n\n- **潮汐**：用反复涨落表现时间与变化。\n- **灯塔**：为旅人提供方向，也象征人与人的联系。\n- **记录**：把短暂的见闻变成可以重温的记忆。\n\n> 记下来，就是岸。\n\n可以继续讨论其中的意象，或整理成简短的读书笔记。';
          let index = 0;
          for (const text of reply.match(/.{1,18}|\n/g) ?? []) {
            if (!callbacks.has(args.onEvent.id)) throw new Error('AI_STREAM_ABORTED');
            window.__TAURI_INTERNALS__.runCallback(args.onEvent.id, { index: index++, message: { type: 'delta', text } });
            await new Promise((resolve) => setTimeout(resolve, scenario === 'slow' ? 180 : 18));
          }
          window.__TAURI_INTERNALS__.runCallback(args.onEvent.id, { index, end: true });
          return { finish: 'stop', totalChars: reply.length, toolCalls: [] };
        }
        case 'conceal_get_status':
          return { trayAvailable: false, trayError: null, bossPrimary: null, bossSecondary: null };
        case 'conceal_register_boss_keys':
          return { primary: null, secondary: null, primaryError: null, secondaryError: null };
        default:
          return fallback();
      }
    },
  };
}

// ---------------------------------------------------------------------------
// 采集
// ---------------------------------------------------------------------------

/**
 * `lightink` = 本仓库 dev server；`foreign` = 端口被其他应用占用（此时绝不能截图）；
 * `down` = 没有服务在监听。
 */
async function probeUrl(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    if (!(response.ok || response.status < 500)) return 'foreign';
    const html = await response.text();
    // 判据用 index.html 的 <title>（仓库源字面，vite 原样保留）。不能用
    // 入口 script 的 /src/main.ts：vite 会给入口加 ?t= 时间戳导致失配，且
    // 其他 vite 项目入口同名（实测 1420 上的 RillSQL 亦为 /src/main.ts?t=…）。
    return html.includes('<title>轻墨 LightInk</title>') ? 'lightink' : 'foreign';
  } catch {
    return 'down';
  }
}

async function probeDevServer() {
  return probeUrl(baseUrl);
}

/** 1420 被其他应用占用时依次尝试的备选端口（自起本仓库 vite，绝不连接外部应用）。 */
const FALLBACK_PORTS = [1427, 1428, 1429];

function spawnViteDevServer(port) {
  const child = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', '--port', String(port), '--strictPort'],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  child.stdout.on('data', (chunk) => process.stdout.write(`[dev] ${chunk}`));
  child.stderr.on('data', (chunk) => process.stderr.write(`[dev] ${chunk}`));
  return child;
}

/**
 * 等待自起的 vite 就绪（冷启动/依赖预构建可能持续数分钟）。
 * 返回 false 表示进程提前退出（如端口实际被占 EADDRINUSE）或超时；调用方换下一个端口。
 */
async function waitForLightinkDevServer(child, url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (child.exitCode !== null) return false;
    if (Date.now() > deadline) {
      child.kill();
      return false;
    }
    if ((await probeUrl(url)) === 'lightink') return true;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

export async function ensureDevServer() {
  if (process.env.LIGHTINK_PREVIEW_URL !== undefined) {
    // 用户显式指定的 URL 也必须验明是 LightInk：否则错误会以难懂的形式
    // 深埋进首个截图步骤（甚至把别的应用截进来）。
    const previewProbe = await probeDevServer();
    if (previewProbe !== 'lightink') {
      throw new Error(
        `LIGHTINK_PREVIEW_URL=${baseUrl} 探测结果为 ${previewProbe}（非 LightInk dev server）。` +
          '请确认该 URL 指向本仓库 vite dev server，或清空该变量改由脚本自管端口。',
      );
    }
    return null;
  }
  const probe = await probeDevServer();
  if (probe === 'lightink') return null;
  if (probe === 'foreign') {
    console.log(
      `${baseUrl} 被其他应用占用（返回的 HTML 不是 LightInk），将在备选端口自起本仓库 dev server …`,
    );
  } else {
    console.log('dev server 未运行，正在启动 vite ...');
  }
  // 1420 down 时维持原行为（首选 1420）；1420 被占时跳过它，从备选端口自起。
  const candidates = probe === 'foreign' ? FALLBACK_PORTS : [1420, ...FALLBACK_PORTS];
  for (const port of candidates) {
    const url = `http://localhost:${port}`;
    if ((await probeUrl(url)) !== 'down') continue;
    const child = spawnViteDevServer(port);
    if (await waitForLightinkDevServer(child, url, 300_000)) {
      baseUrl = url;
      console.log(`dev server 已就绪：${url}`);
      return child;
    }
  }
  throw new Error(
    '无法提供 LightInk dev server：1420 被其他应用占用且备选端口 ' +
      `${FALLBACK_PORTS.join('/')} 均不可用。请释放端口，或用 LIGHTINK_PREVIEW_URL 指向本仓库 dev server。`,
  );
}

// Check hit targets as well as viewport overflow. A button may be completely
// on-screen yet sit under a neighbouring button or the native window controls.
function shelfLayoutProblems() {
  const shelf = document.querySelector('.lightink-library:not([hidden])');
  if (!shelf) return ['Shelf is missing'];
  const problems = [];
  const visible = (el) => {
    const style = getComputedStyle(el);
    return el.getClientRects().length && style.visibility !== 'hidden' && style.pointerEvents !== 'none';
  };
  function checkOverlap(selector) {
    const controls = Array.from(document.querySelectorAll(selector)).filter(visible);
    for (let i = 0; i < controls.length; i++) {
      const first = controls[i].getBoundingClientRect();
      for (const second of controls.slice(i + 1)) {
        const rect = second.getBoundingClientRect();
        const x = Math.min(first.right, rect.right) - Math.max(first.left, rect.left);
        const y = Math.min(first.bottom, rect.bottom) - Math.max(first.top, rect.top);
        if (x > 1 && y > 1) {
          problems.push(`${controls[i].className} and ${second.className} overlap by ${Math.ceil(x)}×${Math.ceil(y)}`);
        }
      }
    }
  }
  checkOverlap('.lightink-library-header-actions > button, .lightink-library-search, .lightink-library-nav-collapse, .lightink-window-caption');
  checkOverlap('.lightink-library-shelf-head, .lightink-library-shelf-controls :is(button, select), .lightink-library-active-filters');
  checkOverlap('.lightink-library-continue-aside button, .lightink-library-continue-actions button, .lightink-library-continue .lightink-library-resume-label');
  const drawer = shelf.querySelector('.lightink-library-detail');
  const backdrop = shelf.querySelector('.lightink-library-detail-backdrop');
  if (drawer?.hidden && backdrop && visible(backdrop)) problems.push('Orphaned details backdrop');
  for (const el of shelf.querySelectorAll('.lightink-library-home, .lightink-library-detail, .lightink-library-continue')) {
    if (visible(el) && el.scrollWidth > el.clientWidth + 1) problems.push(`${el.className} exceeds its container`);
  }
  return problems;
}

// A reflowable book is laid out in an iframe. The outer page's scrollWidth
// cannot detect covered lines, a wrapped navigation bar, or a clipped column.
function readerLayoutProblems() {
  const problems = [];
  const bar = document.querySelector('.lightink-reader-chrome-bar');
  const footer = document.querySelector('.lightink-reader-chrome-footer');
  const frame = document.querySelector('.lightink-reader-chapter.is-active iframe');
  if (!bar || !footer || !frame?.contentDocument) return ['Missing reader or active chapter'];
  const caption = document.querySelector('.lightink-window-caption')?.getBoundingClientRect();
  const reader = frame.closest('.lightink-reader');
  for (const node of [bar, footer]) {
    if (node.scrollWidth > node.clientWidth + 1) problems.push(`${node.className} overflows`);
  }
  for (const button of bar.querySelectorAll('button')) {
    const b = button.getBoundingClientRect();
    if (b.width === 0 || b.height === 0) continue;
    if (caption && b.right > caption.left + 1 && b.left < caption.right - 1 &&
        b.bottom > caption.top + 1 && b.top < caption.bottom - 1) {
      problems.push(`Window controls overlap ${button.getAttribute('aria-label')}`);
    }
  }
  const doc = frame.contentDocument;
  const paragraph = doc.querySelector('p:not([data-reader-split-heading])');
  if (!paragraph || doc.defaultView.getComputedStyle(paragraph).fontSize !== '18px') {
    problems.push('Unexpected default size in book content');
  }
  if (reader?.dataset.readingLayout === 'scroll') return problems;
  const frameBox = frame.getBoundingClientRect();
  if (frameBox.top < bar.getBoundingClientRect().bottom - 1) problems.push('Covered first line');
  if (frameBox.bottom > footer.getBoundingClientRect().top + 1) problems.push('Covered last line');
  const spread = doc.querySelector('.lightink-reader-spread');
  if (!spread || spread.scrollHeight > spread.clientHeight + 1) problems.push('Paginated content is clipped');
  return problems;
}

function pagedLayoutProblems(name) {
  const problems = [];
  const active = (selector) => [...document.querySelectorAll(selector)].find((el) => el.clientWidth > 0);
  const comic = name === 'reader-comic';
  const prefix = comic ? '.lightink-reader-comic-' : '.lightink-reader-chrome-';
  const top = active(prefix + (comic ? 'topbar' : 'bar'));
  const bottom = active(prefix + (comic ? 'bottombar' : 'footer'));
  const pages = active(comic ? prefix + 'pages' : '.lightink-reader-pages[data-reader-format="pdf"]');
  if (!top || !bottom || !pages) return ['Missing controls or page viewport'];
  if (top.scrollWidth > top.clientWidth + 1 || bottom.scrollWidth > bottom.clientWidth + 1) {
    problems.push('Reader controls overflow');
  }
  const box = pages.getBoundingClientRect();
  if (box.top < top.getBoundingClientRect().bottom - 1 || box.bottom > bottom.getBoundingClientRect().top + 1) {
    problems.push('Controls obscure the page viewport');
  }
  if (comic) {
    if (!top.querySelector('.lightink-reader-comic-title-text')?.textContent) problems.push('Missing comic title');
  } else {
    const last = [...pages.querySelectorAll('.pdfViewer .page')].pop();
    if (!last) return [...problems, 'No PDF pages'];
    const pageBottom = last.getBoundingClientRect().bottom - box.top + pages.scrollTop;
    if (pages.scrollHeight > Math.max(pages.clientHeight, pageBottom) + 2) {
      problems.push('Excess scrollable space below the last PDF page');
    }
  }
  return problems;
}

async function revealReaderAction(page, action) {
  const button = page.locator(`[data-reader-chrome-action="${action}"]`).first();
  const more = page.locator('.lightink-reader-chrome-more:visible').first();
  if (!(await button.isVisible()) && await more.isVisible()) await more.click();
  return button;
}

async function shoot(page, width, theme, name) {
  await page.waitForTimeout(140);
  await page.evaluate((value) => {
    document.documentElement.dataset.theme = value;
  }, theme);
  const path = `${out}/${name}-${theme}-${width}.png`;
  await page.screenshot({ path });
  captures.push({ name, theme, width, path });
  if (name === 'reader-pdf' || name === 'reader-comic') {
    const problems = await page.evaluate(pagedLayoutProblems, name);
    if (problems.length) record({ label: 'paged-layout', name, width, theme, problems });
  }
  if (name === 'reader' || name === 'reader-back') {
    const problems = await page.evaluate(readerLayoutProblems);
    if (problems.length) record({ label: 'reader-layout', name, width, theme, problems });
  }
  if (['shelf', 'shelf-detail', 'shelf-search', 'shelf-hover'].includes(name)) {
    const problems = await page.evaluate(shelfLayoutProblems);
    if (problems.length) record({ label: 'shelf-layout', name, width, theme, problems });
  }
  const overflow = await page.evaluate(() => {
    const insideHorizontalScroller = (el) => {
      for (let parent = el.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        const ox = getComputedStyle(parent).overflowX;
        if (ox === 'auto' || ox === 'scroll') {
          return parent.getBoundingClientRect().right <= innerWidth + 1;
        }
      }
      return false;
    };
    return [...document.querySelectorAll('main,section,article,input,textarea,select,button,a,label,h1,h2,h3')]
      .filter((el) => el.getClientRects().length && el.getBoundingClientRect().right > innerWidth + 1 && !insideHorizontalScroller(el))
      .map((el) => ({
        tag: el.tagName,
        cls: String(el.className ?? '').slice(0, 60),
        text: (el.textContent ?? '').trim().slice(0, 50),
      }));
  });
  if (overflow.length) record({ label: 'overflow', name, theme, width, overflow });
  console.log(path);
}

/** 预热一次：让 dev server 完成依赖预构建并拉取 katex/高亮等按需 chunk。 */
async function warmUp(browser, fixtureArgs) {
  console.log('预热 dev server 依赖 ...');
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(6_000);
  await page.addInitScript(installFixtures, fixtureArgs);
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await attempt('warmup:recovery', async () => {
    const dialog = page.locator('.lightink-modal-dialog:visible').first();
    await dialog.waitFor({ timeout: 20_000 });
    await dialog.locator('.lightink-modal-btn--primary').click();
  });
  await attempt('warmup:shelf', () =>
    page.waitForSelector('.lightink-library:not([hidden]) .lightink-library-header', { timeout: 30_000 }),
  );
  await attempt('warmup:editor', async () => {
    await page.evaluate(() => document.getElementById('lightink-enter-editor')?.click());
    await page.waitForSelector('.ProseMirror', { timeout: 15_000 });
    await page.waitForTimeout(1_500);
  });
  await page.close();
}

/** 编辑器主题 → 书架/阅读器主题，让暗色矩阵截到暗色表面。 */
function fixtureSurfaceThemes(theme) {
  const dark = theme === 'dark' || theme === 'midnight' || theme.endsWith('-dark');
  return {
    libraryTheme: process.env.LIGHTINK_CAPTURE_LIBRARY_THEME ?? (dark ? 'ink' : 'gallery'),
    readerTheme: process.env.LIGHTINK_CAPTURE_READER_THEME ?? (dark ? 'night' : 'sepia'),
  };
}

async function openEditorMenu(page, menuId) {
  const trigger = page.locator(`.lightink-menu-trigger[data-menu-id="${menuId}"]`);
  if (await trigger.isVisible()) {
    await trigger.click();
  } else {
    await page.locator('.lightink-menu-trigger[data-menu-id="overflow"]').click();
    await page.locator(`.lightink-menu-item[data-item-id="overflow-${menuId}"]:visible`).click();
  }
  await page.locator(`.lightink-menu-panel[data-menu-id="${menuId}"]`).waitFor({ state: 'visible' });
}

async function captureMatrix(browser, width, theme, fixtureArgs) {
  const page = await browser.newPage({ viewport: { width, height: 1000 } });
  // 交互失败快速失败，避免一个卡住的点击拖垮整套矩阵。
  page.setDefaultTimeout(6_000);
  // About 对话框「复制主页地址」依赖 navigator.clipboard：预授权避免无权限
  // 环境把复制反馈误报为失败（授权失败时静默降级，由复制按钮的兜底路径覆盖）。
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
  const shot = (name) => shoot(page, width, theme, name);
  const step = bindPageSteps(page, shot, theme, width);
  const openMenu = async (menuId) => {
    await page.keyboard.press('Escape');
    await openEditorMenu(page, menuId);
  };
  const clickMenuItem = (itemId) =>
    page.locator(`.lightink-menu-item[data-item-id="${itemId}"]:visible`).first().click();
  /** 活动标签的内容宿主（多标签时避免命中隐藏 tab 的编辑器）。 */
  const activeHost = async () => {
    const id = await page
      .locator('#lightink-tabbar [role="tab"][aria-selected="true"]')
      .getAttribute('aria-controls');
    return id === null ? null : `#${id}`;
  };
  attachPageDiagnostics(page, theme, width);
  await page.addInitScript(installFixtures, { ...fixtureArgs, theme, ...fixtureSurfaceThemes(theme) });

  // 启动：先出现崩溃恢复确认对话框，再进入书架。
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await step('boot:recovery-dialog', async () => {
    const dialog = page.locator('.lightink-modal-dialog:visible').first();
    await dialog.waitFor({ timeout: 20_000 });
    await shot('recovery');
    await dialog.locator('.lightink-modal-btn--primary').click();
  });
  await page.waitForSelector('.lightink-library:not([hidden]) .lightink-library-header', { timeout: 30_000 });
  // 书架表面会隐藏标签栏（hidden + inert），因此只等待节点挂载。
  await page.waitForSelector('#lightink-tabbar [role="tab"]', { state: 'attached', timeout: 30_000 });

  // 详情面板（含「标为读完」等按钮）在窄窗口会盖住书卡；每次用后显式关闭。
  const closeDetail = async () => {
    const detail = page.locator('.lightink-library-detail:not([hidden])').first();
    if ((await detail.count()) === 0) return;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    if ((await detail.count()) > 0) {
      await page.locator('.lightink-library-detail-close:visible').first().click({ timeout: 2_000 }).catch(() => undefined);
      await page.waitForTimeout(150);
    }
  };

  // 书架
  await shot('shelf');
  const assistant = () => page.locator('.lightink-reader-assistant-panel:visible').first();
  const closeAssistant = async () => {
    if (await assistant().count()) await assistant().locator('.lightink-reader-assistant-close').click();
  };
  const askAssistant = async (prompt, scenario = 'reply') => {
    await page.evaluate((value) => { window.__LIGHTINK_CAPTURE_AI__.scenario = value; }, scenario);
    await assistant().locator('.lightink-reader-assistant-input').fill(prompt);
    await assistant().locator('.lightink-reader-assistant-send').click();
  };
  const waitForReply = () => assistant().locator('.is-assistant').last().and(
    assistant().locator('[data-status="done"]'),
  ).waitFor({ timeout: 12_000 });
  if (aiConfigured) await step('ai:shelf', async () => {
    try {
      await page.locator('.lightink-library-header-assistant').click();
      await assistant().locator('.lightink-reader-assistant-input').waitFor();
      await shot('ai-shelf-empty');
      await askAssistant(locale === 'en' ? 'Suggest a reading plan.' : '帮我安排本周的阅读计划。', 'slow');
      await assistant().locator('[data-status="streaming"]').waitFor();
      await shot('ai-shelf-streaming');
      await waitForReply();
      await shot('ai-shelf-reply');
      await assistant().locator('.lightink-reader-assistant-history-toggle').click();
      await shot('ai-history');
      await assistant().locator('.lightink-reader-assistant-history-toggle').click();
      await askAssistant(locale === 'en' ? 'Summarize the key points.' : '再归纳一下重点。', 'error');
      await assistant().locator('[data-status="error"]').waitFor();
      await shot('ai-error');
      await page.evaluate(() => { window.__LIGHTINK_CAPTURE_AI__.scenario = 'reply'; });
      await assistant().locator('.lightink-reader-assistant-retry').last().click();
      await waitForReply();
      await shot('ai-retry');
      await askAssistant(locale === 'en' ? 'Expand the reading notes.' : '详细展开这些读书笔记。', 'slow');
      await assistant().locator('[data-status="streaming"]').waitFor();
      await assistant().locator('.lightink-reader-assistant-stop').click();
      await assistant().locator('[data-status="stopped"]').waitFor();
      await shot('ai-stopped');
      await askAssistant(locale === 'en' ? 'Find Dune in my library.' : '在书库里查找沙丘。', 'tool-search');
      await waitForReply();
      await assistant().locator('.lightink-reader-assistant-tool-head').last().click();
      await shot('ai-tool-search');
      await askAssistant(locale === 'en' ? 'Create a collection called AI 阅读计划.' : '创建一个名为 AI 阅读计划 的分组。', 'tool-pending');
      await assistant().locator('.lightink-reader-assistant-pending:not([hidden])').waitFor();
      await waitForReply();
      await shot('ai-tool-confirmation');
      await assistant().locator('.lightink-reader-assistant-pending-confirm').click();
      await assistant().locator('.is-assistant[data-status="waiting"], .is-assistant[data-status="streaming"]').waitFor();
      await waitForReply();
      await shot('ai-tool-confirmed');
    } finally {
      await closeAssistant();
    }
  });
  await step('shelf:menu', async () => {
    await page.locator('.lightink-library-item--cover').first().click({ button: 'right' });
    const menu = page.locator('[role="menu"]:visible').first();
    await menu.waitFor({ timeout: 5_000 });
    await shot('shelf-menu');
    const details = menu.locator('[role="menuitem"]', { hasText: /详情|Details/ }).first();
    if ((await details.count()) > 0) {
      await details.click();
    } else {
      await page.keyboard.press('Escape');
      return;
    }
    await page.locator('.lightink-library-detail:not([hidden])').waitFor({ timeout: 5_000 });
    await page.mouse.move(width / 2, 500);
    await shot('shelf-detail');
    await closeDetail();
  });
  await step('shelf:hover', async () => {
    await closeDetail();
    const card = page.locator('.lightink-library-item--cover').first();
    if ((await card.count()) === 0 || !(await card.isVisible().catch(() => false))) {
      record({ label: 'shelf:hover-skipped', theme, width });
      return;
    }
    await card.hover();
    await shot('shelf-hover');
  });
  await step('shelf:search', async () => {
    await page.locator('.lightink-library-search input[role="searchbox"]').fill('沙');
    await page.waitForTimeout(250);
    await shot('shelf-search');
    await page.locator('.lightink-library-search input[role="searchbox"]').fill('');
  });
  await step('shelf:command-palette', async () => {
    await page.keyboard.press('Control+p');
    const dialog = page.locator('.lightink-palette-dialog:visible').first();
    await dialog.waitFor({ timeout: 5_000 });
    await page.waitForTimeout(180);
    await shot('command-palette');
    await page.keyboard.press('Escape');
    await page.locator('.lightink-palette-overlay').first().waitFor({ state: 'hidden', timeout: 3_000 });
  });

  // 窄窗（≤720px，含 640 / 480）默认折叠书库侧栏为抽屉；操作侧栏前先展开，点击书卡前按需收起。
  const ensureLibraryNavVisible = async () => {
    const collapsed = page.locator('.lightink-library[data-library-nav-collapsed="true"]');
    if ((await collapsed.count()) > 0) {
      await page.locator('.lightink-library-nav-collapse:visible').first().click({ timeout: 4_000 });
      await page.waitForTimeout(200);
    }
  };
  const collapseLibraryNavIfNarrow = async () => {
    if (width > 720) return;
    const expanded = page.locator('.lightink-library:not([data-library-nav-collapsed="true"]):not(.is-settings-mode)');
    if ((await expanded.count()) > 0) {
      await page.locator('.lightink-library-nav-collapse:visible').first().click({ timeout: 4_000 }).catch(() => undefined);
      await page.waitForTimeout(200);
    }
  };

  // 左侧分组：分区展开（桌面先悬停标题露出筛选按钮，打开筛选即展开分区）/ 分组筛选 /
  // 分组管理菜单 / 新建子分组 / 智能分组 / 右键「加入分组」勾选（分组标记）
  const revealSection = async (filterToggleClass, bodySelector) => {
    await ensureLibraryNavVisible();
    const body = page.locator(bodySelector).first();
    if ((await body.count()) > 0 && (await body.isVisible().catch(() => false))) return;
    // 桌面端分区操作按钮仅在该标题 hover 时可见（pointer-events: none），
    // 必须先悬停标题，Playwright 才能命中按钮。
    const heading = page
      .locator('.lightink-library-pane-heading')
      .filter({ has: page.locator(`.${filterToggleClass}`) })
      .first();
    await heading.hover();
    await page.waitForTimeout(150);
    await page.locator(`.${filterToggleClass}`).first().click({ timeout: 4_000 });
    await page.waitForTimeout(250);
  };
  await step('library:groups', async () => {
    await revealSection('lightink-library-group-filter-toggle', '.lightink-library-group-body');
    await shot('library-groups');
    // 分组筛选：输入即过滤分组树
    const filterInput = page.locator('.lightink-library-group-filter').first();
    if ((await filterInput.count()) > 0 && (await filterInput.isVisible().catch(() => false))) {
      await filterInput.fill('科');
      await page.waitForTimeout(250);
      await shot('library-groups-filter');
      await filterInput.fill('');
      await page.waitForTimeout(150);
    }
  });
  await step('library:group-select', async () => {
    await ensureLibraryNavVisible();
    const toggle = page.locator('.lightink-library-custom-group[data-group-id="group-fiction"] .lightink-library-group-toggle').first();
    if ((await toggle.count()) > 0) {
      await toggle.click();
      await page.waitForTimeout(250);
    }
    await page.locator('button.lightink-library-group[data-custom-group-id="group-sci"]').first().click();
    await page.waitForTimeout(300);
    await shot('library-group-filter');
  });
  const openGroupMenu = async (groupId) => {
    await ensureLibraryNavVisible();
    const row = page.locator(`.lightink-library-custom-group[data-group-id="${groupId}"]`).first();
    await row.hover();
    await page.waitForTimeout(120);
    await row.locator('.lightink-library-group-menu').click();
    const menu = page.locator('[role="menu"]:visible').first();
    await menu.waitFor();
    return menu;
  };
  // 上下文菜单靠「外部 pointerdown」关闭；Escape 之外再点一次空白内容区兜底，
  // 否则遗留菜单会拦截后续所有点击。
  const dismissMenus = async () => {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(120);
    if ((await page.locator('[role="menu"]:visible').count()) > 0) {
      const viewportHeight = (await page.viewportSize())?.height ?? 1000;
      await page.mouse.click(width / 2, viewportHeight - 160);
      await page.waitForTimeout(150);
    }
  };
  await step('library:group-menu', async () => {
    await openGroupMenu('group-fiction');
    await shot('library-group-menu');
    await dismissMenus();
  });
  await step('library:group-create', async () => {
    await ensureLibraryNavVisible();
    // 用分区「+」按钮打开新建分组弹窗（分组「...」菜单已在上一张截图覆盖）。
    const addButton = page.locator('.lightink-library-group-add').first();
    await addButton.hover().catch(() => undefined);
    await page.waitForTimeout(120);
    await addButton.click({ timeout: 4_000 });
    await page.locator('.lightink-library-group-modal:visible').first().waitFor();
    await page.locator('.lightink-library-group-form input[name="name"]').fill('星海');
    await page.waitForTimeout(150);
    await shot('library-group-create');
    await page.locator('.lightink-library-group-form-actions button').first().click();
    await page.waitForTimeout(400);
    await shot('library-group-created');
  });
  await step('library:smart-group', async () => {
    await revealSection('lightink-library-smart-group-filter-toggle', '.lightink-library-smart-group-body');
    // 「格式 / 作者 / 系列」子块默认收起：逐个展开后再选第一个智能分组。
    const typeToggles = page.locator('.lightink-library-smart-type-heading .lightink-library-collapse-toggle');
    const typeCount = await typeToggles.count();
    for (let index = 0; index < typeCount; index += 1) {
      const toggle = typeToggles.nth(index);
      if ((await toggle.getAttribute('aria-expanded')) === 'false') {
        await toggle.click({ timeout: 3_000 }).catch(() => undefined);
        await page.waitForTimeout(120);
      }
    }
    const row = page.locator('.lightink-library-smart-group:visible').first();
    if ((await row.count()) === 0) {
      record({ label: 'library:smart-group-empty', theme, width });
      return;
    }
    await row.click();
    await page.waitForTimeout(300);
    await shot('library-smart-group');
  });
  await step('library:membership', async () => {
    await ensureLibraryNavVisible();
    await page.locator('.lightink-library-group[data-shelf-group="all"]').first().click();
    await page.waitForTimeout(250);
    await collapseLibraryNavIfNarrow();
    // 优先用 沙丘：它已属于两个分组，勾选状态正是「分组标记」要检查的内容。
    const hero = page.locator('.lightink-library-continue-open[data-item-id="book-dune"]');
    const card = page.locator('.lightink-library-item--cover[data-item-id="book-dune"]');
    if ((await hero.count()) > 0) await hero.first().click({ button: 'right' });
    else if ((await card.count()) > 0) await card.first().click({ button: 'right' });
    else await page.locator('.lightink-library-item--cover').first().click({ button: 'right' });
    const menu = page.locator('[role="menu"]:visible').first();
    await menu.waitFor();
    await menu.locator('[role="menuitem"]', { hasText: /加入分组|Add to group/ }).first().click();
    await page.locator('.lightink-library-membership-dialog:visible').first().waitFor();
    await page.waitForTimeout(200);
    await shot('library-membership');
    await page.locator('.lightink-library-membership-actions button').last().click();
    await page
      .locator('.lightink-library-membership-overlay:not([hidden])')
      .first()
      .waitFor({ state: 'hidden', timeout: 3_000 });
  });
  await step('toast:error', async () => {
    // R4：注入一次分组重命名失败 → 书库错误走非阻塞 toast（本地化主文案 +
    // 可展开「技术详情」）。先关分组弹窗再截图：toast 分层低于模态遮罩。
    await page.evaluate(() => window.__LIGHTINK_CAPTURE_FAIL__.add('library_update_group'));
    try {
      await openGroupMenu('group-fiction');
      const menu = page.locator('[role="menu"]:visible').first();
      await menu.locator('[role="menuitem"]', { hasText: /重命名分组|Rename group/ }).first().click();
      const nameInput = page.locator('.lightink-library-group-form input[name="name"]');
      await nameInput.waitFor();
      await nameInput.fill('星海');
      await page.locator('.lightink-library-group-form-actions button').first().click();
      const toast = page.locator('.lightink-toast-region .lightink-toast--error').first();
      await toast.waitFor({ timeout: 5_000 });
      // 失败后分组弹窗保留：显式取消（避免遗留遮罩触发 stray-modal），toast
      // 有 8s 自动消失窗口，取消动作要快。
      await page.locator('.lightink-library-group-form-actions button').last().click();
      await page.locator('.lightink-library-group-modal').first().waitFor({ state: 'hidden', timeout: 3_000 });
      await shot('toast');
      const summary = toast.locator('.lightink-toast-detail summary');
      if ((await summary.count()) > 0 && (await toast.isVisible().catch(() => false))) {
        await summary.click();
        await page.waitForTimeout(150);
        await shot('toast-detail');
      }
      const close = toast.locator('.lightink-toast-close');
      if (await close.isVisible().catch(() => false)) await close.click();
    } finally {
      await page.evaluate(() => window.__LIGHTINK_CAPTURE_FAIL__.delete('library_update_group'));
    }
  });
  // 统一 tooltip 层：给纯图标控件补上「看得见」的名字（文案取自 aria-label）。
  // 侧栏「新建分组」是「+」符号按钮，正是这层要补名字的形状。
  //
  // 默认关闭（LIGHTINK_CAPTURE_TOOLTIP=1 打开）：这一步会额外占用每个矩阵单元
  // 约半秒，而后续分组/管理步骤依赖固定的点击节奏；实测把总时长推高后，应用侧
  // 未写盘的崩溃恢复快照会被再次弹窗提示，连带后续步骤误报失败。tooltip 本身
  // 由 src/ui/__tests__/tooltip.test.ts 覆盖，这里只按需出图。
  if (process.env.LIGHTINK_CAPTURE_TOOLTIP === '1') {
    await step('shelf:tooltip', async () => {
      await closeDetail();
      const addGroup = page.locator('.lightink-library-group-add:visible').first();
      if ((await addGroup.count()) === 0) {
        console.log(`SKIP shelf:tooltip ${theme} ${width} — 新建分组按钮不可见`);
        return;
      }
      // 用聚焦而不是悬停：聚焦的气泡没有悬停延迟，这一步几乎不占时间，
      // 也不会去改写 revealSection 依赖的指针位置。
      await addGroup.focus();
      const bubble = page.locator('.lightink-tooltip:visible').first();
      if (!(await bubble.isVisible({ timeout: 2_000 }).catch(() => false))) {
        // 这一步本就只服务出图：某个主题下没截到不算失败，记一行日志即可。
        console.log(`SKIP shelf:tooltip ${theme} ${width} — 气泡未出现`);
        return;
      }
      await shot('shelf-tooltip');
      // 收尾：让气泡收起，别压住后面的书架管理入口。
      await page.keyboard.press('Escape');
      await page
        .locator('.lightink-tooltip')
        .first()
        .waitFor({ state: 'hidden', timeout: 2_000 })
        .catch(() => undefined);
    });
  }
  await step('shelf:manage', async () => {
    await ensureLibraryNavVisible();
    await page.locator('.lightink-library-manage-entry').click();
    await page.locator('.lightink-library-manage-panel:visible').first().waitFor({ timeout: 5_000 });
    await page.waitForTimeout(300);
    const selectSection = async (id) => {
      const anchor = page.locator(`.lightink-library-manage-anchor[data-manage-anchor="${id}"]:visible`).first();
      const toggle = page.locator('.lightink-settings-section-toggle:visible').first();
      if (!(await anchor.isVisible()) && await toggle.isVisible()) await toggle.click();
      await anchor.waitFor({ timeout: 5_000 });
      await anchor.click();
      await page.locator(`section.lightink-library-manage-group[data-manage-group="${id}"]:not([hidden])`).first().waitFor({ timeout: 5_000 });
      await page.waitForTimeout(200);
    };
    await shot('manage');
    await selectSection('appearance');
    await shot('manage-appearance');
    await selectSection('ai');
    await shot('manage-ai');
    if (aiConfigured) {
      await page.locator('.lightink-library-ai-test').click();
      await page.locator('.lightink-library-ai-feedback').filter({ hasText: /连接成功|Connection succeeded/ }).waitFor();
      await shot('ai-connection');
    }
    // 摸鱼组：默认总开关关闭；临时开启截取「退出」子组后再恢复关闭，保持其余步骤干净。
    await selectSection('conceal');
    await shot('manage-conceal');
    const concealToggle = page.locator('input[data-conceal-enabled="true"]').first();
    if ((await concealToggle.count()) > 0) {
      const wasChecked = await concealToggle.isChecked();
      if (!wasChecked) {
        await concealToggle.check();
        await page.waitForTimeout(200);
      }
      const exitHeading = page.locator('[data-conceal-group="exit"] h3').first();
      await exitHeading.scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);
      await shot('manage-conceal-exit');
      if (!wasChecked) {
        await concealToggle.uncheck();
        await page.waitForTimeout(150);
      }
    }
    await selectSection('updates');
    await shot('manage-updates');
    // 切回通用分区并退出设置中心，便于后续步骤从书架正常进入编辑器。
    await selectSection('general');
    const backBtn = page.locator('.lightink-settings-back-btn:visible').first();
    if ((await backBtn.count()) > 0) {
      await backBtn.click();
      await page.waitForTimeout(200);
    }
  });

  // 编辑器
  await step('editor:enter', async () => {
    const entry = page.locator('.lightink-library-editor-entry');
    if ((await entry.count()) > 0 && (await entry.first().isVisible().catch(() => false))) {
      await entry.first().click();
    } else {
      await page.evaluate(() => document.getElementById('lightink-enter-editor')?.click());
    }
    await page.waitForSelector('.lightink-tab-host[role="tabpanel"] .ProseMirror', { timeout: 15_000 });
    const editorAssistant = page.locator('#lightink-editor-assistant');
    await editorAssistant.waitFor({ state: 'visible' });
    const configuredAttr = await editorAssistant.getAttribute('data-ai-configured');
    const expectedAttr = aiConfigured ? 'true' : 'false';
    if (configuredAttr !== expectedAttr) {
      record({ label: 'editor:assistant-state-mismatch', theme, width, configuredAttr, expectedAttr });
    }
    await page.waitForTimeout(600);
    await shot('editor');
    const covered = await page.locator('#lightink-toolbar button:visible').evaluateAll((buttons) =>
      buttons.flatMap((button) => {
        const { x, y, width, height } = button.getBoundingClientRect();
        const hit = document.elementFromPoint(x + width / 2, y + height / 2);
        return button.contains(hit) ? [] : [{ id: button.id || button.innerText, hit: hit?.id || hit?.className }];
      }));
    if (covered.length) record({ label: 'editor:toolbar-covered', theme, width, covered });
  });
  await step('editor:menu-file', async () => {
    await openMenu('file');
    await shot('editor-menu-file');
    await page.keyboard.press('Escape');
  });
  await step('editor:open-file', async () => {
    // 经「文件 → 打开」打开磁盘 Markdown：文件标签才启用版本历史等路径能力。
    await openMenu('file');
    await clickMenuItem('file-open');
    await page.waitForFunction(
      () => document.querySelectorAll('#lightink-tabbar [role="tab"]').length >= 2,
      undefined,
      { timeout: 8_000 },
    );
    await page.waitForTimeout(500);
    await shot('editor-file-tab');
  });
  await step('editor:mermaid', async () => {
    const host = await activeHost();
    const diagram = page.locator(`${host} .lightink-mermaid--interactive`);
    await diagram.waitFor({ state: 'visible', timeout: 20_000 });
    await diagram.scrollIntoViewIfNeeded();
    await shot('editor-mermaid');
    const clipped = await diagram.locator('foreignObject').evaluateAll((labels) =>
      labels.filter((n) => n.clientHeight > 0 && n.scrollHeight > n.clientHeight + 1)
        .map((n) => n.textContent),
    );
    if (clipped.length) record({ label: 'mermaid-labels', width, theme, clipped });
    await diagram.locator('[data-mermaid-action="zoom-in"]').click();
    await shot('editor-mermaid-zoom');
    await diagram.locator('[data-mermaid-action="expand"]').click();
    await page.locator('.lightink-mermaid-lightbox').waitFor({ state: 'visible' });
    await shot('editor-mermaid-fullscreen');
    await page.keyboard.press('1');
    const scale = await page.locator('.lightink-mermaid-lightbox .lightink-mermaid-percent').innerText();
    if (scale !== '100%') record({ label: 'mermaid-zoom', width, theme, scale });
    await page.keyboard.press('Escape');
    await page.locator('.lightink-mermaid-lightbox').waitFor({ state: 'hidden' });
  });
  await step('editor:find', async () => {
    await page.keyboard.press('Control+f');
    await page.locator('.lightink-find-panel.is-open').waitFor({ timeout: 5_000 });
    await page.locator('.lightink-find-input').fill('排版');
    await page.waitForTimeout(200);
    await shot('editor-find');
    await page.keyboard.press('Control+h');
    await page.locator('.lightink-find-panel.is-replace-open').waitFor({ timeout: 5_000 });
    await page.waitForTimeout(150);
    await shot('editor-replace');
    await page.keyboard.press('Escape');
  });
  await step('editor:table-toolbar', async () => {
    const host = await activeHost();
    const cell = page.locator(`${host} .ProseMirror td`).first();
    await cell.scrollIntoViewIfNeeded();
    await cell.click();
    await page.locator('.lightink-table-toolbar:visible').first().waitFor({ timeout: 5_000 });
    await shot('editor-table-toolbar');
  });
  if (aiConfigured) await step('ai:editor', async () => {
    try {
      await page.locator('#lightink-editor-assistant').click();
      await assistant().locator('.lightink-reader-assistant-input').waitFor();
      await shot('ai-editor-context');
      await askAssistant(locale === 'en' ? 'Summarize this document.' : '总结这份文档的重点。');
      await waitForReply();
      await shot('ai-editor-reply');
    } finally {
      await closeAssistant();
    }
  });
  await step('editor:format-toolbar', async () => {
    const host = await activeHost();
    await page.locator(`${host} .ProseMirror p`).nth(1).click({ clickCount: 3 });
    await page.locator('.lightink-format-toolbar:visible').first().waitFor({ timeout: 5_000 });
    await shot('editor-format-toolbar');
  });
  await step('editor:slash', async () => {
    const host = await activeHost();
    await page.locator(`${host} .ProseMirror`).first().click();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/');
    await page.locator('.lightink-slash-menu').waitFor({ state: 'visible', timeout: 5_000 });
    await shot('editor-slash');
    await page.keyboard.press('Escape');
  });
  await step('editor:source', async () => {
    const host = await activeHost();
    await page.keyboard.press('Control+/');
    await page.locator(`${host} textarea.lightink-source-editor`).waitFor({ timeout: 5_000 });
    await shot('editor-source');
    await page.keyboard.press('Control+/');
  });
  await step('editor:cheatsheet', async () => {
    await openMenu('help');
    await clickMenuItem('help-cheatsheet');
    await page.locator('.lightink-modal-dialog:visible').first().waitFor();
    await shot('cheatsheet');
    await page.keyboard.press('Escape');
    await page.locator('.lightink-modal-overlay:visible').first().waitFor({ state: 'hidden' });
  });
  await step('help:guide', async () => {
    // R2：帮助菜单新增「使用指南」；指南六类任务章节离线渲染。
    await openMenu('help');
    await shot('help-menu');
    await clickMenuItem('help-guide');
    const overlay = page.locator('.lightink-help-guide-overlay:visible').first();
    await overlay.waitFor();
    const sections = await overlay.locator('[data-help-section]').count();
    if (sections !== 6) {
      record({ label: 'help:guide-sections', theme, width, sections });
    }
    await shot('help-guide');
    await page.keyboard.press('Escape');
    await page.locator('.lightink-help-guide-overlay').first().waitFor({ state: 'hidden', timeout: 3_000 });
  });
  await step('help:about', async () => {
    // R1/R2：「关于」对话框：版本、许可、项目主页（浏览器打开 + 复制链接）与内联更新检查。
    await openMenu('help');
    await clickMenuItem('help-about');
    const overlay = page.locator('.lightink-about-overlay:visible').first();
    await overlay.waitFor();
    await page.waitForTimeout(150);
    await shot('about');
    await overlay.locator('[data-about-action="copy-repository"]').click();
    const copied = await overlay
      .locator('[data-about-copy-state="copied"]')
      .waitFor({ timeout: 3_000 })
      .then(() => true)
      .catch(() => false);
    if (!copied) {
      record({ label: 'help:about-copy-feedback', theme, width });
    }
    await shot('about-copied');
    // 模拟发现新版本并打开更新详情弹窗。
    await page.evaluate(() => { window.__LIGHTINK_CAPTURE_UPDATE__.hasUpdate = true; });
    try {
      await overlay.locator('[data-about-action="check-update"]').click();
      const viewUpdate = overlay.locator('[data-about-action="view-update"]:visible').first();
      await viewUpdate.waitFor({ timeout: 5_000 });
      await viewUpdate.click();
      const updateOverlay = page.locator('.lightink-update-overlay:visible').first();
      await updateOverlay.waitFor({ timeout: 5_000 });
      await page.waitForTimeout(150);
      await shot('update-dialog');
      await page.keyboard.press('Escape');
      await page.locator('.lightink-update-overlay').first().waitFor({ state: 'hidden', timeout: 3_000 });
    } finally {
      await page.evaluate(() => { window.__LIGHTINK_CAPTURE_UPDATE__.hasUpdate = false; });
    }
    await page.keyboard.press('Escape');
    await page.locator('.lightink-about-overlay').first().waitFor({ state: 'hidden', timeout: 3_000 });
  });
  await step('editor:versions', async () => {
    await openMenu('file');
    await clickMenuItem('file-versions');
    await page.locator('.lightink-versions-dialog').waitFor();
    await page.locator('.lightink-versions-item').first().click();
    await page.waitForTimeout(200);
    await shot('versions');
    const versions = page.locator('.lightink-versions-dialog');
    await versions.locator('.lightink-versions-mode-btn').last().click();
    await versions.locator('.lightink-diff-line--add').first().waitFor({ timeout: 3000 });
    await shot('versions-changes');
    await versions.locator('.lightink-modal-btn--primary').click();
    await versions.locator('.lightink-versions-cancel:visible').waitFor({ timeout: 3000 });
    await page.keyboard.press('Escape');
    await versions.locator('.lightink-versions-cancel:visible').waitFor({ state: 'hidden' });
    await page.keyboard.press('Escape');
    await page.locator('.lightink-versions-dialog').waitFor({ state: 'hidden' });
  });
  await step('editor:sync', async () => {
    await openMenu('file');
    await clickMenuItem('file-sync-settings');
    await page.locator('.lightink-sync-dialog').waitFor();
    await shot('sync');
    const dialog = page.locator('.lightink-sync-dialog');
    const fields = dialog.locator('.lightink-sync-field input');
    await dialog.locator('.lightink-sync-form-actions button').last().click();
    await dialog.locator('input[aria-invalid="true"]').first().waitFor({ timeout: 3000 });
    await shot('sync-required');
    await fields.nth(0).fill('LightInk');
    await fields.nth(1).fill('https://files.example.invalid/reader/');
    await fields.nth(2).fill('reader');
    await fields.nth(3).fill('in-memory');
    await dialog.locator('.lightink-sync-form-actions button').first().click();
    await dialog.locator('.lightink-sync-profile:visible').waitFor({ timeout: 3000 });
    await shot('sync-configured');
    const start = dialog.locator('.lightink-sync-status-actions .lightink-modal-btn--primary');
    await start.click();
    const progress = dialog.locator('.lightink-sync-progress');
    await progress.locator('[role="progressbar"][aria-valuenow="33"]').waitFor({ timeout: 5000 });
    await page.keyboard.press('Tab');
    if (!await progress.locator('button').evaluate((button) => document.activeElement === button)) {
      throw new Error('Tab escaped the in-progress sync dialog');
    }
    await shot('sync-progress');
    await page.keyboard.press('Escape');
    await progress.waitFor({ state: 'hidden' });
    if (!await start.evaluate((button) => button === document.activeElement)) {
      throw new Error('Cancelling sync did not return focus');
    }
    await dialog.locator('.lightink-sync-section--danger > button').click();
    await dialog.locator('.lightink-sync-forget-actions:visible').waitFor({ timeout: 3000 });
    await page.keyboard.press('Escape');
    await dialog.locator('.lightink-sync-forget-actions:visible').waitFor({ state: 'hidden' });
    await dialog.locator('.lightink-sync-section--danger > button').click();
    await dialog.locator('.lightink-sync-forget-actions .lightink-modal-btn--danger').click();
    await dialog.locator('.lightink-sync-profile').waitFor({ state: 'hidden' });
    if (await fields.nth(3).inputValue() !== '') throw new Error('Secret remained after forgetting the profile');
    await page.keyboard.press('Escape');
    await page.locator('.lightink-sync-dialog').waitFor({ state: 'hidden' });
  });

  // 阅读器
  const readerPanel = (name) => page.locator(`.lightink-reader-chrome-panel[data-panel="${name}"]`);
  const revealReaderChrome = async () => {
    await page.mouse.move(width / 2, 400);
    await page.mouse.move(width / 2, 30, { steps: 6 });
    await page.waitForTimeout(200);
    await page.mouse.move(width / 2, 22, { steps: 3 });
    await page.waitForTimeout(300);
  };
  const closeReaderPanel = async (name) => {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    if (await readerPanel(name).isVisible().catch(() => false)) {
      await page.locator(`.lightink-reader-chrome-action--${name}`).click().catch(() => undefined);
      await page.waitForTimeout(200);
    }
  };
  await step('reader:open', async () => {
    await page.locator('#lightink-enter-reader-home').click();
    await page.waitForSelector('.lightink-library:not([hidden])', { timeout: 10_000 });
    // 管理页或分组过滤态先切回全部书架；窄窗抽屉展开点完后收起，避免盖住书卡。
    await attempt('reader:shelf-filter', async () => {
      await ensureLibraryNavVisible();
      await page.locator('.lightink-library-group[data-shelf-group="all"]').first().click({ timeout: 5_000 });
      await collapseLibraryNavIfNarrow();
    });
    await page.waitForSelector('.lightink-library-items', { timeout: 10_000 });
    // 打开 txt fixture（继续阅读 hero 或封面卡）：面板里的 epub/cbz 只是展示数据。
    const hero = page.locator('.lightink-library-continue-open[data-item-id="book-dune"]');
    if ((await hero.count()) > 0) {
      await hero.first().click();
    } else {
      await page.locator('.lightink-library-item--cover[data-item-id="book-dune"]').first().click();
    }
    await page.waitForSelector('.lightink-reader[data-reader-state="ready"]', { timeout: 20_000 });
    await page.waitForTimeout(600);
    await revealReaderChrome();
    if ((await page.locator('.lightink-reader-chrome[data-revealed="true"]').count()) === 0) {
      record({ label: 'reader:chrome-not-revealed', theme, width });
    }
    const chapterFrame = page.frames().find((entry) => entry !== page.mainFrame() && entry.url().startsWith('about:srcdoc'));
    const readerDiag = await page.evaluate(() => ({
      layout: document.documentElement.dataset.readingLayout,
      touchPrimary: document.documentElement.hasAttribute('data-touch-primary'),
      display: document.documentElement.dataset.display,
      innerWidth: window.innerWidth,
    }));
    const frameDiag =
      chapterFrame === undefined
        ? null
        : await chapterFrame.evaluate(() => {
            const spread = document.querySelector('.lightink-reader-spread');
            const style = spread === null ? null : getComputedStyle(spread);
            return {
              columnWidth: style?.columnWidth,
              columnCount: style?.columnCount,
              paragraphWidth: Math.round(document.querySelector('p')?.getBoundingClientRect().width ?? 0),
            };
          });
    console.log(`    reader diag: ${JSON.stringify({ ...readerDiag, ...frameDiag })}`);
    await shot('reader');
  });
  await step('reader:toc', async () => {
    await revealReaderChrome();
    await page.locator('.lightink-reader-chrome-action--toc').click();
    await readerPanel('toc').waitFor({ state: 'visible' });
    await shot('reader-toc');
    await closeReaderPanel('toc');
  });
  await step('reader:typography', async () => {
    await revealReaderChrome();
    await page.locator('.lightink-reader-chrome-action--typography').click();
    await readerPanel('typography').waitFor({ state: 'visible' });
    // Viewport overflow alone misses controls clipped inside a popover.
    const clipped = await readerPanel('typography').evaluate((panel) => {
      const box = panel.getBoundingClientRect();
      return [...panel.querySelectorAll('.lightink-reader-type-step')]
        .filter((button) => {
          const rect = button.getBoundingClientRect();
          return rect.left < box.left || rect.right > box.right;
        })
        .map((button) => button.getAttribute('aria-label'));
    });
    if (clipped.length) record({ label: 'reader:typography-clipped', theme, width, clipped });
    await shot('reader-typography');
    await closeReaderPanel('typography');
  });
  await step('reader:immersive', async () => {
    await revealReaderChrome();
    const immBtn = await revealReaderAction(page, 'immersive');
    if (await immBtn.isVisible()) {
      await immBtn.click();
      await page.waitForTimeout(320);
      await shot('reader-immersive');
      await page.keyboard.press('f');
      await page.waitForTimeout(280);
      await revealReaderChrome();
    }
  });
  if (width >= 900) {
    await step('reader:companion', async () => {
      await revealReaderChrome();
      const btn = await revealReaderAction(page, 'companion');
      await btn.waitFor({ timeout: 5_000 });
      await btn.click();
      await page.locator('#lightink-companion-pane:not([hidden])').waitFor({ timeout: 8_000 });
      await page.locator('#lightink-companion-pane .ProseMirror').waitFor({ timeout: 8_000 });
      await page.waitForTimeout(350);
      await shot('reader-companion');
      const linkSpotBtn = page.locator('#lightink-companion-pane [data-companion-action="insert-location"]:visible').first();
      if (await linkSpotBtn.count()) {
        await linkSpotBtn.click();
        await page.waitForTimeout(250);
        await shot('reader-companion-filled');
      }
      await page.locator('#lightink-companion-pane [data-companion-action="close"]').click();
      await page.locator('#lightink-companion-pane').waitFor({ state: 'hidden', timeout: 5_000 });
    });
  }
  const selectReaderText = async () => {
    await revealReaderChrome();
    // 章节正文在 sandbox iframe 内：在帧内建立 Range 选区，避免长会话下
    // 逐点拖动与遮蔽层动画的时序耦合。
    const frame = page.frames().find((entry) => entry !== page.mainFrame() && entry.url().startsWith('about:srcdoc'));
    if (frame === undefined) throw new Error('chapter frame not found');
    await frame.evaluate(() => {
      const paragraph = document.querySelectorAll('p')[1] ?? document.querySelector('p');
      if (paragraph === null) return;
      const selected = getComputedStyle(paragraph, '::selection');
      if (selected.color !== getComputedStyle(document.body).color ||
          selected.backgroundColor === 'rgba(0, 0, 0, 0)') {
        throw new Error('Chapter selection lost the current paper colors');
      }
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      const selection = document.getSelection();
      if (selection === null) return;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event('selectionchange', { bubbles: true }));
    });
    await page.waitForTimeout(300);
    await page.locator('.lightink-reader-selection-toolbar').waitFor({ state: 'visible', timeout: 5_000 });
  };
  await step('reader:selection', async () => {
    await selectReaderText();
    await shot('reader-selection');
    const unexpected = await page.locator('.lightink-reader-selection-toolbar:visible').evaluate((toolbar, ai) => {
      const actions = ['removeHighlight', ...(!ai ? ['aiTranslate', 'explain', 'summarize'] : [])];
      return actions.filter((action) => {
        const button = toolbar.querySelector('.lightink-reader-selection-action--' + action);
        return button && button.getClientRects().length > 0;
      });
    }, aiConfigured);
    if (unexpected.length) record({ label: 'reader:unavailable-actions', theme, width, unexpected });
  });

  if (aiConfigured) {
    await step('ai:translation', async () => {
      try {
        await page.locator('.lightink-reader-selection-action--aiTranslate').click();
        await page.locator('.lightink-reader-lookup-lang').selectOption('en');
        await page.locator('.lightink-reader-lookup-line').filter({ hasText: 'At dusk' }).waitFor();
        await shot('ai-translation');
      } finally {
        const close = page.locator('.lightink-reader-lookup-close:visible');
        if (await close.count()) await close.click();
      }
    });
    await step('ai:reader-explain', async () => {
      try {
        await selectReaderText();
        await page.evaluate(() => { window.__LIGHTINK_CAPTURE_AI__.scenario = 'reply'; });
        await page.locator('.lightink-reader-selection-action--explain').click();
        await waitForReply();
        await shot('ai-reader-explain');
        await assistant().locator('.lightink-reader-assistant-new').click();
        await shot('ai-reader-new');
        await assistant().locator('.lightink-reader-assistant-action').first().click();
        await waitForReply();
        await shot('ai-reader-summary');
      } finally {
        await closeAssistant();
      }
    });
  }

  const backToShelf = async () => {
    // reader:selection 留下的划选状态会以整面 dismiss 层拦截后续点击：
    // 先点掉它（pointerdown 即收起工具栏），再回书架。
    const dismiss = page.locator('.lightink-reader-selection-dismiss:not([hidden])');
    if ((await dismiss.count()) > 0) {
      await dismiss.first().click({ force: true, timeout: 2_000 }).catch(() => undefined);
      await page.waitForTimeout(250);
    }
    const back = page.locator('#lightink-enter-reader-home');
    if (await back.isVisible().catch(() => false)) {
      await back.click();
    } else {
      await page.evaluate(() => document.getElementById('lightink-enter-reader-home')?.click());
    }
    await page.waitForSelector('.lightink-library:not([hidden])', { timeout: 10_000 });
    await collapseLibraryNavIfNarrow();
    await page.waitForSelector('.lightink-library-items', { timeout: 10_000 });
  };

  await step('reader:pdf', async () => {
    await backToShelf();
    const card = page.locator('.lightink-library-item--cover[data-item-id="book-notes"]').first();
    await card.waitFor({ timeout: 5_000 });
    await card.click();
    const readerHost = page.locator('.lightink-reader[data-reader-state="ready"]:visible').first();
    await readerHost.waitFor({ timeout: 20_000 });
    await page.waitForTimeout(500);
    await revealReaderChrome();
    await shot('reader-pdf');
    const typeBtn = readerHost.locator('.lightink-reader-chrome-action--typography:visible').first();
    if ((await typeBtn.count()) > 0) {
      await typeBtn.click();
      const panel = page.locator('.lightink-reader-chrome-panel[data-panel="typography"]:visible').first();
      await panel.waitFor({ state: 'visible', timeout: 5_000 });
      await shot('reader-pdf-typography');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
    }
  });

  await step('reader:comic', async () => {
    await backToShelf();
    const hero = page.locator('.lightink-library-continue-open[data-item-id="book-atlas"]');
    const card = page.locator('.lightink-library-item--cover[data-item-id="book-atlas"]');
    if ((await hero.count()) > 0) await hero.first().click();
    else await card.first().click();
    const readerHost = page.locator('.lightink-reader[data-reader-state="ready"]:visible').first();
    await readerHost.waitFor({ timeout: 20_000 });
    await page.waitForTimeout(500);
    await shot('reader-comic');
    const comicTypeBtn = readerHost.locator('.lightink-reader-comic-typography:visible').first();
    if ((await comicTypeBtn.count()) > 0) {
      await comicTypeBtn.click();
      const panel = page.locator('.lightink-reader-chrome-panel[data-panel="typography"]:visible').first();
      await panel.waitFor({ state: 'visible', timeout: 5_000 });
      await shot('reader-comic-typography');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
    }
  });

  // R3 未配置补充场景：书架助手未配置引导、整本翻译入口「需先配置」徽标与
  // AI 配置向导（preset → key → test → save，保存后配置事件把入口转正）。
  // 只在默认未配置跑：AI 模式下这些入口转为已配置翻译流程，由上方 ai:* 场景
  // 覆盖（沿用 LIGHTINK_CAPTURE_AI 门控约定）。
  if (!aiConfigured) {
    const openDuneMenu = async () => {
      // 沙丘是本地 txt（flow 会话，支持整本翻译）；优先继续阅读 hero，回退封面卡。
      const hero = page.locator('.lightink-library-continue-open[data-item-id="book-dune"]');
      const card = page.locator('.lightink-library-item--cover[data-item-id="book-dune"]');
      if ((await hero.count()) > 0) await hero.first().click({ button: 'right' });
      else if ((await card.count()) > 0) await card.first().click({ button: 'right' });
      else await page.locator('.lightink-library-item--cover').first().click({ button: 'right' });
      const menu = page.locator('[role="menu"]:visible').first();
      await menu.waitFor();
      return menu;
    };
    await step('ai:unconfigured-guide', async () => {
      try {
        await backToShelf();
        await page.locator('.lightink-library-header-assistant').click();
        await assistant().locator('.lightink-reader-assistant-guide').waitFor();
        await shot('ai-unconfigured-guide');
        // 主入口直接开向导；此处取消返回（保存前取消不落任何配置）。
        await assistant().locator('.lightink-reader-assistant-setup').click();
        await page.locator('.lightink-ai-wizard-overlay:visible').first().waitFor();
        await page.keyboard.press('Escape');
        await page.locator('.lightink-ai-wizard-overlay').first().waitFor({ state: 'hidden', timeout: 3_000 });
      } finally {
        await closeAssistant();
      }
    });
    await step('ai:wizard', async () => {
      const menu = await openDuneMenu();
      const entry = menu.locator('[role="menuitem"]', { hasText: /整本翻译|Translate whole book/ }).first();
      await entry.waitFor();
      if ((await entry.locator('.lightink-context-menu__badge').count()) === 0) {
        record({ label: 'translation:entry-badge-missing', theme, width });
      }
      await shot('translation-entry-unconfigured');
      await entry.click();
      await page.locator('.lightink-ai-wizard-overlay:visible').first().waitFor();
      await page.locator('[data-wizard-pane="preset"]:visible').first().waitFor();
      await shot('ai-wizard-preset');
      await page.locator('input[name="wizardBaseUrl"]').fill('https://ai.example.test/v1');
      await page.locator('input[name="wizardModel"]').fill('capture-model');
      await page.locator('.lightink-ai-wizard-next').click();
      await page.locator('[data-wizard-pane="key"]:visible').first().waitFor();
      await shot('ai-wizard-key');
      await page.locator('input[name="wizardApiKey"]').fill('sk-capture-key');
      await page.locator('.lightink-ai-wizard-next').click();
      await page.locator('[data-wizard-pane="test"]:visible').first().waitFor();
      await shot('ai-wizard-test');
      await page.locator('.lightink-ai-wizard-test').click();
      await page.locator('.lightink-ai-wizard-status[data-kind="success"]:visible').waitFor({ timeout: 8_000 });
      await shot('ai-wizard-test-ok');
      await page.locator('.lightink-ai-wizard-next').click();
      await page.locator('[data-wizard-pane="save"]:visible').first().waitFor();
      await shot('ai-wizard-save');
      await page.locator('.lightink-ai-wizard-save').click();
      await page.locator('.lightink-ai-wizard-overlay').first().waitFor({ state: 'hidden', timeout: 5_000 });
      // 保存派发配置事件：右键重开菜单，入口应已去掉「需先配置」徽标。
      const menuAfter = await openDuneMenu();
      const entryAfter = menuAfter
        .locator('[role="menuitem"]', { hasText: /整本翻译|Translate whole book/ })
        .first();
      await entryAfter.waitFor();
      if ((await entryAfter.locator('.lightink-context-menu__badge').count()) !== 0) {
        record({ label: 'translation:entry-badge-lingering', theme, width });
      }
      await shot('translation-entry-configured');
      await dismissMenus();
    });
  }

  await page.close();
}

/**
 * 首次运行引导专用页面：fixture 显式清除 onboarding 完成标记（onboardingDone
 * = false），验证首跑自动弹出 → 跳过写标记 → 帮助菜单重开三条路径。独立页面
 * 隔离标记状态，主矩阵页与 warmUp 仍按默认「已完成」运行不受影响。
 */
async function captureOnboarding(browser, width, theme, fixtureArgs) {
  const page = await browser.newPage({ viewport: { width, height: 1000 } });
  page.setDefaultTimeout(6_000);
  const shot = (name) => shoot(page, width, theme, name);
  const step = bindPageSteps(page, shot, theme, width);
  attachPageDiagnostics(page, theme, width);
  await page.addInitScript(installFixtures, {
    ...fixtureArgs,
    theme,
    onboardingDone: false,
    ...fixtureSurfaceThemes(theme),
  });

  // 启动顺序与主矩阵一致：先崩溃恢复确认对话框，接受后首次书架渲染触发引导。
  // 恢复接受与首跑引导必须同处一步：步骤收尾的 clearStrayModals 会把跨步骤
  // 停留的引导对话框当成遗留遮罩清掉。
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await step('onboarding:first-run', async () => {
    const dialog = page.locator('.lightink-modal-dialog:visible').first();
    await dialog.waitFor({ timeout: 20_000 });
    await dialog.locator('.lightink-modal-btn--primary').click();
    const overlay = page.locator('.lightink-onboarding-overlay:visible').first();
    await overlay.waitFor({ timeout: 8_000 });
    await shot('onboarding');
    await page.locator('.lightink-onboarding-skip').click();
    await page.locator('.lightink-onboarding-overlay').first().waitFor({ state: 'hidden', timeout: 3_000 });
    const marker = await page.evaluate(() => window.localStorage.getItem('lightink.onboarding.done'));
    if (marker === null) {
      record({ label: 'onboarding:marker-missing', theme, width });
    }
    await shot('onboarding-skipped');
  });
  await step('onboarding:reopen', async () => {
    // 帮助菜单「上手引导」重开：回书架重开对话框（不检查完成标记）。
    await page.evaluate(() => document.getElementById('lightink-enter-editor')?.click());
    await page.waitForSelector('.ProseMirror', { timeout: 15_000 });
    await openEditorMenu(page, 'help');
    await page.locator('.lightink-menu-item[data-item-id="help-onboarding"]:visible').first().click();
    const overlay = page.locator('.lightink-onboarding-overlay:visible').first();
    await overlay.waitFor({ timeout: 5_000 });
    await shot('onboarding-reopen');
    await page.keyboard.press('Escape');
    await page.locator('.lightink-onboarding-overlay').first().waitFor({ state: 'hidden', timeout: 3_000 });
  });
  await page.close();
}

export function buildFixtureArgs(targetLocale = locale) {
  return {
    locale: targetLocale,
    books: BOOKS.map((book) => ({
      ...book,
      cover: book.cover === null ? null : svgCover(book.title, book.author, book.cover[0], book.cover[1]),
    })),
    draft: DRAFT_CONTENT,
    bookText: BOOK_TEXT,
    aiConfigured,
  };
}

async function checkReadingAndWriting(browser, width, theme, fixtureArgs) {
  const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(6_000);
  const shot = (name) => shoot(page, width, theme, name);
  const data = [1, 2, 3, 4, 5, 6].map((n) => ({
    id: 'sample-' + n, kind: n < 3 || n === 6 ? 'note' : 'bookmark',
    locator: { format: 'text', chapter: n % 2, start: 0, end: 0, quote: '', prefix: '', suffix: '' },
    note: 'Excerpt ' + n, createdAt: n, ...(n === 6 ? { deletedAt: 7 } : {}),
  }));
  await page.addInitScript(installFixtures, {
    ...fixtureArgs, theme, ...fixtureSurfaceThemes(theme),
    annotationFixture: JSON.stringify({ version: 3, annotations: data }),
  });
  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.locator('.lightink-modal-dialog:visible .lightink-modal-btn--primary').first().click({ timeout: 20_000 });
    await shot('shelf-workflow');
    const search = page.locator('.lightink-library-search input[role="searchbox"]');
    await search.fill('沙');
    await page.locator('.lightink-library-save-filter').click();
    const filter = page.locator('.lightink-library-filter-editor');
    await filter.locator('input').first().fill(locale === 'en' ? 'Reading list' : '在读清单');
    await shot('shelf-save-filter');
    await filter.locator('[type="submit"]').click();
    await search.fill('');
    if (await page.locator('.lightink-library[data-library-nav-collapsed="true"]').count()) {
      await page.locator('.lightink-library-nav-collapse:visible').first().click();
    }
    await page.locator('.lightink-library-manage-entry').click();
    const settings = page.locator('.lightink-library-manage-search');
    await settings.fill(locale === 'en' ? 'cache' : '缓存');
    await settings.press('ArrowDown');
    await shot('manage-results');
    await settings.press('Enter');
    if (await settings.evaluate((input) => input === document.activeElement)) throw new Error('Setting did not take focus');
    await page.locator('.lightink-settings-back-btn:visible').first().click();
    await page.locator('#lightink-enter-editor').click();
    const themeButton = page.locator('#lightink-titlebar-anchor-theme');
    await themeButton.press('ArrowDown');
    await page.keyboard.press('End');
    await shot('writing-theme');
    await page.keyboard.press('Escape');
    const toggle = page.locator('#lightink-outline-toggle');
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
    const outlineSearch = page.locator('.lightink-outline-search:visible');
    await outlineSearch.fill('本周');
    await shot('writing-outline');
    await outlineSearch.press('Escape');
    if (width <= 780) await outlineSearch.press('Escape');
    const heading = page.locator('.ProseMirror:visible h2').first();
    await heading.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Control+/');
    const source = page.locator('textarea.lightink-source-editor:visible');
    const context = await source.evaluate((node) => node.value.slice(0, node.selectionStart).split('\n').at(-1));
    if (context !== '## 本周计划') throw new Error('Unexpected source caret: ' + context);
    await page.keyboard.insertText('草案');
    await shot('writing-source');
    await page.keyboard.press('Control+z');
    if ((await source.inputValue()).includes('## 本周计划草案')) throw new Error('Undo missed the heading');
    await page.keyboard.press('Control+y');
    if (!(await source.inputValue()).includes('## 本周计划草案')) throw new Error('Insertion missed the heading');
    await page.keyboard.press('Control+/');
    await source.waitFor({ state: 'hidden' });
    // The fold widget may contribute a prefix to the heading's text and accessible name.
    await page.locator('.ProseMirror:visible h2').filter({ hasText: /本周计划草案$/ }).waitFor();
    await openEditorMenu(page, 'view');
    await page.locator('[data-item-id="view-focus-writing"]:visible').click();
    await page.locator('#app.is-focus-writing').waitFor();
    await shot('writing-focus');
    await heading.click({ button: 'right' });
    const contextMenu = page.locator('.lightink-context-menu:visible');
    await contextMenu.waitFor();
    await page.keyboard.press('Escape');
    await contextMenu.waitFor({ state: 'hidden' });
    if (!(await page.locator('#app.is-focus-writing').count())) {
      throw new Error('Closing the context menu also exited focus writing');
    }
    await page.keyboard.press('Escape');
    await page.locator('#app.is-focus-writing').waitFor({ state: 'detached' });
    await page.locator('#lightink-enter-reader-home').click();
    await page.locator('.lightink-library-continue-open[data-item-id="book-dune"]').click();
    await page.locator('.lightink-reader[data-reader-state="ready"]').waitFor();
    const reveal = async () => {
      await page.mouse.move(width / 2, 400);
      await page.mouse.move(width / 2, 22, { steps: 8 });
      await page.waitForTimeout(350);
    };
    await reveal();
    await page.locator('.lightink-reader-chrome-action--toc').click();
    await page.locator('.lightink-reader-toc-item:visible').nth(1).click();
    const back = page.locator('[data-history="back"]:visible');
    await reveal();
    await back.waitFor();
    const obscured = await page.locator('.lightink-reader-chrome-badge:visible').evaluateAll((badges) =>
      badges.some((badge) => {
        const a = badge.getBoundingClientRect();
        const button = badge.closest('button');
        return [...button.querySelectorAll('.lightink-reader-chrome-action-icon, .lightink-reader-chrome-action-label')]
          .some((node) => {
            const b = node.getBoundingClientRect();
            return b.width > 0 && b.left < a.right && a.left < b.right && b.top < a.bottom && a.top < b.bottom;
          });
      }));
    if (obscured) throw new Error('Reader badge overlaps its action');
    await shot('reader-back');
    await back.click();
    await reveal();
    await page.locator('[data-history="forward"]:visible').waitFor();
    await (await revealReaderAction(page, 'search')).click();
    const panel = page.locator('.lightink-reader-sidebar:visible');
    await panel.locator('[data-kind-filter="note"]').click();
    await panel.locator('.lightink-reader-sidebar-export').click();
    const output = page.locator('.lightink-annotation-output');
    await output.locator('select').waitFor({ state: 'visible' });
    const options = await output.locator('select option').allTextContents();
    if (!options[0]?.includes('2') || !options[1]?.includes('5')) {
      throw new Error('Unexpected output scopes: ' + JSON.stringify(options));
    }
    await shot('reader-output');
    await output.locator('.lightink-annotation-destinations button').last().click();
    const draft = page.locator('.ProseMirror:visible');
    await draft.getByText('Excerpt 1', { exact: false }).first().waitFor();
    const content = await draft.innerText();
    if (!content.includes('Excerpt 2') || /Excerpt [3-6]/.test(content)) {
      throw new Error('Excerpt contains the wrong annotations');
    }
    await shot('editor-excerpts');
    await page.waitForTimeout(480);
    if (await page.locator('.lightink-modal-overlay:visible').count()) throw new Error('Unexpected modal over new draft');
    await draft.click();
    await page.locator('#lightink-tabbar [role="tab"]').nth(1).click();
    await panel.locator('[data-kind-filter="note"][aria-pressed="true"]').waitFor();
    await shot('reader-after-draft');
  } catch (error) {
    await shot('workflow-failure').catch(() => {});
    throw error;
  } finally {
    await page.close();
  }
}

// A touch-primary PC has both a full editor and immersive Markdown reading.
// Exercise the real editor, menus and keyboard insets in an independent fixture.
async function checkTouchWriting(browser, width, theme, fixtureArgs) {
  const height = width < 440 ? 540 : width < 960 ? 380 : 800;
  const page = await browser.newPage({
    viewport: { width, height }, hasTouch: true, isMobile: true, reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(6_000);
  const shot = (name) => shoot(page, width, theme, name);
  const press = (key) => page.keyboard.press(key);
  const setKeyboard = (inset) => page.evaluate((value) => {
    document.documentElement.toggleAttribute('data-keyboard', value > 0);
    document.documentElement.style.setProperty('--lightink-keyboard-inset', value + 'px');
  }, inset);
  try {
    await page.addInitScript(installFixtures, { ...fixtureArgs, theme, ...fixtureSurfaceThemes(theme) });
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.locator('.lightink-modal-dialog:visible .lightink-modal-btn--primary').first().click({ timeout: 20_000 });
    await page.locator('#lightink-enter-editor').tap();
    const editor = page.locator('.ProseMirror[contenteditable="true"]:visible').first();
    await editor.waitFor();
    await shot('touch-writing');
    if (await page.locator('#lightink-mobile-back-to-shelf').isVisible()) {
      throw new Error('Floating shelf action overlaps the editor menu');
    }
    await openEditorMenu(page, 'file');
    await page.locator('[data-item-id="file-sync-settings"]:visible').tap();
    await page.locator('.lightink-sync-dialog').waitFor();
    await press('Escape');
    await editor.focus();
    await press('Control+End');
    await press('Enter');
    await page.keyboard.insertText('LightInk');
    // Wait for the list item to commit before extending the selection. Home
    // on a wrapping list item can land on the preceding visual line.
    await page.waitForFunction(() => document.querySelector('.ProseMirror[contenteditable="true"]')
      ?.textContent?.endsWith('LightInk'));
    await press('Control+End');
    for (const _ of 'LightInk') await press('Shift+ArrowLeft');
    await page.waitForFunction(() => window.getSelection()?.toString() === 'LightInk');
    await press('Control+k');
    const text = page.locator('#lightink-link-text');
    const url = page.locator('#lightink-link-href');
    if (await text.inputValue() !== 'LightInk') throw new Error('Selection lost when inserting link');
    const inset = Math.round(height * 0.48);
    await setKeyboard(inset);
    await url.press('Enter');
    await shot('touch-link-required');
    const error = await page.locator('.lightink-link-dialog-error').boundingBox();
    const actions = await page.locator('.lightink-link-dialog .lightink-modal-actions').boundingBox();
    if (!error?.height || !actions || error.y + error.height > actions.y + 1 ||
        actions.y + actions.height > height - inset + 1) {
      throw new Error('The keyboard obscures the link hint or controls');
    }
    await url.fill('guide.md');
    await url.press('Enter');
    await setKeyboard(0);
    const original = editor.locator('a[href="guide.md"]');
    await original.waitFor();
    await editor.focus();
    await press('Control+End');
    await press('ArrowLeft');
    await press('Control+k');
    if (await url.inputValue() !== 'guide.md') throw new Error('Missing link under caret');
    await shot('touch-edit-link');
    await text.fill('Ink');
    await url.fill('new-guide.md');
    await url.press('Enter');
    await editor.locator('a[href="new-guide.md"]').waitFor();
    if (await original.count()) throw new Error('Editing left a duplicate link');
    await editor.focus();
    await press('Control+z');
    await original.waitFor();
    await press('Control+End');
    await press('ArrowLeft');
    await press('Control+k');
    await page.locator('.lightink-link-remove').tap();
    await original.waitFor({ state: 'detached' });
    if (!((await editor.innerText()).trimEnd().endsWith('LightInk'))) throw new Error('Unlink removed text');
    await page.locator('#lightink-enter-reader-home').tap();
    await page.locator('.lightink-library:not([hidden])').first().waitFor();
  } catch (error) {
    await shot('touch-writing-failure').catch(() => {});
    throw error;
  } finally {
    await page.close();
  }
}

async function main() {
  const server = await ensureDevServer();
  let browser;
  try {
    browser = await chromium.launch({ headless });
  } catch (error) {
    console.error('Chromium 启动失败（Playwright 浏览器缺失时先执行 npx playwright install chromium）：');
    console.error(error);
    process.exitCode = 1;
    return;
  }
  const fixtureArgs = buildFixtureArgs();
  try {
    await warmUp(browser, fixtureArgs);
    for (const width of widths) {
      for (const theme of themes) {
        console.log(`--- ${width}px · ${theme} ---`);
        if (process.env.LIGHTINK_CAPTURE_WORKFLOW === '1') {
          await attempt(`reading-and-writing:${theme}:${width}`, () =>
            checkReadingAndWriting(browser, width, theme, fixtureArgs));
          await attempt(`touch-writing:${theme}:${width}`, () =>
            checkTouchWriting(browser, width, theme, fixtureArgs));
        } else {
          await captureMatrix(browser, width, theme, fixtureArgs);
          await captureOnboarding(browser, width, theme, fixtureArgs);
        }
      }
    }
  } catch (error) {
    record({ label: 'capture:fatal', error: String(error).slice(0, 600) });
  } finally {
    await browser.close();
    if (server !== null) {
      server.kill();
      console.log('已关闭 dev server');
    }
  }

  // 零截图防护：任何原因导致的「一张都没截到」都不得以成功（exit 0）收场。
  if (captures.length === 0) {
    record({ label: 'capture:no-output', error: `未产出任何截图（captures=0），输出目录 ${out}` });
  }
  console.log(JSON.stringify({ failures }, null, 2));
  fs.writeFileSync(`${out}/report.json`, JSON.stringify({ locale, aiConfigured, widths, themes, captures, failures }, null, 2));
  if (failures.length) process.exitCode = 1;
}

// 入口判定比较真实路径而非 URL 字面：Windows 的 8.3 短路径（PROJEC~1）与
// 盘符/目录大小写变体会让 pathToFileURL 产生不等价的 href，从而静默跳过
// main()（退出码 0 且零产出）——这是已被实测触发的坑。
function invokedAsScript() {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  try {
    return fs.realpathSync(argv1) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedAsScript()) {
  await main();
}
