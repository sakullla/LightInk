/** Versioned annotation data (v3) and per-document write serialization. */

export type AnnotationKind = 'highlight' | 'bookmark' | 'note';

/** Current flow highlight yellow; missing or illegal stored colors resolve here. */
export const DEFAULT_ANNOTATION_COLOR = '#f2d675';

/** Closed highlight palette. First entry is the historical default yellow. */
export const ANNOTATION_COLORS = [
  DEFAULT_ANNOTATION_COLOR,
  '#86c28b',
  '#7eb6d9',
  '#f4a0b4',
] as const;

export type AnnotationColor = (typeof ANNOTATION_COLORS)[number];

/**
 * i18n key for each palette swatch, aligned by index with ANNOTATION_COLORS.
 * Used for accessible names / tooltips so a screen reader hears "Yellow"
 * instead of a bare hex code, and export can print a friendly color name.
 */
export const ANNOTATION_COLOR_KEYS = [
  'annotation.color.yellow',
  'annotation.color.green',
  'annotation.color.blue',
  'annotation.color.pink',
] as const;

type AnnotationColorKey = (typeof ANNOTATION_COLOR_KEYS)[number];

/** Resolve a palette hex to its i18n key; unknown hex falls back to the first swatch. */
export function annotationColorKey(color: string): AnnotationColorKey {
  const index = ANNOTATION_COLORS.indexOf(color as AnnotationColor);
  return ANNOTATION_COLOR_KEYS[Math.max(0, index)];
}

const ANNOTATION_COLOR_SET: ReadonlySet<string> = new Set(ANNOTATION_COLORS);

export interface TextQuoteAnchor {
  start: number;
  end: number;
  quote: string;
  prefix: string;
  suffix: string;
}

export interface FlowLocator extends TextQuoteAnchor {
  format: 'flow';
  chapter: number;
}

export interface TextLocator extends TextQuoteAnchor {
  format: 'text';
  /** Chapter index when the TXT is split like a spine. */
  chapter?: number;
}

export interface PdfLocator {
  format: 'pdf';
  page: number;
  quote: string;
  /**
   * 文字级锚点（PDF 文本层高亮用，偏移/上下文相对该页拼接文本）。
   * 可选：页码级书签/笔记无此字段，照旧加载。
   */
  anchor?: TextQuoteAnchor;
}

export interface CbzLocator {
  format: 'cbz';
  page: number;
}

export type Locator = FlowLocator | TextLocator | PdfLocator | CbzLocator;

export interface Annotation {
  readonly id: string;
  readonly kind: AnnotationKind;
  readonly locator: Locator;
  /** Kept at the annotation level for sidebar display. */
  readonly quote?: string;
  readonly note?: string;
  /** Optional highlight color; omitted records resolve to DEFAULT_ANNOTATION_COLOR. */
  readonly color?: AnnotationColor;
  readonly createdAt: number;
  /** Last edit time for last-write-wins sync. Missing records use createdAt. */
  readonly updatedAt?: number;
  /**
   * Tombstone clock for record-level sync: a deleted annotation keeps its id so
   * the deletion converges across devices instead of resurrecting.
   */
  readonly deletedAt?: number;
}

export interface AnnotationQuery {
  readonly query?: string;
  readonly kind?: AnnotationKind;
  readonly color?: string;
}

interface AnnotationFileV3 {
  version: 3;
  annotations: Annotation[];
}

const KINDS: ReadonlySet<AnnotationKind> = new Set(['highlight', 'bookmark', 'note']);

function isNonNegativeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isTextAnchor(value: Record<string, unknown>): boolean {
  return (
    isNonNegativeInteger(value.start) &&
    isNonNegativeInteger(value.end) &&
    (value.end as number) >= (value.start as number) &&
    typeof value.quote === 'string' &&
    typeof value.prefix === 'string' &&
    typeof value.suffix === 'string'
  );
}

function isLocator(value: unknown): value is Locator {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const locator = value as Record<string, unknown>;
  switch (locator.format) {
    case 'flow':
      return isNonNegativeInteger(locator.chapter) && isTextAnchor(locator);
    case 'text':
      return (
        isTextAnchor(locator) &&
        (locator.chapter === undefined || isNonNegativeInteger(locator.chapter))
      );
    case 'pdf':
      return (
        isNonNegativeInteger(locator.page) &&
        (locator.page as number) >= 1 &&
        typeof locator.quote === 'string' &&
        // anchor 可选：存在时必须结构合规，缺失（页码级定位）照旧通过。
        (locator.anchor === undefined ||
          (typeof locator.anchor === 'object' &&
            locator.anchor !== null &&
            isTextAnchor(locator.anchor as Record<string, unknown>)))
      );
    case 'cbz':
      return isNonNegativeInteger(locator.page) && (locator.page as number) >= 1;
    default:
      return false;
  }
}

