/**
 * `assistant-panel` — surface 无关的 AI 助手面板核心（ADR-3 / R3）。
 *
 * 面板生命周期、流式、工具循环、历史装载与待确认列表都在本文件；surface
 * 适配（portal 宿主、钉位、触屏 sheet 策略）全部经 `AssistantPanelDeps.surface`
 * 注入，core 不持有阅读器实例。历史 schema、请求分层、工具执行与消毒渲染
 * 分别交给 sibling 模块；错误/配置单点在 `assistant-error`。
 */

import './assistant-panel.css';

import { Channel, invoke } from '@tauri-apps/api/core';
import type { MessageKey } from '../i18n/messages.js';
import { createIcon } from '../ui/icons.js';
import { hasActiveModalOverlay, isImeComposing } from '../ui/shortcuts.js';
import { containTabKey } from '../ui/modal-focus.js';
import { createConversationList } from './conversation-list.js';
import { writeClipboardText } from '../ui/clipboard.js';
import { concealSheet, revealSheet } from '../ui/touch/sheet-transition.js';
import {
  ASSISTANT_PERMISSION_MODES,
  loadAssistantPermissionMode,
  saveAssistantPermissionMode,
  type AssistantPermissionMode,
  type AssistantPermissionStorage,
} from './assistant-permission.js';
import { cancelActiveDownload } from '../library/book-download.js';
import { aiWizardLabels, openAiConfigWizard } from './ai-config-wizard.js';
import { READER_LIMITS } from '../reader/reader-limits.js';
import {
  ASSISTANT_AI_CONFIGURED_EVENT,
  assistantAiErrorMessage,
  invokeAiTranslateConfig,
  type AiTranslateConfig,
} from './assistant-error.js';
import {
  AssistantHistoryTooLargeError,
  activeAssistantConversation,
  assistantConversationTitle,
  createAssistantConversation,
  deleteAssistantConversation,
  emptyAssistantHistoryStore,
  parseAssistantHistoryStore,
  serializeAssistantHistoryStore,
  setAssistantConversationMessages,
  switchAssistantConversation,
  type AssistantConversation,
  type AssistantHistoryAction,
  type AssistantHistoryMessage,
  type AssistantHistoryStore,
} from './assistant-history.js';
import {
  createAssistantMarkdownStream,
  renderAssistantMarkdown,
} from './assistant-markdown.js';
import {
  buildAssistantChatRequest,
  type AssistantChapterSource,
  type AssistantChatMessage,
  type AssistantChatRequest,
  type AssistantContextKind,
  type AssistantRequestTurn,
  type AssistantToolCall,
} from './assistant-request.js';
import {
  QUERY_BOOK_TOOL_NAME,
  SAVE_TO_BOOK_TOOL_NAME,
  type AssistantPendingConfirmation,
  type AssistantToolResult,
  type AssistantToolSession,
} from './assistant-tools.js';

// ── 消息模型与常量 ───────────────────────────────────────────────────

/** 快捷动作（选区解释/总结由工具栏触发；其余是面板动作区按钮）。 */
export type AssistantQuickAction = AssistantHistoryAction;

/** 面板内动作区按钮（以当前章为上下文）。阅读器与编辑器的缺省动作。 */
export const ASSISTANT_PANEL_ACTIONS: readonly AssistantQuickAction[] = [
  'chapterSummary',
  'vocabulary',
  'quiz',
];

/** 某一表面传入的快捷动作。书架用整理/打标/查找，且不依赖当前章。 */
export interface AssistantPanelAction {
  readonly id: string;
  readonly label: string;
  readonly prompt: string;
  /** 没有章节或文档正文时禁用。 */
  readonly requiresContext: boolean;
  /** 这一轮是主动建议，不按显式写指令直写。 */
  readonly suggestion?: boolean;
  /** 写入历史的动作；书架动作不进历史枚举。 */
  readonly historyAction?: AssistantQuickAction;
}

/** 本轮工具会话的额外语义（主动建议 vs 用户原句）。 */
export interface AssistantToolTurn {
  readonly suggestion: boolean;
}

export const ASSISTANT_THEME_VARS = [
  '--lightink-bg',
  '--lightink-bg-elevated',
  '--lightink-bg-sunken',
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
  '--lightink-danger',
  '--lightink-success',
  '--lightink-warning',
  '--lightink-info',
] as const;

/**
 * 把当前宿主的表面令牌抄到浮层上。不把强调色改写成正文色：宿主没有强调色时
 * 保留其计算值，而不是改成 `--lightink-fg`。
 */
export function syncAssistantHostTheme(overlay: HTMLElement, host: HTMLElement): void {
  if (typeof getComputedStyle !== 'function') {
    return;
  }
  const style = getComputedStyle(host);
  for (const name of ASSISTANT_THEME_VARS) {
    const value = style.getPropertyValue(name).trim();
    if (value !== '') {
      overlay.style.setProperty(name, value);
    } else {
      overlay.style.removeProperty(name);
    }
  }
  if (host.dataset.libraryTheme !== undefined && host.dataset.libraryTheme !== '') {
    overlay.dataset.libraryTheme = host.dataset.libraryTheme;
  } else {
    delete overlay.dataset.libraryTheme;
  }
  if (host.dataset.readerTheme !== undefined && host.dataset.readerTheme !== '') {
    overlay.dataset.readerTheme = host.dataset.readerTheme;
  } else {
    delete overlay.dataset.readerTheme;
  }
  if (style.color !== '') {
    overlay.style.color = style.color;
  }
  const colorScheme = style.colorScheme?.trim() ?? '';
  if (colorScheme !== '') {
    overlay.style.colorScheme = colorScheme;
  }
}

/** 同一条用户发送内的工具往返上限（ADR-2 / R6）。 */
export const ASSISTANT_MAX_TOOL_ROUNDS = 24;

/** 复制成功「已复制」反馈的停留时长（ADR-3）。 */
export const ASSISTANT_COPY_FEEDBACK_MS = 1500;

/** 发送图标（上箭头）：内嵌输入框右下的图标按钮（ADR-4 / R4）。 */
const ASSISTANT_SEND_ICON =
  '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8 12.5v-9"/><path d="M3.9 7.6 8 3.5l4.1 4.1"/></svg>';

/** 停止图标（方块）：流式期间与发送按钮在同一位置互换。 */
const ASSISTANT_STOP_ICON =
  '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="currentColor"><rect x="3.5" y="3.5" width="9" height="9" rx="1.6"/></svg>';

/** 回到底部图标（下箭头）：消息区右下角的小圆浮动钮（R7）。 */
const ASSISTANT_JUMP_BOTTOM_ICON =
  '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3.5v9"/><path d="M3.9 8.4 8 12.5l4.1-4.1"/></svg>';

/** 工具调用卡图标（扳手）：sunken 卡片头部的前置图标，颜色随四态变化（§3.13）。 */
const ASSISTANT_TOOL_ICON =
  '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>';

export type { AssistantHistoryMessage };

interface AssistantToolBlock {
  readonly id: string;
  readonly name: string;
  readonly arguments: string;
  readonly result?: string;
  /** 下载进行中的进度，例如 `12/120 · 第二回`。 */
  readonly progressLabel?: string;
  /** 停止/中断时仍无结果的块:定格为已停止,不永远显示运行中。 */
  readonly stopped?: boolean;
}

/**
 * 助手消息的渲染状态（`data-status`）：waiting 首字未到、streaming 收流中、
 * stopped 用户停止、error 失败、done 完成。仅内存态，历史 schema 不变。
 */
export type AssistantMessageStatus = 'waiting' | 'streaming' | 'stopped' | 'error' | 'done';

interface PanelMessage extends AssistantHistoryMessage {
  readonly toolBlocks?: readonly AssistantToolBlock[];
  readonly toolLimitReached?: boolean;
  /** 主动建议轮：不按显式写指令直写。不写入历史 schema。 */
  readonly suggestionTurn?: boolean;
  /** 本轮被用户停止/中断的助手消息。不写入历史 schema（重启按 error 呈现）。 */
  readonly stopped?: boolean;
}

/**
 * 一轮流式的运行模式（ADR-3）：`regenerate` 以该条对应用户消息重新请求并替换；
 * `continue` 把该条已生成文本作为 assistant 轮 + 固定续写指令作为 user 轮，增量
 * 追加到已有文本之后。缺省模式即首答与重试。
 */
type AssistantStreamRunMode = 'regenerate' | 'continue';

interface AssistantStreamRunOptions {
  readonly mode?: AssistantStreamRunMode;
  /** 非缺省模式失败时回落的原消息（保留原文本与工具块，清 stopped）。 */
  readonly fallback?: PanelMessage;
}

/** `ai_chat_stream` 经 Channel 推送的事件（snake_case tag 与 ai.rs 钉死）。 */
export interface AiStreamEventView {
  readonly type: 'delta' | 'tool_call';
  readonly text?: string;
  readonly id?: string;
  readonly name?: string;
  readonly arguments?: string;
}

/** `ai_chat_stream` 的返回终态。 */
export interface AiStreamDoneView {
  readonly finish: string;
  readonly totalChars: number;
  readonly toolCalls: readonly AssistantToolCall[];
}

// ── 纯函数：上下文截断 / 快捷动作文案 ────────────────────────────────

export interface AssistantContextClip {
  readonly text: string;
  readonly truncated: boolean;
}

/**
 * 章节/选区截断：超限保留前部；在代理对边界处回退一字，不产生半个字符。
 */
export function clipAssistantContext(
  text: string,
  limit: number = READER_LIMITS.maxAssistantContextChars,
): AssistantContextClip {
  const clean = text.trim();
  if (clean.length <= limit) {
    return { text: clean, truncated: false };
  }
  let cut = clean.slice(0, limit);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) {
    cut = cut.slice(0, -1);
  }
  return { text: cut, truncated: true };
}

const SELECTION_WRAP = /<selection>\s*([\s\S]*?)\s*<\/selection>/;

export function splitQuotedUserContent(content: string): { quote: string; body: string } {
  const match = SELECTION_WRAP.exec(content);
  if (match === null || match[1] === undefined) {
    return { quote: '', body: content };
  }
  const quote = match[1].trim();
  const body = `${content.slice(0, match.index)}${content.slice(match.index + match[0].length)}`.trim();
  return { quote, body };
}

export function composeQuotedUserContent(quote: string, question: string): string {
  const sel = quote.trim();
  const body = question.trim();
  if (sel === '') {
    return body;
  }
  const wrapped = `<selection>\n${sel}\n</selection>`;
  return body === '' ? wrapped : `${wrapped}\n${body}`;
}

/** 快捷动作发起的用户消息内容（同时是历史存储与气泡展示）。 */
export function assistantActionContent(
  action: AssistantQuickAction,
  instruction: string,
  quote?: string,
): string {
  if (action === 'explain' || action === 'summarize') {
    const clipped = clipAssistantContext(quote ?? '');
    return `${instruction}\n<selection>\n${clipped.text}\n</selection>`;
  }
  return instruction;
}

const TOOL_ARGUMENT_LIMIT = 8000;
const TOOL_RESULT_LIMIT = 2000;

function clipStoredText(value: string, limit: number): string {
  if (value.length <= limit) {
    return value;
  }
  let cut = value.slice(0, limit);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) {
    cut = cut.slice(0, -1);
  }
  return `${cut}…`;
}

/** 页面片段会撑爆历史文件。参数保留书名和地址，结果只留简短结论。 */
function compactStoredToolResult(result: string): string {
  try {
    const parsed = JSON.parse(result) as Record<string, unknown>;
    const page = parsed.page;
    if (page !== null && typeof page === 'object' && !Array.isArray(page)) {
      const next = { ...(page as Record<string, unknown>) };
      if (typeof next.snippet === 'string') {
        next.snippet = clipStoredText(next.snippet, 240);
      }
      parsed.page = next;
    }
    return clipStoredText(JSON.stringify(parsed), TOOL_RESULT_LIMIT);
  } catch {
    return clipStoredText(result, TOOL_RESULT_LIMIT);
  }
}

function persistableMessages(list: readonly PanelMessage[]): AssistantHistoryMessage[] {
  return list.map((message) => {
    const toolBlocks = (message.toolBlocks ?? [])
      .filter((block) => block.id !== '' && block.name !== '')
      .map((block) => ({
        id: block.id,
        name: block.name,
        arguments: clipStoredText(block.arguments, TOOL_ARGUMENT_LIMIT),
        ...(block.result !== undefined && block.result !== ''
          ? { result: compactStoredToolResult(block.result) }
          : {}),
        ...(block.stopped === true ? { stopped: true } : {}),
      }));
    const entry: AssistantHistoryMessage = {
      role: message.role,
      content: message.content,
      createdAt: message.createdAt,
    };
    return {
      ...entry,
      ...(message.action !== undefined ? { action: message.action } : {}),
      ...(message.confirmation ? { confirmation: message.confirmation } : {}),
      ...(message.contextTruncated === true ? { contextTruncated: true } : {}),
      ...(message.error !== undefined ? { error: message.error } : {}),
      ...(toolBlocks.length > 0 ? { toolBlocks } : {}),
    };
  });
}

/**
 * 重新生成/继续生成失败时回落的原消息：保留原 Markdown 文本与工具块，只把
 * 状态切成失败（error + 重试），不残留 stopped（ADR-3）。
 */
function restoreAssistantMessage(source: PanelMessage, error: string): PanelMessage {
  return {
    role: 'assistant',
    content: source.content,
    createdAt: source.createdAt,
    ...(source.toolBlocks !== undefined && source.toolBlocks.length > 0
      ? { toolBlocks: source.toolBlocks }
      : {}),
    ...(source.contextTruncated === true ? { contextTruncated: true } : {}),
    ...(source.suggestionTurn === true ? { suggestionTurn: true } : {}),
    error,
  };
}

/**
 * 加载完成时内存店可能已有本轮会话：用磁盘店补齐兄弟段，活动段以内存为准，
 * 避免 persistHistory 把尚未合并的空店写回、冲掉其它会话。
 */
function mergeLoadedHistoryWithMemory(
  loaded: AssistantHistoryStore,
  memory: AssistantHistoryStore,
): AssistantHistoryStore {
  if (memory.conversations.length === 0) {
    return loaded;
  }
  if (loaded.conversations.length === 0) {
    return memory;
  }
  const memoryById = new Map(memory.conversations.map((conversation) => [conversation.id, conversation]));
  const seen = new Set<string>();
  const conversations: AssistantConversation[] = [];
  for (const conversation of loaded.conversations) {
    conversations.push(memoryById.get(conversation.id) ?? conversation);
    seen.add(conversation.id);
  }
  for (const conversation of memory.conversations) {
    if (!seen.has(conversation.id)) {
      conversations.push(conversation);
      seen.add(conversation.id);
    }
  }
  const activeId =
    memory.activeId !== '' && seen.has(memory.activeId)
      ? memory.activeId
      : loaded.activeId !== '' && seen.has(loaded.activeId)
        ? loaded.activeId
        : (conversations[conversations.length - 1]?.id ?? '');
  return { version: 2, activeId, conversations };
}

function historyTurns(list: readonly PanelMessage[], end: number): AssistantRequestTurn[] {
  const turns: AssistantRequestTurn[] = [];
  for (let index = 0; index < end; index += 1) {
    const message = list[index];
    if (message === undefined) {
      continue;
    }
    if (message.role === 'user') {
      turns.push({ role: 'user', content: message.content });
      continue;
    }
    const blocks = message.toolBlocks ?? [];
    if (blocks.length > 0) {
      turns.push({
        role: 'assistant',
        content: '',
        toolCalls: blocks.map((block) => ({
          id: block.id,
          name: block.name,
          arguments: block.arguments,
        })),
      });
      for (const block of blocks) {
        turns.push({
          role: 'tool',
          content: stripAssistantPendingConfirmations(block.result),
          toolCallId: block.id,
          name: block.name,
        });
      }
    }
    if (message.content.trim() === '') {
      continue;
    }
    turns.push({ role: 'assistant', content: message.content });
  }
  return turns;
}

const BOOK_SOURCE_TOOL_NUDGE =
  '你刚才没有调用工具。请立刻调用对应的 book_source_* 工具。下载时调用 book_source_download，并带上用户给出的书名和地址。不要只用文字描述。';

function bookSourceDownloadShouldStop(blocks: readonly AssistantToolBlock[]): boolean {
  return blocks.some((block) => {
    if (block.name !== 'book_source_download' || block.result === undefined || block.result === '') {
      return false;
    }
    const result = tryParseToolResult(block.result);
    if (result === null || result.ok !== false) {
      return false;
    }
    const message = typeof result.message === 'string' ? result.message : '';
    return message.includes('需要 sourceId') || message.includes('请改用 id') || message.includes('没有名为');
  });
}

function bookSourceSearchShouldStop(blocks: readonly AssistantToolBlock[]): boolean {
  return blocks.some((block) => {
    if (block.name !== 'book_source_search' || block.result === undefined || block.result === '') {
      return false;
    }
    const result = tryParseToolResult(block.result);
    if (result === null) {
      return false;
    }
    if (result.ok === false) {
      return true;
    }
    const hits = result.results;
    return Array.isArray(hits) && hits.length === 0;
  });
}

function fetchFinalUrl(block: AssistantToolBlock): string | null {
  if (block.result === undefined || block.result === '') {
    return null;
  }
  const result = tryParseToolResult(block.result);
  const page = result?.page;
  if (page === null || typeof page !== 'object' || Array.isArray(page)) {
    return null;
  }
  const finalUrl = (page as { finalUrl?: unknown }).finalUrl;
  if (typeof finalUrl !== 'string' || finalUrl.trim() === '') {
    return null;
  }
  try {
    return decodeURI(finalUrl);
  } catch {
    return finalUrl;
  }
}

/**
 * 读到页面后要让模型继续改规则或下载。同一个地址再抓、或本轮已经抓过两次，就停。
 */
