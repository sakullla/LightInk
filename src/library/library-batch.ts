/**
 * Pure helpers for shelf multi-select (toggle, Shift range selection, pruning)
 * and fault-tolerant batch execution with structured outcome summaries (R2).
 */

export function toggleSelectionId(selected: ReadonlySet<string>, itemId: string): Set<string> {
  const next = new Set(selected);
  if (next.has(itemId)) {
    next.delete(itemId);
  } else {
    next.add(itemId);
  }
  return next;
}

/**
 * Selects the inclusive range between `anchorId` and `targetId` in `orderedIds`,
 * merged into `base` (when provided). Falls back to selecting `targetId` alone
 * if the anchor is absent or no longer present in `orderedIds`.
 */
export function selectRangeIds(
  orderedIds: readonly string[],
  anchorId: string | null,
  targetId: string,
  base: ReadonlySet<string> = new Set(),
): Set<string> {
  const next = new Set(base);
  const targetIndex = orderedIds.indexOf(targetId);
  if (targetIndex < 0) {
    return next;
  }
  const anchorIndex = anchorId === null ? -1 : orderedIds.indexOf(anchorId);
  if (anchorIndex < 0) {
    next.add(targetId);
    return next;
  }
  const start = Math.min(anchorIndex, targetIndex);
  const end = Math.max(anchorIndex, targetIndex);
  for (let index = start; index <= end; index += 1) {
    const id = orderedIds[index];
    if (id !== undefined) {
      next.add(id);
    }
  }
  return next;
}

export function pruneSelectionIds(
  selected: ReadonlySet<string>,
  validIds: ReadonlySet<string>,
): Set<string> {
  const next = new Set<string>();
  for (const id of selected) {
    if (validIds.has(id)) {
      next.add(id);
    }
  }
  return next;
}

export type BatchItemOutcome = 'succeeded' | 'skipped';

export interface BatchItemFailure {
  readonly id: string;
  readonly reason: string;
}

export interface BatchOperationResult {
  readonly succeeded: readonly string[];
  readonly failed: readonly BatchItemFailure[];
  readonly skipped: readonly string[];
}

function defaultReason(error: unknown): string {
  if (typeof error === 'string' && error.trim() !== '') return error.trim();
  if (error instanceof Error && error.message.trim() !== '') return error.message.trim();
  if (error !== null && typeof error === 'object') {
    const message = (error as Record<string, unknown>)['message'];
    if (typeof message === 'string' && message.trim() !== '') return message.trim();
  }
  return 'Unknown error';
}

/**
 * Runs a batch worker over `items` without aborting on individual failures.
 * Each item is classified as `succeeded`, `skipped`, or `failed`.
 */
export async function runBatchOperation<T extends { readonly id: string }>(
  items: readonly T[],
  worker: (item: T) => Promise<BatchItemOutcome | void> | BatchItemOutcome | void,
  formatReason: (error: unknown) => string = defaultReason,
): Promise<BatchOperationResult> {
  const succeeded: string[] = [];
  const failed: BatchItemFailure[] = [];
  const skipped: string[] = [];
  for (const item of items) {
    try {
      const outcome = await worker(item);
      if (outcome === 'skipped') {
        skipped.push(item.id);
      } else {
        succeeded.push(item.id);
      }
    } catch (error) {
      failed.push({ id: item.id, reason: formatReason(error) });
    }
  }
  return { succeeded, failed, skipped };
}

export interface BatchSummaryLabels {
  readonly succeeded: string;
  readonly skipped: string;
  readonly failed: string;
  readonly failedReason: string;
  readonly nothingChanged: string;
}

export interface FormattedBatchSummary {
  readonly message: string;
  readonly kind?: 'warning' | 'error';
  readonly detail?: string;
}

export function formatBatchSummary(
  actionLabel: string,
  result: BatchOperationResult,
  labels: BatchSummaryLabels,
): FormattedBatchSummary {
  const parts: string[] = [];
  if (result.succeeded.length > 0) {
    parts.push(labels.succeeded.replace('{count}', String(result.succeeded.length)));
  }
  if (result.skipped.length > 0) {
    parts.push(labels.skipped.replace('{count}', String(result.skipped.length)));
  }
  if (result.failed.length > 0) {
    parts.push(labels.failed.replace('{count}', String(result.failed.length)));
  }
  if (parts.length === 0) {
    return { message: `${actionLabel}: ${labels.nothingChanged}`, kind: 'warning' };
  }
  let message = `${actionLabel}: ${parts.join(' · ')}`;
  let detail: string | undefined;
  if (result.failed.length > 0) {
    const firstReason = result.failed[0]?.reason ?? '';
    if (firstReason !== '') {
      message = `${message} (${labels.failedReason.replace('{reason}', firstReason)})`;
    }
    detail = result.failed.map((entry) => `${entry.id}: ${entry.reason}`).join('\n');
  }
  const kind: 'warning' | 'error' | undefined =
    result.failed.length > 0
      ? result.succeeded.length > 0
        ? 'warning'
        : 'error'
      : result.skipped.length > 0
        ? 'warning'
        : undefined;
  return {
    message,
    ...(kind === undefined ? {} : { kind }),
    ...(detail === undefined ? {} : { detail }),
  };
}