function readColor(value: unknown): AnnotationColor | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const normalized = value.trim().toLowerCase();
  return ANNOTATION_COLOR_SET.has(normalized) ? (normalized as AnnotationColor) : undefined;
}

function readTimestamp(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

const CONTENT_HASH_PATTERN = /^[0-9a-f]{16}$/;

function isContentHashKey(value: string): boolean {
  return CONTENT_HASH_PATTERN.test(value);
}

/** Resolve a stored or missing color to the closed palette (illegal → default yellow). */
export function resolveAnnotationColor(color: string | undefined): AnnotationColor {
  return readColor(color) ?? DEFAULT_ANNOTATION_COLOR;
}

function annotationSearchText(annotation: Annotation): string {
  const parts: string[] = [];
  if (annotation.quote !== undefined && annotation.quote !== '') {
    parts.push(annotation.quote);
  }
  if (annotation.note !== undefined && annotation.note !== '') {
    parts.push(annotation.note);
  }
  const locator = annotation.locator;
  if ('quote' in locator && locator.quote !== '' && locator.quote !== annotation.quote) {
    parts.push(locator.quote);
  }
  return parts.join('\n');
}

/** Client-side notebook query over live records (tombstones never surface). */
export function filterAnnotations(
  annotations: readonly Annotation[],
  query: AnnotationQuery = {},
): Annotation[] {
  const text = query.query?.trim().toLowerCase() ?? '';
  const color =
    query.color === undefined || query.color.trim() === ''
      ? undefined
      : resolveAnnotationColor(query.color);
  return annotations.filter((annotation) => {
    if (annotation.deletedAt !== undefined) {
      return false;
    }
    if (query.kind !== undefined && annotation.kind !== query.kind) {
      return false;
    }
    if (color !== undefined) {
      if (annotation.kind !== 'highlight') {
        return false;
      }
      if (resolveAnnotationColor(annotation.color) !== color) {
        return false;
      }
    }
    if (text === '') {
      return true;
    }
    return annotationSearchText(annotation).toLowerCase().includes(text);
  });
}

/** Last-write-wins clock: explicit updatedAt, otherwise createdAt. */
export function annotationUpdatedAt(annotation: Annotation): number {
  return typeof annotation.updatedAt === 'number' && Number.isFinite(annotation.updatedAt)
    ? annotation.updatedAt
    : annotation.createdAt;
}

/** Replace the note on one record; unknown id leaves the collection unchanged. */
export function updateAnnotationNote(
  annotations: readonly Annotation[],
  id: string,
  note: string,
): Annotation[] {
  return annotations.map((annotation) =>
    annotation.id === id ? { ...annotation, note, updatedAt: Date.now() } : annotation,
  );
}

/**
 * Tombstone one record by id (deletion must survive sync merges, so the row is
 * kept with a deletedAt clock instead of being dropped); unknown id leaves the
 * collection unchanged.
 */
export function removeAnnotation(
  annotations: readonly Annotation[],
  id: string,
): Annotation[] {
  return annotations.map((annotation) => {
    if (annotation.id !== id || annotation.deletedAt !== undefined) {
      return annotation;
    }
    const now = Date.now();
    return { ...annotation, updatedAt: now, deletedAt: now };
  });
}

/**
 * Restore a previously removed annotation snapshot by id (Undo path, ADR-4):
 * clears deletedAt and advances updatedAt strictly past the prior clock so
 * mergeAnnotations LWW converges to the restored live record across devices.
 */
export function restoreAnnotation(
  annotations: readonly Annotation[],
  snapshot: Annotation,
  now: number = Date.now(),
): Annotation[] {
  const existing = annotations.find((annotation) => annotation.id === snapshot.id);
  const prevClock = Math.max(
    annotationUpdatedAt(snapshot),
    existing === undefined ? 0 : annotationUpdatedAt(existing),
  );
  const nextUpdatedAt = Math.max(now, prevClock + 1);
  const { deletedAt: _dropped, ...base } = snapshot;
  const restored: Annotation = {
    ...base,
    updatedAt: nextUpdatedAt,
  };
  if (existing === undefined) {
    return [...annotations, restored];
  }
  return annotations.map((annotation) => (annotation.id === snapshot.id ? restored : annotation));
}

/**
 * Merge two per-document annotation lists (production sync path). Same id keeps
 * the newer updatedAt (createdAt fallback); tombstones participate in the clock
 * comparison and win ties against a live row (deletion never resurrects);
 * otherwise equal clocks keep the local row. Unique ids are unioned.
 */
export function mergeAnnotations(
  local: readonly Annotation[],
  remote: readonly Annotation[],
): Annotation[] {
  const winners = new Map<string, Annotation>();
  for (const annotation of local) {
    winners.set(annotation.id, annotation);
  }
  for (const annotation of remote) {
    const current = winners.get(annotation.id);
    if (current === undefined) {
      winners.set(annotation.id, annotation);
      continue;
    }
    const remoteClock = annotationUpdatedAt(annotation);
    const localClock = annotationUpdatedAt(current);
    const remoteWins =
      remoteClock > localClock ||
      (remoteClock === localClock &&
        annotation.deletedAt !== undefined &&
        current.deletedAt === undefined);
    if (remoteWins) {
      winners.set(annotation.id, annotation);
    }
  }
  const merged: Annotation[] = [];
  const seen = new Set<string>();
  for (const annotation of local) {
    const winner = winners.get(annotation.id);
    if (winner !== undefined) {
      merged.push(winner);
      seen.add(annotation.id);
    }
  }
  for (const annotation of remote) {
    if (seen.has(annotation.id)) {
      continue;
    }
    const winner = winners.get(annotation.id);
    if (winner !== undefined) {
      merged.push(winner);
      seen.add(annotation.id);
    }
  }
  return merged;
}

export type AnnotationsByHash = Readonly<Record<string, readonly Annotation[]>>;

/**
 * Merge annotation maps keyed by content hash. Invalid hash keys are skipped so
 * path-based identities never enter the sync document.
 */
export function mergeAnnotationsByHash(
  local: AnnotationsByHash,
  remote: AnnotationsByHash,
): Record<string, Annotation[]> {
  const merged: Record<string, Annotation[]> = {};
  const hashes = new Set([...Object.keys(local), ...Object.keys(remote)]);
  for (const hash of hashes) {
    if (!isContentHashKey(hash)) {
      continue;
    }
    merged[hash] = mergeAnnotations(local[hash] ?? [], remote[hash] ?? []);
  }
  return merged;
}

function isAnnotation(value: unknown): value is Annotation {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const annotation = value as Record<string, unknown>;
  return (
    typeof annotation.id === 'string' &&
    annotation.id.length > 0 &&
    typeof annotation.kind === 'string' &&
    KINDS.has(annotation.kind as AnnotationKind) &&
    isLocator(annotation.locator) &&
    typeof annotation.createdAt === 'number' &&
    Number.isFinite(annotation.createdAt) &&
    (annotation.quote === undefined || typeof annotation.quote === 'string') &&
    (annotation.note === undefined || typeof annotation.note === 'string')
  );
}

function fromParsedAnnotation(annotation: Annotation): Annotation {
  const color = readColor(annotation.color);
  const updatedAt = readTimestamp(annotation.updatedAt);
  const deletedAt = readTimestamp(annotation.deletedAt);
  return {
    id: annotation.id,
    kind: annotation.kind,
    locator: annotation.locator,
    quote: annotation.quote,
    note: annotation.note,
    createdAt: annotation.createdAt,
    ...(color === undefined ? {} : { color }),
    ...(updatedAt === undefined ? {} : { updatedAt }),
    ...(deletedAt === undefined ? {} : { deletedAt }),
  };
}

export function serializeAnnotations(annotations: readonly Annotation[]): string {
  const file: AnnotationFileV3 = { version: 3, annotations: [...annotations] };
  return JSON.stringify(file);
}

/**
 * Read the v3 envelope strictly. v1/v2 documents, corrupt JSON, and malformed
 * records are quietly treated as no annotations (never throws).
 */
export function parseAnnotations(json: string): Annotation[] {
  if (json === '') {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return [];
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return [];
  }
  const file = parsed as { version?: unknown; annotations?: unknown };
  if (file.version !== 3 || !Array.isArray(file.annotations)) {
    return [];
  }
  return file.annotations.filter(isAnnotation).map(fromParsedAnnotation);
}

/** Serialize writes per content hash and invalidate work not yet started after a document switch. */
export class AnnotationWriteQueue {
  private generation = 0;
  private readonly queues = new Map<string, Promise<boolean>>();

  invalidate(): void {
    this.generation += 1;
  }

  enqueue(
    contentHash: string,
    json: string,
    write: (contentHash: string, json: string) => Promise<void>,
    onError?: () => void,
  ): Promise<boolean> {
    const generation = this.generation;
    const previous = this.queues.get(contentHash) ?? Promise.resolve(true);
    const operation = previous
      .catch(() => false)
      .then(async () => {
        if (generation !== this.generation) {
          return false;
        }
        try {
          await write(contentHash, json);
          return generation === this.generation;
        } catch {
          if (generation === this.generation) {
            onError?.();
          }
          return false;
        }
      });
    this.queues.set(contentHash, operation);
    void operation.finally(() => {
      if (this.queues.get(contentHash) === operation) {
        this.queues.delete(contentHash);
      }
    });
    return operation;
  }
}