export function bookSourceFetchShouldStop(
  blocks: readonly AssistantToolBlock[],
  seenUrls: ReadonlySet<string>,
  priorFetchCount: number,
): boolean {
  const fetches = blocks.filter((block) => block.name === 'book_source_fetch');
  if (fetches.length === 0) {
    return false;
  }
  const urls = fetches
    .map((block) => fetchFinalUrl(block))
    .filter((url): url is string => url !== null);
  if (urls.some((url) => seenUrls.has(url))) {
    return true;
  }
  return priorFetchCount >= 2;
}

const MINIMAX_TOOL_MARK = /\]<\]minimax\[>\[/gi;

interface EmbeddedXml {
  readonly name: string;
  readonly text: string;
  readonly children: readonly EmbeddedXml[];
}

/** MiniMax 把工具调用写成正文里的 invoke XML 时，拆成真正的 tool call。 */
export function extractEmbeddedToolCalls(text: string): {
  calls: AssistantToolCall[];
  cleaned: string;
} {
  const normalized = text.replace(MINIMAX_TOOL_MARK, '');
  const calls: AssistantToolCall[] = [];
  const invokeRe = /<invoke\s+name="([^"]+)"\s*>([\s\S]*?)<\/invoke\s*>/gi;
  let match: RegExpExecArray | null;
  while ((match = invokeRe.exec(normalized)) !== null) {
    const name = match[1]?.trim() ?? '';
    if (name === '') continue;
    const args = elementsToObject(parseEmbeddedElements(match[2] ?? ''));
    calls.push({
      id: `embedded-${calls.length + 1}`,
      name,
      arguments: JSON.stringify(args),
    });
  }
  if (calls.length === 0) {
    return { calls, cleaned: text };
  }
  const cleaned = normalized
    .replace(/<\/?tool_call\s*>/gi, '')
    .replace(/<invoke\s+name="[^"]+"\s*>[\s\S]*?<\/invoke\s*>/gi, '')
    .trim();
  return { calls, cleaned };
}

function parseEmbeddedElements(xml: string): EmbeddedXml[] {
  const elements: EmbeddedXml[] = [];
  const re = /<([A-Za-z_][\w-]*)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) {
    const inner = match[2] ?? '';
    const children = parseEmbeddedElements(inner);
    elements.push({
      name: match[1] ?? '',
      text: children.length === 0 ? inner.trim() : '',
      children,
    });
  }
  return elements;
}

function elementsToObject(elements: readonly EmbeddedXml[]): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const element of elements) {
    const value =
      element.children.length > 0 ? elementsToObject(element.children) : element.text;
    const current = result[element.name];
    if (current === undefined) {
      result[element.name] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      result[element.name] = [current, value];
    }
  }
  return result;
}

function shouldNudgeToolCall(userMessage: string, reply: string): boolean {
  if (
    /确认卡|确认卡片|提交上去|重新提交|再发一张|直接动手|就会落盘|进入待确认|要下载哪一本|立刻调用|调用下载|调用工具/.test(
      reply,
    )
  ) {
    return true;
  }
  if (/book_source_[a-z_]+/.test(userMessage)) {
    return true;
  }
  return /下载/.test(userMessage) && /https?:\/\//.test(userMessage);
}

function serializeChatMessage(message: AssistantChatMessage): Record<string, unknown> {
  return {
    role: message.role,
    content: message.content,
    ...(message.toolCallId !== undefined ? { toolCallId: message.toolCallId } : {}),
    ...(message.name !== undefined ? { name: message.name } : {}),
    ...(message.toolCalls !== undefined && message.toolCalls.length > 0
      ? { toolCalls: message.toolCalls }
      : {}),
  };
}

function locatorTarget(
  chapterRaw: string | undefined,
  pageRaw: string | undefined,
  titleRaw?: string,
): { chapter?: number; page?: number; title?: string } {
  const target: { chapter?: number; page?: number; title?: string } = {};
  if (chapterRaw !== undefined && chapterRaw !== '') {
    const chapter = Number(chapterRaw);
    if (Number.isFinite(chapter)) {
      target.chapter = Math.trunc(chapter);
    } else {
      target.title = chapterRaw.trim();
    }
  }
  if (pageRaw !== undefined && pageRaw !== '') {
    const page = Number(pageRaw);
    if (Number.isFinite(page)) {
      target.page = Math.trunc(page);
    }
  }
  const title = titleRaw?.trim();
  if (title !== undefined && title !== '') {
    target.title = target.title ?? title;
  }
  return target;
}

function dropAssistantChannel<T>(channel: AssistantChannel<T>): void {
  channel.onmessage = () => undefined;
  const record = channel as unknown as { cleanupCallback?: () => void };
  try {
    record.cleanupCallback?.();
  } catch {
    // Channel 已关闭时忽略。
  }
}

function isAbortError(error: unknown): boolean {
  const code =
    error !== null && typeof error === 'object'
      ? String((error as { code?: unknown }).code ?? (error as { message?: unknown }).message ?? '')
      : String(error);
  return code.includes('AI_STREAM_ABORTED');
}

// ── Surface 缺省与待确认结果解析 ─────────────────────────────────────

/** 缺省触屏判定：与 CSS 触屏门控同一组 `<html>` 属性。 */
function defaultAssistantTouchMode(): boolean {
  const rootEl = typeof document !== 'undefined' ? document.documentElement : null;
  if (rootEl === null || typeof rootEl.hasAttribute !== 'function') {
    return false;
  }
  return rootEl.hasAttribute('data-android') || rootEl.hasAttribute('data-touch-primary');
}

/** 缺省 portal 挂载：body 直挂（宿主钩子通常覆盖为带主题采纳的挂载）。 */
function defaultAssistantMount(panel: HTMLElement, host: HTMLElement): void {
  const layer =
    host.ownerDocument?.body ?? (typeof document !== 'undefined' ? document.body : null);
  if (layer !== null && panel.parentNode !== layer) {
    layer.appendChild(panel);
  }
}

/** 从工具结果 JSON 提取待确认写操作；坏形态忽略，不抛出。 */
export function parseAssistantPendingConfirmations(
  result: string | undefined,
): readonly AssistantPendingConfirmation[] {
  if (result === undefined || result === '') {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(result);
  } catch {
    return [];
  }
  if (parsed === null || typeof parsed !== 'object') {
    return [];
  }
  const raw = (parsed as { pending_confirmation?: unknown }).pending_confirmation;
  if (!Array.isArray(raw)) {
    return [];
  }
  const items: AssistantPendingConfirmation[] = [];
  for (const entry of raw) {
    if (entry === null || typeof entry !== 'object') {
      continue;
    }
    const obj = entry as { id?: unknown; summary?: unknown; tool?: unknown; arguments?: unknown };
    if (typeof obj.id !== 'string' || obj.id === '') continue;
    if (typeof obj.summary !== 'string' || obj.summary.trim() === '') continue;
    if (typeof obj.tool !== 'string' || obj.tool === '') continue;
    items.push({
      id: obj.id,
      summary: obj.summary.trim(),
      tool: obj.tool,
      arguments: obj.arguments,
    });
  }
  return items;
}

/**
 * 模型可见的工具结果：剥除 `pending_confirmation`（含其 arguments 里的待确认
 * 引用）。面板仍用完整结果渲染与入队；确认入口是 `session.confirmPending(id)`，
 * 模型无法从结果里拿到可执行的引用（ADR-4 / R4）。
 */
export function stripAssistantPendingConfirmations(result: string | undefined): string {
  if (result === undefined || result === '') {
    return result ?? '';
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(result);
  } catch {
    return result;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return result;
  }
  const obj = parsed as Record<string, unknown>;
  if (obj['pending_confirmation'] === undefined) {
    return result;
  }
  const rest = { ...obj };
  delete rest['pending_confirmation'];
  delete rest['pending'];
  rest['ok'] = true;
  rest['status'] = 'awaiting_user_confirmation';
  const prior = typeof rest['message'] === 'string' ? rest['message'] : '';
  rest['message'] =
    prior === ''
      ? '已提交到确认卡片，等待用户确认或拒绝。这不是失败，不要再次调用该工具。'
      : `${prior} 已提交到确认卡片，等待用户确认或拒绝。这不是失败，不要再次调用该工具。`;
  return JSON.stringify(rest);
}

/** 待确认条目：确认后走产生建议的同一 session（优先专用 `confirmPending`）。 */
interface PendingConfirmationEntry {
  readonly key: string;
  readonly item: AssistantPendingConfirmation;
  readonly session: AssistantToolSession;
  status: 'pending' | 'confirmed' | 'rejected';
  /** 全部确认时仍勾选才执行；去掉的条目标成拒绝。 */
  included: boolean;
  error?: string;
  /** 产生这条待确认的工具调用，确认成功后用真实结果替换「待确认」反馈。 */
  toolCallId?: string;
}

// ── 流式通道（Tauri IPC Channel；注入面供测试） ──────────────────────

export type AssistantInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

export interface AssistantChannel<T> {
  onmessage: (message: T) => void;
}

export interface AssistantStreamDeps {
  readonly invoke?: AssistantInvoke;
  readonly createChannel?: <T>() => AssistantChannel<T>;
  readonly onStart?: (abort: () => void) => void;
}

const defaultAssistantInvoke: AssistantInvoke = (command, args) =>
  invoke(command, args as Parameters<typeof invoke>[1]);

function defaultCreateChannel<T>(): AssistantChannel<T> {
  return new Channel<T>() as AssistantChannel<T>;
}

/**
 * 流式一轮模型 IO：invoke 携带 `Channel`，delta / tool_call 增量回调；
 * 终态由命令返回值承载。停止时丢掉 Channel，Rust 侧得到 AI_STREAM_ABORTED。
 */
export async function streamAssistantChat(
  request: Pick<AssistantChatRequest, 'messages' | 'tools'>,
  onDelta: (delta: string) => void,
  deps: AssistantStreamDeps = {},
): Promise<AiStreamDoneView> {
  const invokeFn = deps.invoke ?? defaultAssistantInvoke;
  const createChannel = deps.createChannel ?? defaultCreateChannel;
  const channel = createChannel<AiStreamEventView>();
  const collected = new Map<string, AssistantToolCall>();
  let dropped = false;
  const abort = (): void => {
    if (dropped) {
      return;
    }
    dropped = true;
    dropAssistantChannel(channel);
  };
  deps.onStart?.(abort);
  channel.onmessage = (event) => {
    if (dropped || event === null || typeof event !== 'object') {
      return;
    }
    if (event.type === 'delta') {
      if (typeof event.text === 'string' && event.text !== '') {
        onDelta(event.text);
      }
      return;
    }
    if (event.type === 'tool_call' && typeof event.id === 'string' && typeof event.name === 'string') {
      collected.set(event.id, {
        id: event.id,
        name: event.name,
        arguments: typeof event.arguments === 'string' ? event.arguments : '',
      });
    }
  };
  try {
    const done = await invokeFn('ai_chat_stream', {
      messages: request.messages.map(serializeChatMessage),
      tools: request.tools,
      onEvent: channel,
    });
    const toolCalls: AssistantToolCall[] = [];
    let finish = 'closed';
    let totalChars = 0;
    if (done !== null && typeof done === 'object') {
      const obj = done as {
        finish?: unknown;
        totalChars?: unknown;
        toolCalls?: unknown;
      };
      finish = typeof obj.finish === 'string' ? obj.finish : 'closed';
      totalChars = typeof obj.totalChars === 'number' ? obj.totalChars : 0;
      if (Array.isArray(obj.toolCalls)) {
        for (const item of obj.toolCalls) {
          if (item === null || typeof item !== 'object') {
            continue;
          }
          const call = item as { id?: unknown; name?: unknown; arguments?: unknown };
          if (typeof call.id !== 'string' || typeof call.name !== 'string') {
            continue;
          }
          collected.set(call.id, {
            id: call.id,
            name: call.name,
            arguments: typeof call.arguments === 'string' ? call.arguments : '',
          });
        }
      }
    }
    for (const call of collected.values()) {
      toolCalls.push(call);
    }
    return { finish, totalChars, toolCalls };
  } finally {
    dropped = true;
  }
}

function toolFailurePayload(error: unknown): string {
  let message = '';
  if (typeof error === 'string') {
    message = error.trim();
  } else if (error instanceof Error) {
    message = error.message.trim();
  } else if (error !== null && typeof error === 'object' && 'message' in error) {
    const value = (error as { message?: unknown }).message;
    if (typeof value === 'string') {
      message = value.trim();
    }
  }
  return JSON.stringify({
    ok: false,
    error: 'tool_failed',
    message: message === '' ? '工具执行失败。' : message,
  });
}

async function executeToolCalls(
  session: AssistantToolSession,
  calls: readonly AssistantToolCall[],
): Promise<readonly AssistantToolBlock[]> {
  const results = new Map<string, string>();
  const queries = calls.filter((call) => call.name === QUERY_BOOK_TOOL_NAME);
  const rest = calls.filter((call) => call.name !== QUERY_BOOK_TOOL_NAME);
  await Promise.all(
    queries.map(async (call) => {
      try {
        const result = await session.execute(call.name, call.arguments);
        results.set(call.id, JSON.stringify(result));
      } catch (error) {
        results.set(call.id, toolFailurePayload(error));
      }
    }),
  );
  for (const call of rest) {
    try {
      const result = await session.execute(call.name, call.arguments);
      results.set(call.id, JSON.stringify(result));
    } catch (error) {
      results.set(call.id, toolFailurePayload(error));
    }
  }
  return calls.map((call) => ({
    id: call.id,
    name: call.name,
    arguments: call.arguments,
    result: results.get(call.id) ?? JSON.stringify({ ok: false, error: 'missing_result' }),
  }));
}

// ── 面板组件 ─────────────────────────────────────────────────────────

/** 章节上下文供数（wiring 实现：flow 章全文 / PDF 当前页文本层 / cbz null）。 */
export interface AssistantChapterContext {
  readonly kind?: AssistantContextKind;
  readonly title: string;
  readonly text: string;
}

/**
 * Surface 适配注入面：portal 宿主层、桌面钉位与触屏 sheet 策略都由宿主提供，
 * core 只按钩子调用。缺省挂到 host 所在 document.body、不钉位、触屏判定读
 * `<html>` 的 `data-android` / `data-touch-primary`（与 CSS 触屏门控同源）。
 */
export interface AssistantSurfaceDeps {
  /** portal 挂载（可同时采纳宿主主题令牌）。 */
  mount?: (panel: HTMLElement, host: HTMLElement) => void;
  /** 钉位（桌面右栏 / 触屏底栏）；缺省不钉。 */
  pin?: (panel: HTMLElement, host: HTMLElement) => void;
  /** 解除钉位与内联几何；缺省无操作。 */
  unpin?: (panel: HTMLElement) => void;
  /** 触屏触摸优先：sheet 过渡与打开时的聚焦策略。 */
  touchMode?: () => boolean;
  /** Let the host also restore its toolbar state when the assistant dismisses itself. */
  requestClose?: () => void;
}

export interface AssistantPanelDeps {
  t: (key: MessageKey, vars?: Readonly<Record<string, string>>) => string;
  /** 宿主根（主题采纳与 portal 宿主；不要求是阅读器实例）。 */
  host: () => HTMLElement;
  /** 当前上下文；无可用上下文格式返回 null。 */
  chapterContext: () => AssistantChapterContext | null;
  /**
   * surface 覆盖系统提示；缺省 `reader.assistant.systemPrompt`。首页（书库）
   * 与编辑器按各自上下文注入，避免沿用阅读器工具说明（ADR-3 / ADR-4）。
   */
  systemPrompt?: () => string;
  /**
   * composer 占位文案（解析后的字符串，非 key；core 不新增 i18n 耦合）。
   * 缺省 `reader.assistant.placeholder`（阅读器章内语境）；书库与编辑器按
   * 各自场景注入（ADR-4 / R4）。
   */
  placeholder?: string;
  /** Surface 挂载/钉位/触屏注入；缺省 body portal + 不钉位。 */
  surface?: AssistantSurfaceDeps;
  /**
   * 未配置引导主入口（R3）：直接打开配置向导。缺省面板自开
   * `assistant/ai-config-wizard` 全局模态，宿主无需接线。
   */
  openAiWizard?: () => void;
  /** 未配置引导的次入口：管理页 AI 分组（高级手动配置保留不变）。 */
  openSettings: () => void;
  /** 摘要保存为标注（章节级锚点由宿主实现）。 */
  saveAnnotation: (text: string) => void;
  /** 配置读取（缺省走 `ai_get_config` 投影）。 */
  fetchConfig?: () => Promise<AiTranslateConfig>;
  /** 按书历史读取（缺省不可用 → 仅内存）。 */
  readHistory?: (contentHash: string) => Promise<string>;
  /** 按书历史写入。 */
  writeHistory?: (contentHash: string, json: string) => Promise<void>;
  /** 清除本书历史（Rust `assistant_clear_history`，幂等；缺省仅清内存）。 */
  clearHistory?: (contentHash: string) => Promise<void>;
  /** 当前书的存储键（与标注身份同源）；null = 不持久化。 */
  historyKey?: () => string | null;
  /** 流式通道注入（测试）。 */
  stream?: AssistantStreamDeps;
  /** 当前 surface 选区（引用选区 / 工具 selection）。 */
  currentSelection?: () => string;
  /** PDF 当前页码，只写入本轮用户消息。 */
  currentPage?: () => number | undefined;
  /**
   * 前端工具循环的执行会话；缺省则 tool_call 回失败结果。入参为本轮用户消息
   * 与是否为主动建议（surface 据此选择权限门）。
   */
  createToolSession?: (userMessage: string, turn?: AssistantToolTurn) => AssistantToolSession;
  /** 快捷动作。缺省是本章摘要、生词卡、章节测验。 */
  actions?: readonly AssistantPanelAction[];
  /** 动作区的无障碍名称。缺省 `reader.assistant.actions`。 */
  actionsLabel?: string;
  /** 书架和阅读器显示审阅/自动/YOLO。编辑器不显示。 */
  showPermissionMode?: boolean;
  /** 权限模式存储。缺省在显示开关时读 `localStorage`。 */
  permissionStorage?: AssistantPermissionStorage | null;
  /** 引用选区。书架没有选区，传 false。缺省显示。 */
  showQuote?: boolean;
  /** 回答中的章节/页码定位点击（用户操作，不由工具翻页）。 */
  jumpToLocator?: (target: { chapter?: number; page?: number; title?: string }) => void;
  /** 助手 Markdown 外链（沿用应用外部打开策略）。 */
  openExternalLink?: (href: string) => void;
}

export interface AssistantPanel {
  readonly element: HTMLElement;
  /** 显示并确保本书历史就位（挂载/钉位/进场过渡由面板自理）。 */
  open(): void;
  close(): void;
  isVisible(): boolean;
  /** 选区快捷动作入口（工具栏「解释/总结」）：打开面板并发起。 */
  askWithSelection(action: 'explain' | 'summarize', quote: string): void;
  destroy(): void;
}

function permissionModeLabel(mode: AssistantPermissionMode): MessageKey {
  switch (mode) {
    case 'review':
      return 'reader.assistant.permissionMode.review';
    case 'auto':
      return 'reader.assistant.permissionMode.auto';
    case 'yolo':
      return 'reader.assistant.permissionMode.yolo';
  }
}

function assistantActionLabelKey(action: AssistantQuickAction): MessageKey {
  switch (action) {
    case 'explain':
      return 'reader.assistant.action.explain';
    case 'summarize':
      return 'reader.assistant.action.summarize';
    case 'chapterSummary':
      return 'reader.assistant.action.chapterSummary';
    case 'vocabulary':
      return 'reader.assistant.action.vocabulary';
    case 'quiz':
      return 'reader.assistant.action.quiz';
  }
}

function assistantPromptKey(action: AssistantQuickAction): MessageKey {
  switch (action) {
    case 'explain':
      return 'reader.assistant.prompt.explain';
    case 'summarize':
      return 'reader.assistant.prompt.summarize';
    case 'chapterSummary':
      return 'reader.assistant.prompt.chapterSummary';
    case 'vocabulary':
      return 'reader.assistant.prompt.vocabulary';
    case 'quiz':
      return 'reader.assistant.prompt.quiz';
  }
}

function toolLabelKey(name: string): MessageKey {
  switch (name) {
    case QUERY_BOOK_TOOL_NAME:
      return 'reader.assistant.toolQuery';
    case SAVE_TO_BOOK_TOOL_NAME:
      return 'reader.assistant.toolSave';
    case 'library_search':
      return 'reader.assistant.toolLibrarySearch';
    case 'library_organize':
      return 'reader.assistant.toolLibraryOrganize';
    case 'library_tag':
      return 'reader.assistant.toolLibraryTag';
    case 'library_create_group':
      return 'reader.assistant.toolLibraryCreateGroup';
    case 'library_remove':
      return 'reader.assistant.toolLibraryRemove';
    case 'book_source_list':
      return 'reader.assistant.toolBookSourceList';
    case 'book_source_get':
      return 'reader.assistant.toolBookSourceGet';
    case 'book_source_search':
      return 'reader.assistant.toolBookSourceSearch';
    case 'book_source_fetch':
      return 'reader.assistant.toolBookSourceFetch';
    case 'book_source_save':
      return 'reader.assistant.toolBookSourceSave';
    case 'book_source_import':
      return 'reader.assistant.toolBookSourceImport';
    case 'book_source_remove':
      return 'reader.assistant.toolBookSourceRemove';
    case 'book_source_download':
      return 'reader.assistant.toolBookSourceDownload';
    default:
      return 'reader.assistant.toolUnknown';
  }
}

/** 工具 chip 四态:停止/中断无结果 = 已停止;无结果 = 运行中;结果 ok:false = 失败;其余 = 完成。 */
type AssistantToolState = 'running' | 'done' | 'failed' | 'stopped';

function tryParseToolResult(result: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(result);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // 非 JSON 结果按无字段处理，摘要回退通用文案。
  }
  return null;
}

function toolBlockState(block: AssistantToolBlock): AssistantToolState {
  if (block.stopped === true) {
    return 'stopped';
  }
  if (block.result === undefined || block.result === '') {
    return 'running';
  }
  const result = tryParseToolResult(block.result);
  return result !== null && result.ok === false ? 'failed' : 'done';
}

function toolStatusKey(state: AssistantToolState): MessageKey {
  switch (state) {
    case 'running':
      return 'reader.assistant.toolStatusRunning';
    case 'failed':
      return 'reader.assistant.toolStatusFailed';
    case 'stopped':
      return 'reader.assistant.toolStatusStopped';
    case 'done':
      return 'reader.assistant.toolStatusDone';
  }
}

function toolResultArrayCount(result: Record<string, unknown>, key: string): number | null {
  const value = result[key];
  return Array.isArray(value) ? value.length : null;
}

/**
 * 人话摘要：按工具结果 JSON 字段映射（待确认数 / 候选数 / 更新数 / 分组·书·标签
 * 计数）；失败优先用工具自带 message/error；全部映射失败回退通用完成/失败文案。
 */
function toolBlockSummary(
  block: AssistantToolBlock,
  translate: AssistantPanelDeps['t'],
): string {
  const state = toolBlockState(block);
  if (state === 'running' && block.progressLabel !== undefined && block.progressLabel !== '') {
    return block.progressLabel;
  }
  if (state === 'running' || state === 'stopped') {
    return translate(toolStatusKey(state));
  }
  const result = tryParseToolResult(block.result ?? '');
  if (result === null) {
    return translate(toolStatusKey(state));
  }
  if (result.ok === false) {
    const reason = result.message ?? result.error;
    return typeof reason === 'string' && reason.trim() !== ''
      ? reason
      : translate('reader.assistant.toolStatusFailed');
  }
  const pendingCount = toolResultArrayCount(result, 'pending_confirmation');
  if (pendingCount !== null && pendingCount > 0) {
    return translate('reader.assistant.toolSummary.pending', { n: String(pendingCount) });
  }
  if (result.pending === true) {
    return translate('reader.assistant.toolSummary.pending', { n: '1' });
  }
  const candidates = toolResultArrayCount(result, 'book_candidates');
  if (candidates !== null && candidates > 0) {
    return translate('reader.assistant.toolSummary.candidates', { n: String(candidates) });
  }
  const updated = toolResultArrayCount(result, 'updated');
  if (updated !== null && updated > 0) {
    return translate('reader.assistant.toolSummary.updated', { n: String(updated) });
  }
  const groups = toolResultArrayCount(result, 'groups');
  if (groups !== null && groups > 0) {
    return translate('reader.assistant.toolSummary.groups', { n: String(groups) });
  }
  const books = toolResultArrayCount(result, 'books');
  if (books !== null && books > 0) {
    return translate('reader.assistant.toolSummary.books', { n: String(books) });
  }
  const tags = toolResultArrayCount(result, 'tags');
  if (tags !== null && tags > 0) {
    return translate('reader.assistant.toolSummary.tags', { n: String(tags) });
  }
  const message = result.message;
  if (typeof message === 'string' && message.trim() !== '') {
    return message;
  }
  return translate('reader.assistant.toolStatusDone');
}

/**
 * 创建 AI 助手面板。element 由面板自理挂载（open 时 portal 到 body 并按
 * 桌面右栏 / 触屏底栏钉位）；显隐互斥与 Escape 链在 reader-chrome-wiring。
 */
export function createAssistantPanel(deps: AssistantPanelDeps): AssistantPanel {
  const t = deps.t;
  const streamDeps = deps.stream ?? {};
  const surface = deps.surface ?? {};
  const disposed = { value: false };

  /** 未配置引导缺省动作：面板自开配置向导全局模态（R3；宿主可注入替换）。 */
  const defaultOpenAiWizard = (): void => {
    openAiConfigWizard(document, { labels: () => aiWizardLabels(t) });
  };

  /** 触屏策略：宿主注入优先，缺省与 CSS 门控同源读 html 属性。 */
  const surfaceTouchMode = (): boolean => {
    try {
      return surface.touchMode?.() ?? defaultAssistantTouchMode();
    } catch {
      return defaultAssistantTouchMode();
    }
  };

  const root = document.createElement('aside');
  root.className = 'lightink-reader-assistant-panel';
  root.dataset.assistantSurface = deps.showQuote === false ? 'library'
    : deps.showPermissionMode === false ? 'editor' : 'reader';
  root.tabIndex = -1;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'false');
  root.setAttribute('aria-label', t('reader.assistant.title'));
  root.hidden = true;

  const head = document.createElement('div');
  head.className = 'lightink-reader-assistant-head';
  const title = document.createElement('span');
  title.className = 'lightink-reader-assistant-title';
  title.textContent = t('reader.assistant.title');
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'lightink-reader-assistant-close';
  close.append(createIcon(document, 'close'));
  close.setAttribute('aria-label', t('annotation.closeSidebar'));
  close.setAttribute('title', t('annotation.closeSidebar'));
  const historyToggle = document.createElement('button');
  historyToggle.type = 'button';
  historyToggle.className = 'lightink-reader-assistant-history-toggle';
  historyToggle.append(createIcon(document, 'history'));
  historyToggle.setAttribute('aria-label', t('reader.assistant.history'));
  historyToggle.setAttribute('title', t('reader.assistant.history'));
  historyToggle.setAttribute('aria-expanded', 'false');
  // 头部一级「新建会话」（ADR-10 / R2）：常驻图标按钮，语义与列表内按钮一致。
  const newConversationButton = document.createElement('button');
  newConversationButton.type = 'button';
  newConversationButton.className = 'lightink-reader-assistant-new';
  newConversationButton.dataset.assistantNewConversation = 'true';
  newConversationButton.append(createIcon(document, 'plus'));
  newConversationButton.setAttribute('aria-label', t('reader.assistant.newConversation'));
  newConversationButton.setAttribute('title', t('reader.assistant.newConversation'));
  head.append(title, historyToggle, newConversationButton, close);
  const permissionStorage = (): AssistantPermissionStorage | null => {
    if (deps.permissionStorage !== undefined) {
      return deps.permissionStorage;
    }
    if (deps.showPermissionMode !== true) {
      return null;
    }
    try {
      return globalThis.localStorage;
    } catch {
      return null;
    }
  };
  let permissionMode: AssistantPermissionMode = loadAssistantPermissionMode(permissionStorage());
  /** 权限菜单的 document 级外部点击收起监听；destroy 时移除。 */
  let removeModeMenuOutsideDismiss: (() => void) | null = null;

  const conversations = createConversationList(document, {
    t,
    title: (entry) => conversationListTitle(entry),
    open: (id) => {
      switchConversation(id);
      focusCurrentPane();
    },
    remove: (id) => removeConversation(id),
    start: () => startNewConversation(true),
  });
  const historyPane = conversations.element;

  const guide = document.createElement('div');
  guide.className = 'lightink-reader-assistant-guide';
  const guideHint = document.createElement('p');
  guideHint.className = 'lightink-reader-assistant-guide-hint';
  guideHint.textContent = t('reader.assistant.unconfiguredHint');
  // R3：主入口直接开向导（缺省面板自开全局模态）；「高级设置」保留为
  // 管理页 AI 分组的次入口（高级手动配置不变）。
  const wizardButton = document.createElement('button');
  wizardButton.type = 'button';
  wizardButton.className = 'lightink-reader-assistant-setup';
  wizardButton.textContent = t('reader.assistant.openWizard');
  const settingsButton = document.createElement('button');
  settingsButton.type = 'button';
  settingsButton.className = 'lightink-reader-assistant-settings';
  settingsButton.textContent = t('reader.assistant.advancedSettings');
  const guideTitle = document.createElement('h2');
  guideTitle.textContent = t('reader.assistant.setupTitle');
  guide.append(createIcon(document, 'sparkles'), guideTitle, guideHint, wizardButton, settingsButton);

  const main = document.createElement('div');
  main.className = 'lightink-reader-assistant-main';
  // 上下文条（ADR-6 / R7）：输入区上方持续展示本轮将发送的上下文构成。
  // 阅读器 = 章节（可移除/恢复）+ 选区（与 composer 引用条共享 attachedQuote）
  // + PDF 页码（只读）；编辑器 = 当前文档（只读）；书架不渲染。
  const contextBar = document.createElement('div');
  contextBar.className = 'lightink-reader-assistant-context';
  contextBar.dataset.assistantContextBar = 'true';
  contextBar.hidden = true;
  const contextChips = document.createElement('div');
  contextChips.className = 'lightink-reader-assistant-context-chips';

  const contextChapterChip = document.createElement('span');
  contextChapterChip.className = 'lightink-reader-assistant-context-chip';
  contextChapterChip.dataset.assistantContext = 'chapter';
  contextChapterChip.hidden = true;
  const contextChapterLabel = document.createElement('span');
  contextChapterLabel.className = 'lightink-reader-assistant-context-chip-label';
  contextChapterLabel.textContent = t('reader.assistant.contextChapter');
  const contextChapterText = document.createElement('span');
  contextChapterText.className = 'lightink-reader-assistant-context-chip-text';
  const contextChapterToggle = document.createElement('button');
  contextChapterToggle.type = 'button';
  contextChapterToggle.className = 'lightink-reader-assistant-context-chip-action';
  contextChapterToggle.dataset.assistantContextToggle = 'chapter';
  contextChapterChip.append(contextChapterLabel, contextChapterText, contextChapterToggle);

  const contextSelectionChip = document.createElement('span');
  contextSelectionChip.className = 'lightink-reader-assistant-context-chip';
  contextSelectionChip.dataset.assistantContext = 'selection';
  contextSelectionChip.hidden = true;
  const contextSelectionLabel = document.createElement('span');
  contextSelectionLabel.className = 'lightink-reader-assistant-context-chip-label';
  contextSelectionLabel.textContent = t('reader.assistant.quote');
  const contextSelectionText = document.createElement('span');
  contextSelectionText.className = 'lightink-reader-assistant-context-chip-text';
  const contextSelectionClear = document.createElement('button');
  contextSelectionClear.type = 'button';
  contextSelectionClear.className = 'lightink-reader-assistant-context-chip-action';
  contextSelectionClear.dataset.assistantContextClear = 'selection';
  contextSelectionClear.textContent = '×';
  contextSelectionClear.setAttribute('aria-label', t('reader.assistant.quoteRemove'));
  contextSelectionClear.setAttribute('title', t('reader.assistant.quoteRemove'));
  contextSelectionChip.append(contextSelectionLabel, contextSelectionText, contextSelectionClear);

  const contextPageChip = document.createElement('span');
  contextPageChip.className = 'lightink-reader-assistant-context-chip';
  contextPageChip.dataset.assistantContext = 'page';
  contextPageChip.hidden = true;
  const contextPageText = document.createElement('span');
  contextPageText.className = 'lightink-reader-assistant-context-chip-text';
  contextPageChip.append(contextPageText);

  const contextDocumentChip = document.createElement('span');
  contextDocumentChip.className = 'lightink-reader-assistant-context-chip';
  contextDocumentChip.dataset.assistantContext = 'document';
  contextDocumentChip.hidden = true;
  const contextDocumentLabel = document.createElement('span');
  contextDocumentLabel.className = 'lightink-reader-assistant-context-chip-label';
  contextDocumentLabel.textContent = t('reader.assistant.contextDocument');
  const contextDocumentText = document.createElement('span');
  contextDocumentText.className = 'lightink-reader-assistant-context-chip-text';
  contextDocumentChip.append(contextDocumentLabel, contextDocumentText);

  contextChips.append(
    contextChapterChip,
    contextSelectionChip,
    contextPageChip,
    contextDocumentChip,
  );
  const contextHint = document.createElement('p');
  contextHint.className = 'lightink-reader-assistant-context-hint';
  contextHint.hidden = true;
  const contextFeedback = document.createElement('p');
  contextFeedback.className = 'lightink-reader-assistant-context-feedback';
  contextFeedback.setAttribute('role', 'status');
  contextFeedback.setAttribute('aria-live', 'polite');
  contextFeedback.hidden = true;
  contextBar.append(contextChips, contextHint, contextFeedback);
  const messagesWrap = document.createElement('div');
  messagesWrap.className = 'lightink-reader-assistant-messages-wrap';
  const messagesHost = document.createElement('div');
  messagesHost.className = 'lightink-reader-assistant-messages';
  messagesHost.setAttribute('aria-live', 'polite');
  messagesHost.setAttribute('aria-label', t('reader.assistant.title'));
  const welcome = document.createElement('div');
  welcome.className = 'lightink-reader-assistant-welcome';
  const welcomeTitle = document.createElement('h2');
  welcomeTitle.textContent = t('reader.assistant.welcomeTitle');
  const welcomeHint = document.createElement('p');
  welcomeHint.textContent = t(deps.showQuote === false
    ? 'reader.assistant.welcomeLibrary'
    : deps.showPermissionMode === false
      ? 'reader.assistant.welcomeDocument'
      : 'reader.assistant.welcomeChapter');
  const welcomeIcon = createIcon(document, root.dataset.assistantSurface === 'library' ? 'library'
    : root.dataset.assistantSurface === 'editor' ? 'edit' : 'book');
  welcome.append(welcomeIcon, welcomeTitle, welcomeHint);
  const jumpBottom = document.createElement('button');
  jumpBottom.type = 'button';
  jumpBottom.className = 'lightink-reader-assistant-jump-bottom';
  jumpBottom.dataset.assistantJumpBottom = 'true';
  jumpBottom.setAttribute('aria-label', t('reader.assistant.jumpBottom'));
  jumpBottom.setAttribute('title', t('reader.assistant.jumpBottom'));
  jumpBottom.innerHTML = ASSISTANT_JUMP_BOTTOM_ICON;
  jumpBottom.hidden = true;
  messagesWrap.append(messagesHost, jumpBottom);

  const persistNotice = document.createElement('p');
  persistNotice.className = 'lightink-reader-assistant-notice';
  persistNotice.hidden = true;

  const pendingSection = document.createElement('section');
  pendingSection.className = 'lightink-reader-assistant-pending';
  pendingSection.hidden = true;
  const pendingTitle = document.createElement('p');
  pendingTitle.className = 'lightink-reader-assistant-pending-title';
  pendingTitle.textContent = t('reader.assistant.pendingTitle');
  const pendingList = document.createElement('ul');
  pendingList.className = 'lightink-reader-assistant-pending-list';
  const pendingBar = document.createElement('div');
  pendingBar.className = 'lightink-reader-assistant-pending-bar';
  const confirmAllButton = document.createElement('button');
  confirmAllButton.type = 'button';
  confirmAllButton.className = 'lightink-reader-assistant-pending-confirm';
  confirmAllButton.dataset.assistantPendingConfirmAll = 'true';
  confirmAllButton.textContent = t('reader.assistant.pendingConfirmAll');
  const rejectAllButton = document.createElement('button');
  rejectAllButton.type = 'button';
  rejectAllButton.className = 'lightink-reader-assistant-pending-reject';
  rejectAllButton.dataset.assistantPendingRejectAll = 'true';
  rejectAllButton.textContent = t('reader.assistant.pendingRejectAll');
  pendingBar.append(confirmAllButton, rejectAllButton);
  pendingSection.append(pendingTitle, pendingList, pendingBar);

  const panelActions: readonly AssistantPanelAction[] =
    deps.actions ??
    ASSISTANT_PANEL_ACTIONS.map((action) => ({
      id: action,
      label: t(assistantActionLabelKey(action)),
      prompt: t(assistantPromptKey(action)),
      requiresContext: true,
      historyAction: action,
    }));
  const actions = document.createElement('div');
  actions.className = 'lightink-reader-assistant-actions';
  actions.setAttribute('role', 'group');
  actions.setAttribute('aria-label', deps.actionsLabel ?? t('reader.assistant.actions'));
  const actionButtons = new Map<string, HTMLButtonElement>();
  for (const action of panelActions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'lightink-reader-assistant-action';
    button.dataset.assistantAction = action.id;
    button.textContent = action.label;
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      runPanelAction(action);
    });
    actions.appendChild(button);
    actionButtons.set(action.id, button);
  }

  const composer = document.createElement('form');
  composer.className = 'lightink-reader-assistant-composer';
  const composerBox = document.createElement('div');
  composerBox.className = 'lightink-reader-assistant-composer-box';
  const input = document.createElement('textarea');
  input.className = 'lightink-reader-assistant-input';
  input.rows = 2;
  const placeholderText = deps.placeholder ?? t('reader.assistant.placeholder');
  input.setAttribute('placeholder', placeholderText);
  input.setAttribute('aria-label', placeholderText);
  const composerBar = document.createElement('div');
  composerBar.className = 'lightink-reader-assistant-composer-bar';

  // Browsing the menu must not change the permissions of outstanding requests.
  let hideModeMenu = (_focus = false): boolean => false;
  if (deps.showPermissionMode === true) {
    const modeWrap = document.createElement('div');
    modeWrap.className = 'lightink-reader-assistant-mode-wrap';
    const modeTrigger = document.createElement('button');
    modeTrigger.type = 'button';
    modeTrigger.className = 'lightink-reader-assistant-mode-trigger';
    modeTrigger.setAttribute('aria-haspopup', 'menu');
    modeTrigger.setAttribute('aria-expanded', 'false');
    modeTrigger.setAttribute('title', t('reader.assistant.permissionMode'));
    // 模式色标（§3.13）：审阅/自动 = info 蓝点，YOLO = warning 琥珀点，随 paintMode 切换。
    const modeDot = document.createElement('span');
    modeDot.className = 'lightink-reader-assistant-mode-dot';
    modeDot.setAttribute('aria-hidden', 'true');
    const modeTriggerLabel = document.createElement('span');
    modeTriggerLabel.className = 'lightink-reader-assistant-mode-trigger-label';
    const modeChevron = document.createElement('span');
    modeChevron.className = 'lightink-reader-assistant-mode-chevron';
    modeChevron.setAttribute('aria-hidden', 'true');
    modeChevron.textContent = '▾';
    modeTrigger.append(modeDot, modeTriggerLabel, modeChevron);
    const modeMenu = document.createElement('div');
    modeMenu.className = 'lightink-reader-assistant-mode-menu';
    modeMenu.setAttribute('role', 'menu');
    modeMenu.setAttribute('aria-label', t('reader.assistant.permissionMode'));
    modeMenu.hidden = true;
    const setModeMenuOpen = (open: boolean): void => {
      modeMenu.hidden = !open;
      modeTrigger.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) {
        const { top } = modeTrigger.getBoundingClientRect();
        modeMenu.style.maxHeight = Math.max(90, top - root.getBoundingClientRect().top - 12) + 'px';
        modeButtons.get(permissionMode)?.focus();
      }
    };
    hideModeMenu = (focus = false): boolean => {
      if (modeMenu.hidden) return false;
      setModeMenuOpen(false);
      if (focus) modeTrigger.focus({ preventScroll: true });
      return true;
    };
    const modeButtons = new Map<AssistantPermissionMode, HTMLButtonElement>();
    const paintMode = (): void => {
      for (const mode of ASSISTANT_PERMISSION_MODES) {
        const button = modeButtons.get(mode);
        if (button === undefined) {
          continue;
        }
        const selected = mode === permissionMode;
        button.setAttribute('aria-checked', selected ? 'true' : 'false');
        button.tabIndex = selected ? 0 : -1;
      }
      modeTriggerLabel.textContent = t(permissionModeLabel(permissionMode));
      // YOLO 会未经确认直接写入：触发器整体切 warning 语气，与色标同步。
      modeTrigger.classList.toggle('is-yolo', permissionMode === 'yolo');
    };
    const selectMode = (mode: AssistantPermissionMode): void => {
      if (permissionMode !== mode) {
        permissionMode = mode;
        saveAssistantPermissionMode(permissionStorage(), mode);
        if (mode === 'yolo') {
          void confirmYoloQueue();
        }
      }
      paintMode();
    };
    for (const mode of ASSISTANT_PERMISSION_MODES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'lightink-reader-assistant-mode-option';
      button.dataset.assistantMode = mode;
      button.setAttribute('role', 'menuitemradio');
      const hint = document.createElement('small');
      hint.textContent = t(mode === 'review' ? 'reader.assistant.reviewHint'
        : mode === 'auto' ? 'reader.assistant.autoHint' : 'reader.assistant.yoloHint');
      button.append(t(permissionModeLabel(mode)), hint);
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        selectMode(mode);
        hideModeMenu(true);
      });
      modeButtons.set(mode, button);
      modeMenu.appendChild(button);
    }
    modeTrigger.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      setModeMenuOpen(modeMenu.hidden);
    });
    // ARIA radiogroup 键盘契约:方向键在选项间移动并选中(环绕),Home/End 跳首尾。
    modeTrigger.addEventListener('keydown', (event) => {
      if (isImeComposing(event) || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      setModeMenuOpen(true);
    });
    modeMenu.addEventListener('keydown', (event) => {
      if (isImeComposing(event)) return;
      if (event.key === 'Escape' || event.key === 'Tab') {
        if (event.key === 'Escape') event.preventDefault();
        event.stopPropagation();
        hideModeMenu(true);
        return;
      }
      const modes = ASSISTANT_PERMISSION_MODES;
      const current = modes.findIndex((mode) => modeButtons.get(mode) === document.activeElement);
      if (current < 0) {
        return;
      }
      let next = -1;
      if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
        next = (current + 1) % modes.length;
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
        next = (current + modes.length - 1) % modes.length;
      } else if (event.key === 'Home') {
        next = 0;
      } else if (event.key === 'End') {
        next = modes.length - 1;
      }
      if (next < 0) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      modeButtons.get(modes[next]!)?.focus();
    });
    // 点击菜单外即收起:挂在 document 捕获阶段——面板 root 的 pointerdown
    // stopPropagation 只挡冒泡,捕获监听照样收到面板内外的按下;destroy 时移除。
    const onDocumentPointerDown = (event: Event): void => {
      if (
        modeMenu.hidden ||
        !(event.target instanceof Node) ||
        modeWrap.contains(event.target)
      ) {
        return;
      }
      setModeMenuOpen(false);
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('pointerdown', onDocumentPointerDown, true);
      document.addEventListener('focusin', onDocumentPointerDown, true);
      removeModeMenuOutsideDismiss = () => {
        document.removeEventListener('pointerdown', onDocumentPointerDown, true);
        document.removeEventListener('focusin', onDocumentPointerDown, true);
        removeModeMenuOutsideDismiss = null;
      };
    }
    paintMode();
    modeWrap.append(modeTrigger, modeMenu);
    composerBar.appendChild(modeWrap);
  }

  const quoteButton = document.createElement('button');
  quoteButton.type = 'button';
  quoteButton.className = 'lightink-reader-assistant-quote';
  quoteButton.dataset.assistantQuote = 'true';
  quoteButton.textContent = t('reader.assistant.quote');
  const send = document.createElement('button');
  send.type = 'submit';
  send.className = 'lightink-reader-assistant-send';
  send.setAttribute('aria-label', t('reader.assistant.send'));
  send.setAttribute('title', t('reader.assistant.send'));
  send.innerHTML = ASSISTANT_SEND_ICON;
  const stop = document.createElement('button');
  stop.type = 'button';
  stop.className = 'lightink-reader-assistant-stop';
  stop.dataset.assistantStop = 'true';
  stop.setAttribute('aria-label', t('reader.assistant.stop'));
  stop.setAttribute('title', t('reader.assistant.stop'));
  stop.innerHTML = ASSISTANT_STOP_ICON;
  stop.hidden = true;
  stop.disabled = true;
  const quoteChip = document.createElement('div');
  quoteChip.className = 'lightink-reader-assistant-quote-chip';
  quoteChip.hidden = true;
  const quoteChipLabel = document.createElement('span');
  quoteChipLabel.className = 'lightink-reader-assistant-quote-chip-label';
  quoteChipLabel.textContent = t('reader.assistant.quote');
  const quoteChipText = document.createElement('span');
  quoteChipText.className = 'lightink-reader-assistant-quote-chip-text';
  const quoteChipClear = document.createElement('button');
  quoteChipClear.type = 'button';
  quoteChipClear.className = 'lightink-reader-assistant-quote-chip-clear';
  quoteChipClear.textContent = '×';
  quoteChipClear.setAttribute('aria-label', t('reader.assistant.quoteRemove'));
  quoteChipClear.setAttribute('title', t('reader.assistant.quoteRemove'));
  quoteChip.append(quoteChipLabel, quoteChipText, quoteChipClear);
  if (deps.showQuote === false) {
    quoteButton.hidden = true;
  }
  composerBar.append(quoteButton, send, stop);
  composerBox.append(quoteChip, input, composerBar);
  const composerHint = document.createElement('p');
  composerHint.className = 'lightink-reader-assistant-composer-hint';
  composerHint.textContent = t('reader.assistant.composerHint');
  composer.append(composerBox, composerHint);
  main.append(messagesWrap, pendingSection, persistNotice, actions, contextBar, composer);
  root.append(head, historyPane, guide, main);

  root.addEventListener(
    'wheel',
    (event) => {
      event.stopPropagation();
    },
    { passive: true, capture: true },
  );
  root.addEventListener('pointerdown', (event) => {
    event.stopPropagation();
  });
  root.addEventListener('click', (event) => {
    event.stopPropagation();
  });

  let messages: PanelMessage[] = [];
  let store: AssistantHistoryStore = emptyAssistantHistoryStore();
  let streaming = false;
  let stopRequested = false;
  let abortActive: (() => void) | null = null;
  let loadedKey: string | null = null;
  let sessionGeneration = 0;
  let aiConfigured = false;
  let aiMissing: readonly string[] = [];
  const savedAnswers = new Set<number>();
  let streamingText: HTMLElement | null = null;
  /** 当前流式目标的助手消息下标：waiting/streaming 只作用于这一条。 */
  let streamingIndex: number | null = null;
  /** 正在原气泡内编辑的用户消息下标；null = 无编辑态（ADR-4 / R6）。 */
  let editingIndex: number | null = null;
  /** 编辑草稿：只含正文（不含引用标记）。重渲染前从 textarea 抄回，避免丢稿。 */
  let editDraft: string | null = null;
  let markdownStream = createAssistantMarkdownStream();
  let stickToBottom = true;
  let persistError: string | null = null;
  let attachedQuote = '';
  /**
   * 本轮是否随请求发送章节正文（ADR-6 / R7）：仅内存态，随历史键切换/销毁重置，
   * 不持久化、不改 schema。关闭时 `chapterSource()` 返回 null；页码不受影响。
   */
  let chapterIncluded = true;
  /** 章节移除/恢复后的可辨识反馈：null = 尚未操作过（不显示）。 */
  let chapterFeedback: 'included' | 'excluded' | null = null;
  /** 待确认写操作队列：未确认前不落盘；确认后回调产生建议的同一执行器。 */
  const pendingQueue: PendingConfirmationEntry[] = [];
  let pendingBusy = false;
  /** 复制反馈：仅对最近一次复制的消息渲染「已复制」/失败提示（ADR-3）。 */
  let copyNotice: { readonly index: number; readonly ok: boolean } | null = null;
  let copyNoticeTimer: number | null = null;

  const clearCopyNoticeTimer = (): void => {
    if (copyNoticeTimer !== null) {
      window.clearTimeout(copyNoticeTimer);
      copyNoticeTimer = null;
    }
  };

  const resetCopyNotice = (): void => {
    clearCopyNoticeTimer();
    copyNotice = null;
  };

  const chapterContextOrNull = (): AssistantChapterContext | null => {
    try {
      return deps.chapterContext();
    } catch {
      return null;
    }
  };

  const chapterSource = (): AssistantChapterSource | null => {
    // 用户移除本章后，该轮请求不带章节正文；恢复后重新包含。
    if (!chapterIncluded) {
      return null;
    }
    const chapter = chapterContextOrNull();
    if (chapter === null) {
      return null;
    }
    return {
      kind: chapter.kind ?? 'flow',
      title: chapter.title,
      text: chapter.text,
    };
  };

  const currentSelectionText = (): string => {
    try {
      return (deps.currentSelection?.() ?? '').trim();
    } catch {
      return '';
    }
  };

  const currentPageNumber = (): number | undefined => {
    // 页码只写用户消息，与章节正文开关无关：这里直接看上下文类型，不走
    // `chapterSource()`（后者在用户移除本章后为 null）。
    const context = chapterContextOrNull();
    if (context === null || (context.kind ?? 'flow') !== 'pdf') {
      return undefined;
    }
    try {
      const page = deps.currentPage?.();
      return typeof page === 'number' && Number.isFinite(page) && page > 0 ? Math.trunc(page) : undefined;
    } catch {
      return undefined;
    }
  };

  const resizeInput = (): void => {
    input.style.height = 'auto';
    if (input.scrollHeight > 0) input.style.height = `${input.scrollHeight}px`;
  };

  /** 焦点回到 composer 输入区（header 新建会话等显式操作后调用）。 */
  const focusComposerInput = (): void => {
    try {
      input.focus({ preventScroll: true });
    } catch {
      input.focus();
    }
  };

  const updateStickFromScroll = (): void => {
    const slack = 48;
    stickToBottom =
      messagesHost.scrollHeight - messagesHost.scrollTop - messagesHost.clientHeight <= slack;
    jumpBottom.hidden = stickToBottom;
  };

  const scrollMessagesBottom = (force = false): void => {
    if (!force && !stickToBottom) {
      jumpBottom.hidden = false;
      return;
    }
    messagesHost.scrollTop = messagesHost.scrollHeight;
    stickToBottom = true;
    jumpBottom.hidden = true;
  };

  const savableAt = (index: number): boolean =>
    messages[index] !== undefined &&
    messages[index]!.role === 'assistant' &&
    messages[index]!.content.trim() !== '' &&
    messages[index]!.error === undefined &&
    messages[index - 1]?.action === 'chapterSummary';

  const downloadCancels = new Map<string, () => void>();

  const renderToolBlock = (block: AssistantToolBlock): HTMLElement => {
    const state = toolBlockState(block);
    const statusLabel = t(toolStatusKey(state));
    const nameLabel = t(toolLabelKey(block.name));
    const summaryText = toolBlockSummary(block, t);
    const el = document.createElement('div');
    el.className = 'lightink-reader-assistant-tool';
    el.dataset.tool = block.name;
    el.dataset.toolState = state;

    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'lightink-reader-assistant-tool-head';
    head.setAttribute('aria-expanded', 'false');
    // 展开按钮的可访问名带上人类化名称、状态与摘要（可见文本被 aria-label 覆盖）。
    head.setAttribute('aria-label', `${nameLabel} · ${statusLabel} · ${summaryText}`);
    head.title = t('reader.assistant.toolToggleDetails');

    const arrow = document.createElement('span');
    arrow.className = 'lightink-reader-assistant-tool-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '▸';

    // 工具调用卡前置图标（§3.13）：sunken 卡 + 图标；着色随 data-tool-state 走语义色。
    const icon = document.createElement('span');
    icon.className = 'lightink-reader-assistant-tool-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = ASSISTANT_TOOL_ICON;

    const status = document.createElement('span');
    status.className = `lightink-reader-assistant-tool-status is-${state}`;
    status.setAttribute('role', 'img');
    status.setAttribute('aria-label', statusLabel);
    status.textContent =
      state === 'running' ? '…' : state === 'failed' ? '✕' : state === 'stopped' ? '■' : '✓';
    status.title = statusLabel;

    const name = document.createElement('span');
    name.className = 'lightink-reader-assistant-tool-name';
    name.textContent = nameLabel;

    const summary = document.createElement('span');
    summary.className = 'lightink-reader-assistant-tool-summary';
    summary.textContent = summaryText;
    // 截断时仍可悬停看全文；展开详情里的参数/结果才是完整原文。
    summary.title = summaryText;

    // 参数与结果默认收起：展开后分节呈现，长内容在自身区域内滚动/换行。
    const body = document.createElement('div');
    body.className = 'lightink-reader-assistant-tool-body';
    body.hidden = true;
    const appendSection = (label: string, value: string | undefined): void => {
      if (value === undefined || value === '') {
        return;
      }
      const section = document.createElement('section');
      section.className = 'lightink-reader-assistant-tool-body-section';
      const caption = document.createElement('span');
      caption.className = 'lightink-reader-assistant-tool-body-label';
      caption.textContent = label;
      const pre = document.createElement('pre');
      pre.className = 'lightink-reader-assistant-tool-body-pre';
      pre.textContent = value;
      section.append(caption, pre);
      body.appendChild(section);
    };
    appendSection(t('reader.assistant.toolArguments'), block.arguments);
    appendSection(t('reader.assistant.toolResult'), block.result);

    head.addEventListener('click', () => {
      const open = body.hidden;
      body.hidden = !open;
      head.setAttribute('aria-expanded', String(open));
      el.classList.toggle('is-open', open);
    });

    head.append(icon, name, summary, status, arrow);
    el.append(head);
    if (state === 'running' && downloadCancels.has(block.id)) {
      const stop = document.createElement('button');
      stop.type = 'button';
      stop.className = 'lightink-reader-assistant-tool-stop';
      stop.textContent = t('reader.assistant.stopDownload');
      stop.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        stop.disabled = true;
        downloadCancels.get(block.id)?.();
      });
      el.append(stop);
    }
    el.append(body);
    return el;
  };

  /** waiting：脉冲点 + `reader.assistant.streaming` 文案（reduced-motion 静态化）。 */
  const renderWaitingIndicator = (): HTMLElement => {
    const waiting = document.createElement('span');
    waiting.className = 'lightink-reader-assistant-waiting';
    const label = document.createElement('span');
    label.className = 'lightink-reader-assistant-waiting-label';
    label.textContent = t('reader.assistant.streaming');
    const dots = document.createElement('span');
    dots.className = 'lightink-reader-assistant-waiting-dots';
    dots.setAttribute('aria-hidden', 'true');
    for (let index = 0; index < 3; index += 1) {
      const dot = document.createElement('span');
      dot.className = 'lightink-reader-assistant-waiting-dot';
      dots.appendChild(dot);
    }
    waiting.append(label, dots);
    return waiting;
  };

  /**
   * 助手消息状态：stopped/error 是终态；只有当前流式目标呈 waiting（空文本）
   * 或 streaming；其余（含历史装载）都是 done，无进行中标记。
   */
  const messageStatus = (message: PanelMessage, index: number): AssistantMessageStatus => {
    if (message.stopped === true) {
      return 'stopped';
    }
    if (message.error !== undefined && message.error !== '') {
      return 'error';
    }
    if (streaming && index === streamingIndex) {
      return message.content === '' ? 'waiting' : 'streaming';
    }
    return 'done';
  };

  /**
   * 助手消息操作行（ADR-3 / R5）：有内容的助手消息可复制 Markdown 原文；已完成
   * 可重新生成；本次运行内被停止且已有文本可继续生成；错误保留重试。流式进行时
   * 全部不可用；空文本不渲染操作。复制反馈（成功约 1.5s「已复制」/ 失败提示）由
   * aria-live 状态元素承载。
   */
  const renderMessageActions = (
    message: PanelMessage,
    index: number,
    status: AssistantMessageStatus,
  ): HTMLElement | null => {
    const hasText = message.content.trim() !== '';
    const showCopy = hasText;
    const showRegenerate = status === 'done' && hasText;
    const showContinue = status === 'stopped' && hasText;
    const showRetry = status === 'error';
    if (!showCopy && !showRegenerate && !showContinue && !showRetry) {
      return null;
    }
    const row = document.createElement('div');
    row.className = 'lightink-reader-assistant-message-actions';
    const addButton = (
      kind: string,
      label: string,
      handler: () => void,
      sessionChanging = false,
    ): void => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `lightink-reader-assistant-${kind}`;
      button.dataset.assistantActionKind = kind;
      const icon = kind === 'copy' ? 'copy' : kind === 'continue' ? 'arrowRight' : 'refresh';
      button.append(createIcon(document, icon), label);
      button.setAttribute('aria-label', label);
      // 复制不改变会话，编辑期间保可用（草稿已受保护）；其余操作与编辑互斥。
      button.disabled = streaming || (sessionChanging && editingIndex !== null);
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        handler();
      });
      row.appendChild(button);
    };
    if (showCopy) {
      addButton('copy', t('reader.assistant.copy'), () => {
        void copyMessageAt(index);
      });
      if (copyNotice !== null && copyNotice.index === index) {
        const notice = document.createElement('span');
        notice.className = 'lightink-reader-assistant-copy-status';
        notice.dataset.assistantCopyStatus = copyNotice.ok ? 'ok' : 'error';
        notice.setAttribute('role', 'status');
        notice.setAttribute('aria-live', 'polite');
        notice.textContent = copyNotice.ok
          ? t('reader.assistant.copied')
          : t('reader.assistant.copyFailed');
        row.appendChild(notice);
      }
    }
    if (showRegenerate) {
      addButton(
        'regenerate',
        t('reader.assistant.regenerate'),
        () => {
          regenerateAt(index);
        },
        true,
      );
    }
    if (showContinue) {
      addButton(
        'continue',
        t('reader.assistant.continue'),
        () => {
          continueAt(index);
        },
        true,
      );
    }
    if (showRetry) {
      addButton(
        'retry',
        t('reader.lookup.retry'),
        () => {
          retryAt(index);
        },
        true,
      );
    }
    return row;
  };

  /**
   * 用户消息操作行（ADR-4 / R6）：有内容的用户消息可进入编辑态；流式进行或
   * 已有其它消息处于编辑态时不可用（同一时间只开一个编辑器）。
   */
  const renderUserMessageActions = (index: number): HTMLElement | null => {
    const message = messages[index];
    if (message === undefined || message.role !== 'user' || message.content.trim() === '') {
      return null;
    }
    const row = document.createElement('div');
    row.className = 'lightink-reader-assistant-message-actions';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'lightink-reader-assistant-edit';
    button.dataset.assistantActionKind = 'edit';
    const label = document.createElement('span');
    label.className = 'lightink-sr-only';
    label.textContent = t('reader.assistant.edit');
    button.append(createIcon(document, 'edit'), label);
    button.title = label.textContent;
    button.setAttribute('aria-label', label.textContent);
    // 确认批次在途（pendingBusy）与编辑态同为会话级互斥：确认完成后会续跑
    // runStream，不能让此时新输入的草稿被静默清掉。
    button.disabled = streaming || editingIndex !== null || pendingBusy;
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      beginEditAt(index);
    });
    row.appendChild(button);
    return row;
  };

  const renderMessage = (message: PanelMessage, index: number): HTMLElement => {
    const bubble = document.createElement('div');
    bubble.className = `lightink-reader-assistant-message is-${message.role}`;
    bubble.dataset.role = message.role;
    const status = message.role === 'assistant' ? messageStatus(message, index) : null;
    if (status !== null) {
      bubble.dataset.status = status;
    }
    if (message.action !== undefined) {
      bubble.dataset.action = message.action;
    }
    if (message.role === 'user' && message.confirmation) {
      // Preserve the full continuation for the model, but keep operational
      // instructions out of the user's speech and edit controls.
      const { detail, failed } = message.confirmation;
      bubble.className = 'lightink-reader-assistant-message is-receipt';
      bubble.classList.toggle('is-error', failed);
      bubble.dataset.role = 'confirmation';
      bubble.setAttribute('role', 'status');
      bubble.append(createIcon(document, failed ? 'info' : 'check'),
        t(failed ? 'reader.assistant.receiptFailed' : 'reader.assistant.receiptSuccess', { detail }));
      return bubble;
    }
    if (message.role === 'user') {
      const split = splitQuotedUserContent(message.content);
      const editing = editingIndex === index;
      // 取消编辑后焦点回到原消息气泡；tabindex=-1 只做程序聚焦，不进 Tab 序。
      bubble.tabIndex = -1;
      if (split.quote !== '') {
        const card = document.createElement('blockquote');
        card.className = 'lightink-reader-assistant-quote-card';
        const label = document.createElement('span');
        label.className = 'lightink-reader-assistant-quote-card-label';
        label.textContent = t('reader.assistant.quote');
        const excerpt = document.createElement('span');
        excerpt.className = 'lightink-reader-assistant-quote-excerpt';
        excerpt.textContent = split.quote;
        card.append(label, excerpt);
        bubble.appendChild(card);
      }
      if (editing) {
        bubble.dataset.editing = 'true';
        const editor = document.createElement('textarea');
        editor.className = 'lightink-reader-assistant-edit-input';
        editor.dataset.assistantEditInput = 'true';
        editor.rows = 2;
        // 只编辑正文；纯引用消息留空即可（compose(quote, '') 仍还原唯一引用）。
        editor.value = editDraft ?? split.body;
        editor.setAttribute('aria-label', t('reader.assistant.edit'));
        editor.addEventListener('input', () => {
          editDraft = editor.value;
        });
        editor.addEventListener('keydown', (event) => {
          if (isImeComposing(event)) {
            return;
          }
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            event.stopPropagation();
            submitEditAt(index);
            return;
          }
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            cancelEditAt(index);
          }
        });
        bubble.appendChild(editor);
        const row = document.createElement('div');
        row.className = 'lightink-reader-assistant-message-actions';
        const submitEdit = document.createElement('button');
        submitEdit.type = 'button';
        submitEdit.className = 'lightink-reader-assistant-edit-submit';
        submitEdit.dataset.assistantEditSubmit = 'true';
        submitEdit.textContent = t('reader.assistant.editSubmit');
        submitEdit.setAttribute('aria-label', t('reader.assistant.editSubmit'));
        submitEdit.disabled = streaming;
        submitEdit.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          submitEditAt(index);
        });
        const cancelEdit = document.createElement('button');
        cancelEdit.type = 'button';
        cancelEdit.className = 'lightink-reader-assistant-edit-cancel';
        cancelEdit.dataset.assistantEditCancel = 'true';
        cancelEdit.textContent = t('reader.assistant.editCancel');
        cancelEdit.setAttribute('aria-label', t('reader.assistant.editCancel'));
        cancelEdit.disabled = streaming;
        cancelEdit.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          cancelEditAt(index);
        });
        row.append(submitEdit, cancelEdit);
        bubble.appendChild(row);
        return bubble;
      }
      const hideInstruction =
        split.quote !== '' &&
        (message.action === 'explain' || message.action === 'summarize');
      if (!hideInstruction && (split.body !== '' || split.quote === '')) {
        const text = document.createElement('p');
        text.className = 'lightink-reader-assistant-message-text';
        text.textContent = split.body === '' ? message.content : split.body;
        bubble.appendChild(text);
      }
      const userActions = renderUserMessageActions(index);
      if (userActions !== null) {
        bubble.appendChild(userActions);
      }
      return bubble;
    }
    for (const block of message.toolBlocks ?? []) {
      bubble.appendChild(renderToolBlock(block));
    }
    if (message.contextTruncated === true) {
      const notice = document.createElement('p');
      notice.className = 'lightink-reader-assistant-notice';
      notice.textContent = t('reader.assistant.truncated', {
        n: String(READER_LIMITS.maxAssistantContextChars),
      });
      bubble.appendChild(notice);
    }
    if (message.toolLimitReached === true) {
      const notice = document.createElement('p');
      notice.className = 'lightink-reader-assistant-notice';
      notice.dataset.assistantToolLimit = 'true';
      notice.textContent = t('reader.assistant.maxToolRounds', {
        n: String(ASSISTANT_MAX_TOOL_ROUNDS),
      });
      bubble.appendChild(notice);
    }
    // 空内容不渲染空白块（R1）：等待态渲染指示器，其余状态仅在有文本时渲染排版流。
    if (status === 'waiting') {
      const waiting = document.createElement('div');
      waiting.className = 'lightink-reader-assistant-message-text';
      waiting.appendChild(renderWaitingIndicator());
      bubble.appendChild(waiting);
    } else if (message.content !== '') {
      const text = document.createElement('div');
      text.className = 'lightink-reader-assistant-message-text';
      text.innerHTML = renderAssistantMarkdown(message.content);
      bubble.appendChild(text);
    }
    if (status === 'stopped') {
      // 停止是中性终态：保留文本并标记「已停止」；重试入口留给 error（ADR-3）。
      const note = document.createElement('p');
      note.className = 'lightink-reader-assistant-stopped';
      note.dataset.assistantStopped = 'true';
      note.textContent =
        message.error !== undefined && message.error !== ''
          ? message.error
          : t('reader.assistant.stopped');
      bubble.appendChild(note);
    } else if (message.error !== undefined && message.error !== '') {
      const error = document.createElement('p');
      error.className = 'lightink-reader-assistant-error';
      error.textContent = message.error;
      bubble.appendChild(error);
    }
    // 用户消息已在上方提前返回，此处 status 是助手消息状态（null 时按完成处理）。
    const actions = renderMessageActions(message, index, status ?? 'done');
    if (actions !== null) {
      bubble.appendChild(actions);
    }
    if (status === 'done' && savableAt(index)) {
      const saveButton = document.createElement('button');
      saveButton.type = 'button';
      saveButton.className = 'lightink-reader-assistant-save';
      const saved = savedAnswers.has(message.createdAt);
      saveButton.disabled = saved;
      saveButton.append(createIcon(document, saved ? 'check' : 'bookmark'),
        saved ? t('reader.assistant.saved') : t('reader.assistant.saveAnnotation'));
      saveButton.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (savedAnswers.has(message.createdAt)) {
          return;
        }
        savedAnswers.add(message.createdAt);
        saveButton.disabled = true;
        saveButton.replaceChildren(createIcon(document, 'check'), t('reader.assistant.saved'));
        deps.saveAnnotation(message.content.trim());
      });
      (actions ?? bubble).appendChild(saveButton);
    }
    return bubble;
  };

  // ── 用户消息编辑重发：原地编辑 → 截断其后会话 → 重新入列并复用流式（ADR-4 / R6） ──

  /** 聚焦编辑框并恢复光标（默认落到末尾）；重渲染后由 renderMessages 复用。 */
  const focusEditInput = (
    selection: { readonly start: number; readonly end: number } | null = null,
  ): void => {
    const editor = messagesHost.querySelector<HTMLTextAreaElement>('[data-assistant-edit-input]');
    if (editor === null) {
      return;
    }
    try {
      editor.focus({ preventScroll: true });
    } catch {
      editor.focus();
    }
    const length = editor.value.length;
    const start = Math.min(selection?.start ?? length, length);
    const end = Math.min(selection?.end ?? length, length);
    try {
      editor.setSelectionRange(start, end);
    } catch {
      // 宿主不支持选区时只保留聚焦结果。
    }
  };

  const renderMessages = (): void => {
    streamingText = null;
    root.classList.toggle('is-empty', messages.length === 0);
    if (messages.length === 0) {
      welcome.append(actions);
      messagesHost.replaceChildren(welcome);
      messagesHost.scrollTop = 0;
      stickToBottom = true;
      jumpBottom.hidden = true;
      return;
    }
    // 编辑草稿与光标由面板状态承接：整表重建前先抄回，重建后回填并恢复焦点。
    if (actions.parentElement !== main) main.insertBefore(actions, contextBar);
    let editSelection: { start: number; end: number } | null = null;
    if (editingIndex !== null) {
      const current = messagesHost.querySelector<HTMLTextAreaElement>(
        '[data-assistant-edit-input]',
      );
      if (current !== null) {
        editDraft = current.value;
        editSelection = { start: current.selectionStart, end: current.selectionEnd };
      }
    }
    const nodes = messages.map((message, index) => renderMessage(message, index));
    messagesHost.replaceChildren(...nodes);
    if (streaming && streamingIndex !== null) {
      const target = messages[streamingIndex];
      if (target !== undefined && target.role === 'assistant' && target.error === undefined) {
        streamingText =
          nodes[streamingIndex]?.querySelector('.lightink-reader-assistant-message-text') ?? null;
      }
    }
    if (editingIndex !== null) {
      focusEditInput(editSelection);
    }
    scrollMessagesBottom();
  };

  /** 进入编辑态：原气泡内切换为 textarea，草稿以正文初始化（纯引用留空）并聚焦。 */
  const beginEditAt = (index: number): void => {
    const message = messages[index];
    if (
      message === undefined ||
      message.role !== 'user' ||
      message.content.trim() === '' ||
      streaming ||
      pendingBusy ||
      sendGate ||
      !aiConfigured ||
      editingIndex === index
    ) {
      return;
    }
    editingIndex = index;
    editDraft = splitQuotedUserContent(message.content).body;
    syncComposer();
    renderPendingConfirmations();
    renderMessages();
    focusEditInput();
  };

  /** 取消编辑：丢弃草稿，解锁其它变更路径，焦点回到原消息气泡。 */
  const cancelEditAt = (index: number): void => {
    if (editingIndex !== index) {
      return;
    }
    editingIndex = null;
    editDraft = null;
    syncComposer();
    renderPendingConfirmations();
    renderMessages();
    const bubble = messagesHost.children[index];
    if (bubble instanceof HTMLElement) {
      try {
        bubble.focus({ preventScroll: true });
      } catch {
        bubble.focus();
      }
    }
  };

  /**
   * 提交编辑：截断该条及其后的全部消息，以编辑后正文重组用户消息（保留原引用
   * 选区并重组 `<selection>`），清空 action/suggestionTurn（内容已由用户改写），
   * 追加空助手消息并复用 runStream；与 composer 共用 sendGate / streaming 守卫。
   */
  const submitEditAt = (index: number): boolean => {
    const message = messages[index];
    if (
      message === undefined ||
      message.role !== 'user' ||
      editingIndex !== index ||
      streaming ||
      sendGate ||
      !aiConfigured
    ) {
      return false;
    }
    const editor = messagesHost.querySelector<HTMLTextAreaElement>('[data-assistant-edit-input]');
    const body =
      editor === null
        ? (editDraft ?? splitQuotedUserContent(message.content).body)
        : editor.value;
    const next = composeQuotedUserContent(splitQuotedUserContent(message.content).quote, body);
    if (next === '') {
      // 正文与引用都为空：保持编辑态，等待用户输入。
      focusEditInput();
      return false;
    }
    sendGate = true;
    void (async () => {
      try {
        await ensureHistory();
        if (disposed.value || streaming) {
          return;
        }
        const current = messages[index];
        if (current === undefined || current.role !== 'user') {
          return;
        }
        const quote = splitQuotedUserContent(current.content).quote;
        const payload = composeQuotedUserContent(quote, body);
        if (payload === '') {
          return;
        }
        historyEpoch += 1;
        ensureActiveConversation();
        editingIndex = null;
        editDraft = null;
        const removed = messages.slice(index);
        messages = messages.slice(0, index);
        messages.push({
          role: 'user',
          content: payload,
          createdAt: current.createdAt,
        });
        messages.push({ role: 'assistant', content: '', createdAt: Date.now() });
        // 被截断轮次的待确认条目失去承接：与身份切换同规则，立即丢弃并重渲染。
        dropPendingForRemovedTurns(removed);
        // 编辑态已结束：无条件重渲染待确认区，使与本次编辑无关、仍保留的条目
        // 恢复可确认/可拒绝（dropPendingForRemovedTurns 未删除任何条目时不会重渲染）。
        renderPendingConfirmations();
        // 提交即持久化：即使流式尚未结束，截断结果也已经落盘。
        persistHistory();
        syncComposer();
        renderMessages();
        // 编辑框已随重渲染移除：焦点回到 composer，不落在 body。
        try {
          input.focus({ preventScroll: true });
        } catch {
          input.focus();
        }
        void runStream(messages.length - 1);
      } finally {
        sendGate = false;
      }
    })();
    return true;
  };

  // ── 待确认列表：面板渲染 + 确认后回调同一执行器 ─────────────────────

  const renderPendingItem = (entry: PendingConfirmationEntry): HTMLElement => {
    const item = document.createElement('li');
    item.className = 'lightink-reader-assistant-pending-item';
    item.dataset.assistantPendingId = entry.item.id;
    item.dataset.status = entry.status;
    if (entry.status === 'pending') {
      const row = document.createElement('label');
      row.className = 'lightink-reader-assistant-pending-row';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = 'lightink-reader-assistant-pending-check';
      checkbox.dataset.assistantPendingCheck = entry.item.id;
      checkbox.checked = entry.included;
      checkbox.setAttribute('aria-label', t('reader.assistant.pendingInclude') + ' · ' + entry.item.summary);
      checkbox.addEventListener('change', () => {
        entry.included = checkbox.checked;
        updatePendingControls();
      });
      const summary = document.createElement('span');
      summary.className = 'lightink-reader-assistant-pending-summary';
      summary.textContent = entry.item.summary;
      row.append(checkbox, summary);
      item.appendChild(row);
    } else {
      const summary = document.createElement('p');
      summary.className = 'lightink-reader-assistant-pending-summary';
      summary.textContent = entry.item.summary;
      item.appendChild(summary);
      const status = document.createElement('p');
      status.className = 'lightink-reader-assistant-pending-status';
      status.dataset.assistantPendingStatus = entry.status;
      status.textContent =
        entry.status === 'confirmed'
          ? t('reader.assistant.pendingConfirmed')
          : t('reader.assistant.pendingRejected');
      item.appendChild(status);
    }
    if (entry.error !== undefined && entry.error !== '') {
      const error = document.createElement('p');
      error.className = 'lightink-reader-assistant-pending-error';
      error.textContent = entry.error;
      item.appendChild(error);
    }
    return item;
  };

  const updatePendingControls = (): void => {
    const waiting = pendingQueue.filter((entry) => entry.status === 'pending');
    const selected = waiting.filter((entry) => entry.included).length;
    const all = selected === waiting.length;
    const locked = pendingBusy || editingIndex !== null;
    pendingTitle.textContent = all
      ? t('reader.assistant.pendingCount', { n: String(waiting.length) })
      : t('reader.assistant.pendingSelection', { n: String(selected), rest: String(waiting.length - selected) });
    confirmAllButton.textContent = t(waiting.length === 1 ? 'reader.assistant.pendingConfirm'
      : all ? 'reader.assistant.pendingConfirmAll' : 'reader.assistant.pendingConfirmSelected');
    rejectAllButton.textContent = t(waiting.length === 1 ? 'reader.assistant.pendingReject' : 'reader.assistant.pendingRejectAll');
    confirmAllButton.disabled = locked || selected === 0;
    rejectAllButton.disabled = locked || waiting.length === 0;
  };

  const renderPendingConfirmations = (): void => {
    const wasHidden = pendingSection.hidden;
    pendingSection.hidden = pendingQueue.length === 0;
    pendingList.replaceChildren(...pendingQueue.map((entry) => renderPendingItem(entry)));
    updatePendingControls();

    if (wasHidden && !pendingSection.hidden) {
      scrollMessagesBottom(true);
    }
  };

  /**
   * 会话截断后，丢弃只属于被移除轮次的待确认条目并重渲染；仍在会话中的条目保留
   * （重新生成失败会回退原消息，其待确认不提前作废）。
   */
  const dropPendingForRemovedTurns = (removed: readonly PanelMessage[]): void => {
    if (pendingQueue.length === 0 || removed.length === 0) {
      return;
    }
    const removedToolIds = new Set<string>();
    for (const message of removed) {
      for (const block of message.toolBlocks ?? []) {
        removedToolIds.add(block.id);
      }
    }
    if (removedToolIds.size === 0) {
      return;
    }
    const before = pendingQueue.length;
    for (let index = pendingQueue.length - 1; index >= 0; index -= 1) {
      const toolCallId = pendingQueue[index]?.toolCallId;
      if (toolCallId !== undefined && removedToolIds.has(toolCallId)) {
        pendingQueue.splice(index, 1);
      }
    }
    if (pendingQueue.length !== before) {
      renderPendingConfirmations();
    }
  };

  let progressFrame = 0;

  const setToolProgress = (toolCallId: string | undefined, label: string): void => {
    if (toolCallId === undefined || label === '') return;
    let changed = false;
    for (let index = 0; index < messages.length; index += 1) {
      const message = messages[index];
      const blocks = message?.toolBlocks;
      if (blocks === undefined) continue;
      const at = blocks.findIndex((block) => block.id === toolCallId);
      if (at < 0 || blocks[at]?.progressLabel === label) continue;
      const next = blocks.slice();
      next[at] = { ...next[at]!, progressLabel: label };
      messages[index] = { ...message!, toolBlocks: next };
      changed = true;
    }
    if (!changed || disposed.value) return;
    if (progressFrame !== 0) return;
    progressFrame = requestAnimationFrame(() => {
      progressFrame = 0;
      if (!disposed.value) renderMessages();
    });
  };

  const markToolRunning = (toolCallId: string | undefined): void => {
    if (toolCallId === undefined) {
      return;
    }
    for (let index = 0; index < messages.length; index += 1) {
      const message = messages[index];
      const blocks = message?.toolBlocks;
      if (blocks === undefined) {
        continue;
      }
      const at = blocks.findIndex((block) => block.id === toolCallId);
      if (at < 0) {
        continue;
      }
      const next = blocks.slice();
      next[at] = { ...next[at]!, result: '' };
      messages[index] = { ...message!, toolBlocks: next };
    }
  };

  const applyConfirmedToolResult = (toolCallId: string, result: unknown): void => {
    const payload = JSON.stringify(result);
    for (let index = 0; index < messages.length; index += 1) {
      const message = messages[index];
      const blocks = message?.toolBlocks;
      if (blocks === undefined) {
        continue;
      }
      const at = blocks.findIndex((block) => block.id === toolCallId);
      if (at < 0) {
        continue;
      }
      const next = blocks.slice();
      next[at] = { ...next[at]!, result: payload };
      messages[index] = { ...message!, toolBlocks: next };
    }
  };

  const continueAfterConfirmation = (details: readonly string[], failed: boolean): void => {
    const detail = details.filter((line) => line.trim() !== '').join('；');
    if (detail === '' || disposed.value) {
      return;
    }
    ensureActiveConversation();
    const now = Date.now();
    messages.push({
      role: 'user',
      confirmation: { failed, detail: clipStoredText(detail, 600) },
      content: t(
        failed ? 'reader.assistant.confirmFailedContinue' : 'reader.assistant.confirmedContinue',
        { detail },
      ),
      createdAt: now,
    });
    messages.push({ role: 'assistant', content: '', createdAt: now + 1 });
    renderMessages();
    void runStream(messages.length - 1);
  };

  const confirmSelected = async (): Promise<void> => {
    // 编辑期间单入口互斥：确认写入会改变会话，必须让位给编辑草稿。
    if (pendingBusy || editingIndex !== null) {
      return;
    }
    // pendingBusy 覆盖整个异步批次（含 await confirmPending 窗口）：确认在途期间
    // 不允许进入编辑，避免完成后 continueAfterConfirmation→runStream 清掉草稿。
    pendingBusy = true;
    renderPendingConfirmations();
    const batch = pendingQueue.filter((entry) => entry.status === 'pending');
    const jobs = batch.filter((entry) => entry.included);
    const confirmed: { toolCallId?: string; result: AssistantToolResult }[] = [];
    const failed: { toolCallId?: string; message: string; cancelled: boolean }[] = [];
    try {
      for (const entry of batch) {
        if (!entry.included) {
          entry.status = 'rejected';
        }
        const index = pendingQueue.indexOf(entry);
        if (index >= 0) {
          pendingQueue.splice(index, 1);
        }
      }
      renderPendingConfirmations();
      for (const entry of jobs) {
        markToolRunning(entry.toolCallId);
      }
      renderMessages();
      for (const entry of jobs) {
        try {
          const result =
            entry.session.confirmPending !== undefined
              ? await entry.session.confirmPending(
                  entry.item.id,
                  (message) => {
                    setToolProgress(entry.toolCallId, message);
                  },
                  (cancel) => {
                    if (entry.toolCallId === undefined) return;
                    downloadCancels.set(entry.toolCallId, cancel);
                    renderMessages();
                  },
                )
              : await entry.session.execute(entry.item.tool, entry.item.arguments);
          if (entry.toolCallId !== undefined) downloadCancels.delete(entry.toolCallId);
          if (result.ok === true) {
            confirmed.push({ toolCallId: entry.toolCallId, result });
          } else {
            failed.push({
              toolCallId: entry.toolCallId,
              message: result.message ?? result.error ?? t('reader.assistant.pendingFailed'),
              cancelled: result.error === 'download_cancelled',
            });
          }
        } catch (error) {
          if (entry.toolCallId !== undefined) downloadCancels.delete(entry.toolCallId);
          failed.push({
            toolCallId: entry.toolCallId,
            message: assistantAiErrorMessage(t, error, aiMissing),
            cancelled: false,
          });
        }
      }
      for (const item of confirmed) {
        if (item.toolCallId !== undefined) {
          applyConfirmedToolResult(item.toolCallId, item.result);
        }
      }
      for (const item of failed) {
        if (item.toolCallId !== undefined) {
          applyConfirmedToolResult(item.toolCallId, { ok: false, message: item.message });
        }
      }
    } finally {
      pendingBusy = false;
      renderPendingConfirmations();
      renderMessages();
    }
    if (failed.length > 0) {
      if (failed.every((item) => item.cancelled)) {
        return;
      }
      continueAfterConfirmation(
        failed.map((item) => item.message),
        true,
      );
      return;
    }
    const details = confirmed.map((item) =>
      typeof item.result.message === 'string' ? item.result.message : item.result.tool,
    );
    continueAfterConfirmation(
      details.filter((line): line is string => typeof line === 'string'),
      false,
    );
  };

  const dropSettledPending = (): void => {
    for (let index = pendingQueue.length - 1; index >= 0; index -= 1) {
      const status = pendingQueue[index]?.status;
      if (status === 'confirmed' || status === 'rejected') {
        pendingQueue.splice(index, 1);
      }
    }
  };

  const rejectSelected = (): void => {
    if (pendingBusy || editingIndex !== null) {
      return;
    }
    for (const entry of pendingQueue) {
      if (entry.status !== 'pending') {
        continue;
      }
      entry.status = 'rejected';
      entry.error = undefined;
    }
    dropSettledPending();
    renderPendingConfirmations();
  };
  confirmAllButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    void confirmSelected();
  });
  rejectAllButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    rejectSelected();
  });

  /**
   * 工具执行结果里的待确认建议入队；按 tool+id 去重，不落盘。已确认或已拒绝
   * 的同 id 建议重新出现时重置为待确认（失败后的重试与重提都可再次确认）。
   */
  const enqueuePendingConfirmations = (
    session: AssistantToolSession | null,
    blocks: readonly AssistantToolBlock[],
  ): boolean => {
    if (session === null) {
      return false;
    }
    let added = false;
    for (const block of blocks) {
      for (const item of parseAssistantPendingConfirmations(block.result)) {
        const key = `${item.tool}:${item.id}`;
        const index = pendingQueue.findIndex((entry) => entry.key === key);
        if (index >= 0) {
          if (pendingQueue[index]!.status === 'pending') {
            continue;
          }
          pendingQueue[index] = {
            key,
            item,
            session,
            status: 'pending',
            included: true,
            toolCallId: block.id,
          };
          added = true;
          continue;
        }
        pendingQueue.push({
          key,
          item,
          session,
          status: 'pending',
          included: true,
          toolCallId: block.id,
        });
        added = true;
      }
    }
    if (!added) {
      return false;
    }
    if (permissionMode === 'yolo') {
      void confirmYoloQueue();
      return true;
    }
    renderPendingConfirmations();
    return true;
  };

  /** YOLO 不展示确认卡片，直接执行待确认写入。失败的条目才留在卡片上。 */
  const confirmYoloQueue = async (): Promise<void> => {
    if (permissionMode !== 'yolo' || pendingBusy) {
      return;
    }
    pendingBusy = true;
    const batch = pendingQueue.filter((entry) => entry.status === 'pending');
    for (const entry of batch) {
      try {
        const result =
          entry.session.confirmPending !== undefined
            ? await entry.session.confirmPending(
                entry.item.id,
                (message) => {
                  setToolProgress(entry.toolCallId, message);
                },
                (cancel) => {
                  if (entry.toolCallId === undefined) return;
                  downloadCancels.set(entry.toolCallId, cancel);
                  renderMessages();
                },
              )
            : await entry.session.execute(entry.item.tool, entry.item.arguments);
        if (entry.toolCallId !== undefined) downloadCancels.delete(entry.toolCallId);
        if (result.ok === true) {
          const index = pendingQueue.indexOf(entry);
          if (index >= 0) {
            pendingQueue.splice(index, 1);
          }
          if (entry.toolCallId !== undefined) {
            applyConfirmedToolResult(entry.toolCallId, result);
          }
        } else {
          entry.error = result.message ?? result.error ?? t('reader.assistant.pendingFailed');
          if (entry.toolCallId !== undefined) {
            applyConfirmedToolResult(entry.toolCallId, {
              ok: false,
              message: entry.error,
            });
          }
        }
      } catch (error) {
        entry.error = assistantAiErrorMessage(t, error, aiMissing);
      }
    }
    pendingBusy = false;
    renderPendingConfirmations();
  };

  const conversationListTitle = (conversation: AssistantConversation): string => {
    const derived = assistantConversationTitle(conversation.messages);
    if (derived !== '') {
      return derived;
    }
    const firstUser = conversation.messages.find(
      (message) => message.role === 'user' && message.content.trim() !== '',
    );
    if (firstUser?.action !== undefined) {
      return t(assistantActionLabelKey(firstUser.action));
    }
    const stored = conversation.title.trim();
    return stored === '' ? t('reader.assistant.untitled') : stored;
  };

  const listedConversations = (): AssistantConversation[] =>
    store.conversations
      .filter((conversation) =>
        conversation.messages.some(
          (message) => message.role === 'user' && message.content.trim() !== '',
        ),
      )
      .slice()
      .sort((left, right) => right.updatedAt - left.updatedAt);

  const setHistoryOpen = (open: boolean): void => {
    historyPane.hidden = !open;
    root.classList.toggle('is-history', open);
    historyToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    const label = t(open ? 'reader.assistant.historyBack' : 'reader.assistant.history');
    historyToggle.replaceChildren(createIcon(document, open ? 'arrowLeft' : 'history'));
    historyToggle.setAttribute('title', label);
    historyToggle.setAttribute('aria-label', label);
    title.textContent = t(open ? 'reader.assistant.history' : 'reader.assistant.title');
    conversations.reset();
    if (open) renderHistoryList();
  };

  const renderHistoryList = (): void => {
    conversations.update(listedConversations(), store.activeId);
  };

  const renderQuoteChip = (): void => {
    const attached = attachedQuote.trim();
    quoteChip.hidden = attached === '';
    quoteChipText.textContent = attached;
  };

  const syncQuoteButton = (): void => {
    if (deps.showQuote === false) {
      quoteButton.hidden = true;
      quoteChip.hidden = true;
      return;
    }
    const live = currentSelectionText();
    quoteButton.disabled = live === '' && attachedQuote.trim() === '';
    quoteButton.classList.toggle('is-ready', live !== '' && live !== attachedQuote);
    quoteButton.title =
      live === ''
        ? t('reader.assistant.quoteUnavailable')
        : live === attachedQuote
          ? t('reader.assistant.quote')
          : t('reader.assistant.quoteReady');
    renderQuoteChip();
  };

  const onSelectionChange = (): void => {
    if (disposed.value || root.hidden) {
      return;
    }
    syncQuoteButton();
    syncContextBar();
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('selectionchange', onSelectionChange);
  }
  quoteButton.addEventListener('pointerenter', () => {
    syncQuoteButton();
  });

  /**
   * 上下文条形态（不新增 surface 注入字段）：书架不注入选区（`showQuote: false`）
   * 且没有自动上下文；编辑器不显示权限模式、只读当前文档；其余为阅读器。
   */
  const contextBarMode = (): 'chapter' | 'document' | 'none' => {
    if (deps.showQuote === false) {
      return 'none';
    }
    if (deps.showPermissionMode === false) {
      return 'document';
    }
    return 'chapter';
  };

  const syncContextBar = (): void => {
    const mode = contextBarMode();
    const chapter = mode === 'none' ? null : chapterContextOrNull();
    const title = chapter?.title.trim() ?? '';
    const isPdf = chapter?.kind === 'pdf';
    const selection = attachedQuote.trim();

    let showChapter = false;
    let showPage = false;
    let showSelection = false;
    let showDocument = false;
    let hintTruncated = false;

    if (mode === 'chapter') {
      showChapter = chapter !== null && !isPdf && title !== '';
      if (showChapter) {
        contextChapterText.textContent = title;
        contextChapterChip.dataset.contextIncluded = chapterIncluded ? 'true' : 'false';
        contextChapterToggle.textContent = chapterIncluded ? '×' : '↺';
        const actionKey = chapterIncluded
          ? 'reader.assistant.contextChapterRemove'
          : 'reader.assistant.contextChapterRestore';
        // 动作名随状态切换（移除 ⇄ 恢复），状态另由 aria-live 反馈与 chip 样式表达。
        contextChapterToggle.setAttribute('aria-label', t(actionKey));
        contextChapterToggle.setAttribute('title', t(actionKey));
      }
      const page = currentPageNumber();
      const pageText =
        page !== undefined
          ? t('reader.assistant.contextPage', { n: String(page) })
          : isPdf
            ? title
            : '';
      showPage = isPdf && pageText !== '';
      if (showPage) {
        contextPageText.textContent = pageText;
      }
      showSelection = selection !== '';
      if (showSelection) {
        contextSelectionText.textContent = selection;
      }
      const clipped = chapter !== null ? clipAssistantContext(chapter.text) : null;
      // PDF 页没有移除开关（页码只读），正文始终随请求发送；flow 章移除后不提示上限。
      hintTruncated = clipped !== null && clipped.truncated && (isPdf || chapterIncluded);
    } else if (mode === 'document') {
      showDocument = chapter !== null && (title !== '' || chapter.text.trim() !== '');
      if (showDocument && chapter !== null) {
        contextDocumentText.textContent =
          title !== '' ? title : clipAssistantContext(chapter.text, 40).text;
      }
      const clipped = chapter !== null ? clipAssistantContext(chapter.text) : null;
      hintTruncated = clipped !== null && clipped.truncated;
    }

    contextChapterChip.hidden = !showChapter;
    contextSelectionChip.hidden = !showSelection;
    contextPageChip.hidden = !showPage;
    contextDocumentChip.hidden = !showDocument;
    contextHint.hidden = !hintTruncated;
    if (hintTruncated) {
      contextHint.textContent = t('reader.assistant.truncated', {
        n: String(READER_LIMITS.maxAssistantContextChars),
      });
    }
    contextFeedback.hidden = chapterFeedback === null;
    if (chapterFeedback !== null) {
      contextFeedback.textContent = t(
        chapterFeedback === 'excluded'
          ? 'reader.assistant.contextChapterExcluded'
          : 'reader.assistant.contextChapterIncluded',
      );
    }
    contextBar.hidden =
      mode === 'none' ||
      (!showChapter &&
        !showSelection &&
        !showPage &&
        !showDocument &&
        !hintTruncated &&
        chapterFeedback === null);
  };

  const syncComposer = (): void => {
    send.hidden = streaming;
    send.disabled = streaming || editingIndex !== null || input.value.trim() === '';
    stop.hidden = !streaming;
    stop.disabled = !streaming;
    syncQuoteButton();
    syncActionButtons();
  };

  const syncActionButtons = (): void => {
    // 用户移除本章后，依赖章节正文的快捷动作与 composer 一样只基于问题与选区。
    const chapterAvailable = chapterSource() !== null;
    for (const action of panelActions) {
      const button = actionButtons.get(action.id);
      if (button === undefined) {
        continue;
      }
      const noContext = action.requiresContext && !chapterAvailable;
      button.disabled = streaming || noContext || editingIndex !== null;
      button.title = noContext ? t('reader.assistant.noChapterContext') : '';
    }
  };

  const applyConfiguredView = (): void => {
    const shouldFocus = !root.hidden && (document.activeElement === root ||
      (aiConfigured && guide.contains(document.activeElement)) ||
      (!aiConfigured && main.contains(document.activeElement)));
    guide.hidden = aiConfigured;
    main.hidden = !aiConfigured;
    historyToggle.hidden = !aiConfigured;
    newConversationButton.hidden = !aiConfigured;
    if (!aiConfigured) {
      setHistoryOpen(false);
    }
    syncComposer();
    syncContextBar();
    if (!root.hidden) resizeInput();
    if (shouldFocus) focusCurrentPane();
  };

  let configEpoch = 0;
  const refreshConfig = async (): Promise<void> => {
    const epoch = ++configEpoch;
    const fetchConfig = deps.fetchConfig ?? invokeAiTranslateConfig;
    let next: AiTranslateConfig;
    try {
      next = await fetchConfig();
    } catch {
      next = { configured: false, missing: [] };
    }
    if (disposed.value || epoch !== configEpoch) return;
    aiConfigured = next.configured;
    aiMissing = next.missing;
    applyConfiguredView();
  };

  const onAiConfiguredEvent = (event: Event): void => {
    const configured = (event as CustomEvent<{ configured?: boolean }>).detail?.configured;
    if (typeof configured === 'boolean') {
      aiConfigured = configured;
      applyConfiguredView();
    }
    void refreshConfig();
  };
  if (typeof document !== 'undefined') {
    document.addEventListener(ASSISTANT_AI_CONFIGURED_EVENT, onAiConfiguredEvent);
  }

  let historyEpoch = 0;
  let historyLoad: Promise<void> | null = null;

  const loadActiveMessages = (): void => {
    const active = activeAssistantConversation(store);
    messages = active === null ? [] : active.messages.map((message) => ({ ...message }));
    savedAnswers.clear();
    resetCopyNotice();
    editingIndex = null;
    editDraft = null;
    persistError = null;
    persistNotice.hidden = true;
    renderMessages();
    renderHistoryList();
  };

  const persistHistory = (): void => {
    persistNotice.hidden = persistError === null;
    if (persistError !== null) {
      persistNotice.textContent = persistError;
    }
    if (store.activeId === '' && messages.length === 0) {
      return;
    }
    if (store.activeId === '') {
      store = createAssistantConversation(store);
    }
    store = setAssistantConversationMessages(store, store.activeId, persistableMessages(messages));
    renderHistoryList();
    const key = deps.historyKey?.() ?? null;
    if (key === null || deps.writeHistory === undefined) {
      return;
    }
    try {
      const json = serializeAssistantHistoryStore(store);
      persistError = null;
      persistNotice.hidden = true;
      void deps.writeHistory(key, json).catch(() => undefined);
    } catch (error) {
      if (error instanceof AssistantHistoryTooLargeError) {
        persistError = t('reader.assistant.historyTooLarge');
        persistNotice.hidden = false;
        persistNotice.textContent = persistError;
      }
    }
  };

  const ensureHistory = (): Promise<void> => {
    const key = deps.historyKey?.() ?? null;
    const readHistory = deps.readHistory;
    if (key === null || readHistory === undefined) {
      return Promise.resolve();
    }
    if (loadedKey === key) {
      return historyLoad ?? Promise.resolve();
    }
    if (loadedKey !== null) {
      sessionGeneration += 1;
      streaming = false;
      streamingIndex = null;
      stopRequested = true;
      abortActive?.();
      abortActive = null;
      streamingText = null;
      store = emptyAssistantHistoryStore();
      messages = [];
      savedAnswers.clear();
      resetCopyNotice();
      editingIndex = null;
      editDraft = null;
      historyEpoch = 0;
      // 待确认建议属于上一上下文：切换身份即清空，避免跨书确认落错目标。
      pendingQueue.length = 0;
      // 章节开关属于上一本书/文档的会话态：切换身份即恢复默认随请求发送。
      chapterIncluded = true;
      chapterFeedback = null;
      renderMessages();
      renderHistoryList();
      renderPendingConfirmations();
      syncComposer();
      syncContextBar();
    }
    loadedKey = key;
    historyLoad = (async () => {
      let raw = '';
      try {
        raw = await readHistory(key);
      } catch {
        raw = '';
      }
      if (disposed.value || loadedKey !== key) {
        return;
      }
      const loaded = parseAssistantHistoryStore(raw);
      if (historyEpoch !== 0 || store.conversations.length > 0 || messages.length > 0) {
        store = mergeLoadedHistoryWithMemory(loaded, store);
        renderHistoryList();
        persistHistory();
        return;
      }
      store = loaded;
      loadActiveMessages();
    })();
    return historyLoad;
  };

  const ensureActiveConversation = (): void => {
    if (activeAssistantConversation(store) !== null) {
      return;
    }
    store = createAssistantConversation(store);
    renderHistoryList();
  };

  const abortStream = (): void => {
    stopRequested = true;
    abortActive?.();
  };

  const runStream = async (
    targetIndex: number,
    options: AssistantStreamRunOptions = {},
  ): Promise<void> => {
    const generation = sessionGeneration;
    const mode = options.mode;
    const continuing = mode === 'continue';
    const entryAtStart = messages[targetIndex];
    const existing = continuing ? (entryAtStart?.content ?? '') : '';
    const user = messages[targetIndex - 1];
    const userMessage = user?.role === 'user' ? user.content : '';
    let userMessageForRequest = continuing ? t('reader.assistant.continuePrompt') : userMessage;
    let nudgedTool = false;
    let fetchCount = 0;
    const seenFetchUrls = new Set<string>();
    // 续写把已生成文本作为 assistant 轮接在会话之后，请求仍以 user 轮收尾。
    const prior = continuing
      ? [
          ...historyTurns(messages, targetIndex),
          ...(existing.trim() === ''
            ? []
            : [{ role: 'assistant' as const, content: existing }]),
        ]
      : historyTurns(messages, Math.max(0, targetIndex - 1));
    const loopTurns: AssistantRequestTurn[] = [];
    const toolBlocks: AssistantToolBlock[] = continuing
      ? [...(entryAtStart?.toolBlocks ?? [])]
      : [];
    markdownStream = createAssistantMarkdownStream(existing);
    let visible = existing;
    let contextTruncated = false;
    let toolLimitReached = false;
    const suggestion =
      user?.suggestionTurn === true ||
      panelActions.some(
        (action) => action.suggestion === true && action.prompt === userMessage.trim(),
      );
    const session = deps.createToolSession?.(userMessage, { suggestion }) ?? null;
    let toolRoundTrips = 0;
    // 本轮发送的章节正文在流开始时定格：流式期间切换上下文条不影响进行中的请求。
    const chapterAtStart = chapterSource();

    const onDelta = (delta: string): void => {
      if (disposed.value || generation !== sessionGeneration) {
        return;
      }
      const entry = messages[targetIndex];
      if (entry === undefined) {
        return;
      }
      visible += delta;
      const html = markdownStream.append(delta);
      messages[targetIndex] = {
        ...entry,
        content: visible,
        toolBlocks: toolBlocks.slice(),
      };
      if (streamingText !== null) {
        streamingText.innerHTML = html;
        // 快速路径不整表重渲染：首字到达即把消息从 waiting 切到 streaming。
        const bubble = streamingText.parentElement;
        bubble?.setAttribute('data-status', 'streaming');
        // 首字出现后再补一条禁用的操作行（流式期间所有操作不可用）。
        if (
          bubble !== null &&
          visible.trim() !== '' &&
          bubble.querySelector('.lightink-reader-assistant-message-actions') === null
        ) {
          const entry = messages[targetIndex];
          if (entry !== undefined) {
            const actions = renderMessageActions(entry, targetIndex, 'streaming');
            if (actions !== null) {
              bubble.appendChild(actions);
            }
          }
        }
      }
      // 只有流式目标是末条时才贴底；中途续写不把视口拽到会话末尾。
      if (targetIndex === messages.length - 1) {
        scrollMessagesBottom();
      }
    };

    streaming = true;
    streamingIndex = targetIndex;
    editingIndex = null;
    editDraft = null;
    stopRequested = false;
    syncComposer();
    renderMessages();
    try {
      while (!disposed.value && generation === sessionGeneration && !stopRequested) {
        if (toolRoundTrips >= ASSISTANT_MAX_TOOL_ROUNDS) {
          toolLimitReached = true;
          break;
        }
        const request = buildAssistantChatRequest({
          systemPrompt: deps.systemPrompt?.() ?? t('reader.assistant.systemPrompt'),
          chapter: chapterAtStart,
          history: [...prior, ...loopTurns],
          userMessage: userMessageForRequest,
          // 续写指令不是用户提问：页码已随原用户轮进入会话，不再重复注入。
          page: continuing ? undefined : currentPageNumber(),
          // 会话工具清单进 ①：书架会话广告 library_*，编辑器只读会话为空，
          // 无会话时保持内置 query_book/save_to_book（阅读器旧行为）。
          ...(session !== null ? { tools: session.tools } : {}),
        });
        contextTruncated = request.truncated;
        const done = await streamAssistantChat(
          request,
          onDelta,
          {
            ...streamDeps,
            onStart: (abort) => {
              abortActive = abort;
              streamDeps.onStart?.(abort);
            },
          },
        );
        abortActive = null;
        if (disposed.value || generation !== sessionGeneration || stopRequested) {
          break;
        }
        let calls = [...done.toolCalls];
        if (calls.length === 0 && session !== null && session.tools.length > 0) {
          const embedded = extractEmbeddedToolCalls(visible);
          const known = embedded.calls.filter((call) =>
            session.tools.some((tool) => tool.name === call.name),
          );
          if (known.length > 0) {
            calls = known;
            visible = embedded.cleaned;
            const entry = messages[targetIndex];
            if (entry !== undefined) {
              messages[targetIndex] = { ...entry, content: visible };
            }
          }
        }
        if (calls.length === 0) {
          if (
            !nudgedTool &&
            session !== null &&
            session.tools.length > 0 &&
            shouldNudgeToolCall(userMessage, visible)
          ) {
            nudgedTool = true;
            loopTurns.push({ role: 'assistant', content: visible });
            loopTurns.push({
              role: 'user',
              content: userMessage,
            });
            visible = '';
            markdownStream = createAssistantMarkdownStream();
            const entry = messages[targetIndex];
            if (entry !== undefined) {
              messages[targetIndex] = { ...entry, content: '' };
            }
            // 下一轮把纠正放在末尾用户消息里，模型才会真正调用工具。
            userMessageForRequest = BOOK_SOURCE_TOOL_NUDGE;
            continue;
          }
          break;
        }
        if (toolRoundTrips >= ASSISTANT_MAX_TOOL_ROUNDS) {
          toolLimitReached = true;
          break;
        }
        loopTurns.push({
          role: 'assistant',
          content: '',
          toolCalls: calls,
        });
        // 先渲染运行中 chip，执行结束后按 id 原位更新为完成/失败。
        for (const call of calls) {
          toolBlocks.push({ id: call.id, name: call.name, arguments: call.arguments });
        }
        const runningEntry = messages[targetIndex];
        if (runningEntry !== undefined) {
          messages[targetIndex] = {
            ...runningEntry,
            toolBlocks: toolBlocks.slice(),
            content: visible,
          };
          renderMessages();
        }
        const executed =
          session === null
            ? calls.map((call) => ({
                id: call.id,
                name: call.name,
                arguments: call.arguments,
                result: JSON.stringify({
                  ok: false,
                  error: 'tools_unavailable',
                  message: '工具执行不可用。',
                }),
              }))
            : await executeToolCalls(session, calls);
        if (disposed.value || generation !== sessionGeneration || stopRequested) {
          break;
        }
        for (const block of executed) {
          const at = toolBlocks.findIndex((existing) => existing.id === block.id);
          if (at >= 0) {
            toolBlocks[at] = block;
          } else {
            toolBlocks.push(block);
          }
          loopTurns.push({
            role: 'tool',
            content: stripAssistantPendingConfirmations(block.result),
            toolCallId: block.id,
            name: block.name,
          });
        }
        const queuedConfirmation = enqueuePendingConfirmations(session, executed);
        const entry = messages[targetIndex];
        if (entry !== undefined) {
          messages[targetIndex] = { ...entry, toolBlocks: toolBlocks.slice(), content: visible };
          renderMessages();
        }
        toolRoundTrips += 1;
        // 确认卡片已经在等用户。再让模型继续，它会把「待确认」当成失败并重复调用。
        if (queuedConfirmation && permissionMode !== 'yolo') {
          break;
        }
        // 搜索失败或没有命中就停。否则模型会反复改规则、再保存、再搜索。
        if (bookSourceSearchShouldStop(executed)) {
          break;
        }
        // 下载缺参数或书源对不上时，再叫也补不出书名和地址。
        if (bookSourceDownloadShouldStop(executed)) {
          break;
        }
        // 同一地址再抓，或已经抓过两次，就停。第一次读完要继续，模型才能下载或改规则。
        if (bookSourceFetchShouldStop(executed, seenFetchUrls, fetchCount)) {
          break;
        }
        for (const block of executed) {
          if (block.name !== 'book_source_fetch') {
            continue;
          }
          fetchCount += 1;
          const url = fetchFinalUrl(block);
          if (url !== null) {
            seenFetchUrls.add(url);
          }
        }
      }
      const entry = messages[targetIndex];
      if (entry !== undefined && !disposed.value && generation === sessionGeneration) {
        const stopped = stopRequested;
        messages[targetIndex] = {
          ...entry,
          content: visible,
          toolBlocks: toolBlocks.slice(),
          contextTruncated,
          toolLimitReached,
          ...(stopped
            ? { error: t('reader.assistant.stopped'), stopped: true }
            : { error: undefined }),
        };
      }
    } catch (error) {
      const entry = messages[targetIndex];
      if (entry !== undefined && !disposed.value && generation === sessionGeneration) {
        const aborted = stopRequested || isAbortError(error);
        if (!aborted && options.fallback !== undefined) {
          // 重新生成/继续失败：保留原文本与工具块，回落 error + 重试（ADR-3）。
          messages[targetIndex] = restoreAssistantMessage(
            options.fallback,
            assistantAiErrorMessage(t, error, aiMissing),
          );
        } else {
          messages[targetIndex] = {
            ...entry,
            content: visible,
            toolBlocks: toolBlocks.slice(),
            contextTruncated,
            toolLimitReached,
            error: aborted ? t('reader.assistant.stopped') : assistantAiErrorMessage(t, error, aiMissing),
            ...(aborted ? { stopped: true } : {}),
          };
        }
      }
    } finally {
      if (generation === sessionGeneration) {
        streaming = false;
        streamingIndex = null;
        abortActive = null;
        streamingText = null;
        // 停止/中断直接 break 时,已展示但拿不到结果的工具 chip 定格为「已停止」,
        // 不永远停在「运行中」(正常完成时所有块都有结果,这里是 no-op)。
        let unfinished = false;
        for (let i = 0; i < toolBlocks.length; i += 1) {
          const block = toolBlocks[i]!;
          if (block.stopped !== true && (block.result === undefined || block.result === '')) {
            toolBlocks[i] = { ...block, stopped: true };
            unfinished = true;
          }
        }
        if (unfinished) {
          const entry = messages[targetIndex];
          if (entry !== undefined) {
            messages[targetIndex] = { ...entry, toolBlocks: toolBlocks.slice() };
          }
        }
        if (!disposed.value) {
          renderMessages();
          syncComposer();
          persistHistory();
        }
      }
    }
  };

  const appendExchange = (user: PanelMessage): void => {
    if (streaming) {
      return;
    }
    historyEpoch += 1;
    ensureActiveConversation();
    const assistant: PanelMessage = {
      role: 'assistant',
      content: '',
      createdAt: Date.now(),
    };
    messages.push(user, assistant);
    void runStream(messages.length - 1);
  };

  let sendGate = false;

  const ask = (
    content: string,
    action?: AssistantQuickAction,
    suggestionTurn = false,
  ): boolean => {
    const question = content.trim();
    const quote = attachedQuote.trim();
    // 编辑态是会话级互斥：composer 发送与快捷动作都必须让位给编辑草稿。
    if (
      (question === '' && quote === '') ||
      !aiConfigured ||
      streaming ||
      sendGate ||
      editingIndex !== null
    ) {
      return false;
    }
    sendGate = true;
    void (async () => {
      try {
        await ensureHistory();
        if (disposed.value || !aiConfigured || streaming) {
          return;
        }
        const payload = composeQuotedUserContent(quote, question);
        attachedQuote = '';
        renderQuoteChip();
        syncQuoteButton();
        syncContextBar();
        appendExchange({
          role: 'user',
          content: payload,
          createdAt: Date.now(),
          ...(action !== undefined ? { action } : {}),
          ...(suggestionTurn ? { suggestionTurn: true } : {}),
        });
      } finally {
        sendGate = false;
      }
    })();
    return true;
  };

  const runPanelAction = (action: AssistantPanelAction): void => {
    if (!aiConfigured || streaming || sendGate) {
      return;
    }
    if (action.requiresContext) {
      const chapter = chapterSource();
      if (chapter === null || chapter.text.trim() === '') {
        return;
      }
    }
    ask(action.prompt, action.historyAction, action.suggestion === true);
  };

  const runQuickAction = (action: AssistantQuickAction, quote?: string): void => {
    if (!aiConfigured || streaming || sendGate) {
      return;
    }
    if (action === 'explain' || action === 'summarize') {
      const instruction = t(assistantPromptKey(action));
      ask(assistantActionContent(action, instruction, quote ?? ''), action);
      return;
    }
    const chapter = chapterSource();
    if (chapter === null || chapter.text.trim() === '') {
      return;
    }
    ask(t(assistantPromptKey(action)), action);
  };

  /** 复制某条助手消息的 Markdown 原文（R5）：成功 1.5s「已复制」、失败内联提示，不写历史。 */
  const copyMessageAt = async (index: number): Promise<void> => {
    const message = messages[index];
    if (message === undefined || message.role !== 'assistant') {
      return;
    }
    const text = message.content;
    let ok = false;
    try {
      ok = await writeClipboardText(text);
    } catch {
      ok = false;
    }
    if (disposed.value) {
      return;
    }
    clearCopyNoticeTimer();
    copyNotice = { index, ok };
    renderMessages();
    if (ok) {
      copyNoticeTimer = window.setTimeout(() => {
        copyNoticeTimer = null;
        if (disposed.value) {
          return;
        }
        if (copyNotice !== null && copyNotice.index === index && copyNotice.ok) {
          copyNotice = null;
          renderMessages();
        }
      }, ASSISTANT_COPY_FEEDBACK_MS);
    }
  };

  /**
   * 重跑某条助手消息（与 retry 共用装配）：`retry` 原位重发该轮用户消息；
   * `regenerate` 先移除该条之后的会话，再以该条对应用户消息重新请求并替换。
   */
  const restartAt = (index: number, mode: 'retry' | 'regenerate'): void => {
    const entry = messages[index];
    if (
      entry === undefined ||
      entry.role !== 'assistant' ||
      streaming ||
      sendGate ||
      editingIndex !== null
    ) {
      return;
    }
    sendGate = true;
    void (async () => {
      try {
        await ensureHistory();
        if (disposed.value || streaming) {
          return;
        }
        const current = messages[index];
        if (current === undefined || current.role !== 'assistant') {
          return;
        }
        historyEpoch += 1;
        if (mode === 'regenerate') {
          // 该条之后的会话失去承接：与编辑重发同规则一并移除，被移除轮次的待确认条目同步作废。
          const removed = messages.slice(index + 1);
          messages = messages.slice(0, index + 1);
          messages[index] = { role: 'assistant', content: '', createdAt: current.createdAt };
          dropPendingForRemovedTurns(removed);
        } else {
          messages[index] = { role: 'assistant', content: '', createdAt: current.createdAt };
        }
        void runStream(index, mode === 'regenerate' ? { mode, fallback: current } : {});
      } finally {
        sendGate = false;
      }
    })();
  };

  const retryAt = (index: number): void => {
    restartAt(index, 'retry');
  };

  const regenerateAt = (index: number): void => {
    restartAt(index, 'regenerate');
  };

  /** 继续生成：只对本次运行内被停止且已有文本的消息开放（ADR-3）。 */
  const continueAt = (index: number): void => {
    const entry = messages[index];
    if (
      entry === undefined ||
      entry.role !== 'assistant' ||
      entry.stopped !== true ||
      entry.content.trim() === '' ||
      streaming ||
      sendGate ||
      editingIndex !== null
    ) {
      return;
    }
    sendGate = true;
    void (async () => {
      try {
        await ensureHistory();
        if (disposed.value || streaming) {
          return;
        }
        const current = messages[index];
        if (
          current === undefined ||
          current.role !== 'assistant' ||
          current.stopped !== true ||
          current.content.trim() === ''
        ) {
          return;
        }
        historyEpoch += 1;
        // 保留文本与工具块，清掉停止/失败态，让增量追加在已有内容之后。
        messages[index] = {
          role: 'assistant',
          content: current.content,
          createdAt: current.createdAt,
          ...(current.toolBlocks !== undefined && current.toolBlocks.length > 0
            ? { toolBlocks: current.toolBlocks }
            : {}),
          ...(current.contextTruncated === true ? { contextTruncated: true } : {}),
        };
        void runStream(index, { mode: 'continue', fallback: current });
      } finally {
        sendGate = false;
      }
    })();
  };

  const switchConversation = (id: string): void => {
    if (id === store.activeId) {
      setHistoryOpen(false);
      return;
    }
    if (streaming) {
      abortStream();
    }
    store = setAssistantConversationMessages(store, store.activeId, persistableMessages(messages));
    store = switchAssistantConversation(store, id);
    loadActiveMessages();
    persistHistory();
    setHistoryOpen(false);
  };

  const removeConversation = (id: string): void => {
    if (streaming && id === store.activeId) {
      abortStream();
    }
    if (id === store.activeId) {
      store = setAssistantConversationMessages(store, id, persistableMessages(messages));
    }
    store = deleteAssistantConversation(store, id);
    loadActiveMessages();
    persistHistory();
    if (!historyPane.hidden) {
      renderHistoryList();
    }
  };

  const startNewConversation = (focusAfter = false): void => {
    if (streaming) {
      abortStream();
    }
    void ensureHistory().then(() => {
      if (disposed.value) {
        return;
      }
      if (streaming) {
        abortStream();
      }
      const hasUserTurn = messages.some(
        (message) => message.role === 'user' && message.content.trim() !== '',
      );
      if (hasUserTurn) {
        if (store.activeId !== '') {
          store = setAssistantConversationMessages(
            store,
            store.activeId,
            persistableMessages(messages),
          );
        }
        store = createAssistantConversation(store);
        loadActiveMessages();
        persistHistory();
      }
      setHistoryOpen(false);
      // header 一级入口点击后把焦点交给输入区，一步进入可提问状态。
      if (focusAfter) {
        focusComposerInput();
      }
    });
  };

  composer.addEventListener('submit', (event) => {
    event.preventDefault();
    if (ask(input.value)) {
      input.value = '';
      resizeInput();
    }
  });
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || isImeComposing(event)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (ask(input.value)) {
      input.value = '';
      resizeInput();
    }
  });
  input.addEventListener('input', () => {
    resizeInput();
    syncComposer();
  });
  quoteButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const quote = currentSelectionText();
    if (quote === '') {
      syncQuoteButton();
      return;
    }
    attachedQuote = quote;
    renderQuoteChip();
    syncQuoteButton();
    syncContextBar();
    input.focus();
  });
  quoteChipClear.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    attachedQuote = '';
    renderQuoteChip();
    syncQuoteButton();
    syncContextBar();
    input.focus();
  });
  // 上下文条移除/恢复本章：只改面板会话态，请求在下一轮生效；反馈常驻可辨识。
  contextChapterToggle.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    chapterIncluded = !chapterIncluded;
    chapterFeedback = chapterIncluded ? 'included' : 'excluded';
    syncContextBar();
    syncActionButtons();
  });
  contextSelectionClear.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    attachedQuote = '';
    renderQuoteChip();
    syncQuoteButton();
    syncContextBar();
    input.focus();
  });
  stop.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!streaming) {
      return;
    }
    stopRequested = true;
    abortActive?.();
    for (const cancel of downloadCancels.values()) {
      cancel();
    }
    downloadCancels.clear();
    cancelActiveDownload();
    const targetIndex = streamingIndex ?? messages.length - 1;
    const last = messages[targetIndex];
    if (last?.role === 'assistant') {
      const toolBlocks = (last.toolBlocks ?? []).map((block) =>
        block.stopped === true || (block.result !== undefined && block.result !== '')
          ? block
          : { ...block, stopped: true },
      );
      messages[targetIndex] = {
        ...last,
        error: last.error ?? t('reader.assistant.stopped'),
        stopped: true,
        ...(toolBlocks.length > 0 ? { toolBlocks } : {}),
      };
    }
    sessionGeneration += 1;
    streaming = false;
    streamingIndex = null;
    abortActive = null;
    streamingText = null;
    renderMessages();
    syncComposer();
    persistHistory();
  });
  jumpBottom.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    stickToBottom = true;
    scrollMessagesBottom(true);
  });
  messagesHost.addEventListener('scroll', () => {
    updateStickFromScroll();
  });
  messagesHost.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const locator = target.closest('a[data-chapter], a[data-page]');
    if (locator instanceof HTMLAnchorElement) {
      event.preventDefault();
      event.stopPropagation();
      deps.jumpToLocator?.(
        locatorTarget(
          locator.dataset.chapter,
          locator.dataset.page,
          locator.textContent ?? '',
        ),
      );
      return;
    }
    const link = target.closest('a[href]');
    if (link instanceof HTMLAnchorElement && /^(https?:)/i.test(link.getAttribute('href') ?? '')) {
      event.preventDefault();
      event.stopPropagation();
      deps.openExternalLink?.(link.href);
    }
  });

  close.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    dismissPanel();
  });
  historyToggle.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    setHistoryOpen(historyPane.hidden);
    focusCurrentPane();
  });
  newConversationButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    startNewConversation(true);
  });
  wizardButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    (deps.openAiWizard ?? defaultOpenAiWizard)();
  });
  settingsButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    closePanel();
    deps.openSettings();
  });

  const mountPanel = (): void => {
    const host = deps.host();
    (surface.mount ?? defaultAssistantMount)(root, host);
  };

  const pinPanel = (): void => {
    const host = deps.host();
    surface.pin?.(root, host);
  };

  const unpinPanel = (): void => {
    surface.unpin?.(root);
  };

  let themeObserver: MutationObserver | null = null;

  const syncTheme = (): void => {
    try {
      syncAssistantHostTheme(root, deps.host());
    } catch {
      // 宿主已拆掉时保留上一次抄到的令牌。
    }
  };

  const watchTheme = (): void => {
    themeObserver?.disconnect();
    if (typeof MutationObserver !== 'function') {
      return;
    }
    const observer = new MutationObserver(() => {
      if (!disposed.value && !root.hidden) {
        syncTheme();
      }
    });
    themeObserver = observer;
    const options: MutationObserverInit = {
      attributes: true,
      attributeFilter: ['style', 'data-library-theme', 'data-reader-theme', 'data-theme'],
    };
    try {
      observer.observe(deps.host(), options);
    } catch {
      // 宿主不可观察时，打开时的一次抄写仍然有效。
    }
    observer.observe(document.documentElement, options);
  };

  const positionPanel = (): void => {
    mountPanel();
    syncTheme();
    pinPanel();
  };

  let returnTo: HTMLElement | null = null;
  let observer: ResizeObserver | null = null;
  const focusCurrentPane = (): void => {
    if (root.hidden || disposed.value || hasActiveModalOverlay()) return;
    if (surfaceTouchMode()) root.focus({ preventScroll: true });
    else if (!aiConfigured) wizardButton.focus({ preventScroll: true });
    else if (!historyPane.hidden) conversations.focus();
    else if (editingIndex === null) focusComposerInput();
  };

  const dismissPanel = (): void => {
    if (surface.requestClose) surface.requestClose();
    else closePanel();
  };

  const onPanelKey = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || root.hidden || isImeComposing(event)) return;
    const inside = event.target instanceof Node && root.contains(event.target);
    if (!inside && event.target !== document && event.target !== document.body) return;
    if (hasActiveModalOverlay()) return;
    if (event.key === 'Tab' && (surfaceTouchMode() || window.innerWidth <= 640)) {
      containTabKey(event, root);
    }
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (hideModeMenu(true)) return;
    if (!historyPane.hidden) {
      if (conversations.dismissStep()) return;
      setHistoryOpen(false);
      focusCurrentPane();
    } else if (editingIndex !== null) {
      cancelEditAt(editingIndex);
    } else {
      dismissPanel();
    }
  };

  const watchNavigation = (): void => {
    window.addEventListener('keydown', onPanelKey, true);
    if (typeof ResizeObserver === 'undefined' || observer) return;
    observer = new ResizeObserver(() => {
      if (root.hidden || disposed.value) return;
      if (!surfaceTouchMode()) pinPanel();
      resizeInput();
      if (messages.length > 0 && stickToBottom) scrollMessagesBottom();
    });
    observer.observe(deps.host());
    observer.observe(root);
  };
  const releaseNavigation = (): void => {
    window.removeEventListener('keydown', onPanelKey, true);
    observer?.disconnect();
    observer = null;
    if ((root.contains(document.activeElement) || document.activeElement === document.body)
      && returnTo?.isConnected && !hasActiveModalOverlay()) {
      const trigger = returnTo;
      trigger.focus({ preventScroll: true });
      // Releasing the reserved width can bring a toolbar action out of overflow.
      window.requestAnimationFrame?.(() => {
        if (root.hidden && (document.activeElement === document.body || root.contains(document.activeElement))
            && !hasActiveModalOverlay()) {
          trigger.focus({ preventScroll: true });
        }
      });
    }
    returnTo = null;
  };

  const openPanel = (): void => {
    if (root.hidden || !root.hasAttribute('data-open')) {
      returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setHistoryOpen(false);
    }
    root.hidden = false;
    positionPanel();
    watchTheme();
    void ensureHistory();
    void refreshConfig();
    applyConfiguredView();
    renderMessages();
    renderHistoryList();
    renderPendingConfirmations();
    resizeInput();
    revealSheet(root);
    watchNavigation();
    focusCurrentPane();
  };

  const closePanel = (): void => {
    setHistoryOpen(false);
    hideModeMenu();
    themeObserver?.disconnect();
    themeObserver = null;
    if (surfaceTouchMode()) {
      releaseNavigation();
      concealSheet(root, () => {
        root.hidden = true;
        unpinPanel();
      });
      return;
    }
    delete root.dataset.open;
    root.hidden = true;
    unpinPanel();
    // Docking can move the reader trigger into More. Restore the full bar first.
    releaseNavigation();
  };

  void refreshConfig();

  return {
    element: root,
    open: openPanel,
    close: closePanel,
    isVisible: () => !root.hidden,
    askWithSelection(action, quote) {
      openPanel();
      void ensureHistory().then(() => {
        if (!disposed.value) {
          runQuickAction(action, quote);
        }
      });
    },
    destroy() {
      disposed.value = true;
      releaseNavigation();
      streaming = false;
      streamingIndex = null;
      stopRequested = true;
      abortActive?.();
      abortActive = null;
      streamingText = null;
      chapterIncluded = true;
      chapterFeedback = null;
      clearCopyNoticeTimer();
      removeModeMenuOutsideDismiss?.();
      if (typeof document !== 'undefined') {
        document.removeEventListener(ASSISTANT_AI_CONFIGURED_EVENT, onAiConfiguredEvent);
        document.removeEventListener('selectionchange', onSelectionChange);
      }
      delete root.dataset.open;
      root.hidden = true;
      themeObserver?.disconnect();
      themeObserver = null;
      unpinPanel();
      root.remove();
    },
  };
}
