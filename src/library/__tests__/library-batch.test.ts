import { describe, expect, it } from 'vitest';

import {
  formatBatchSummary,
  pruneSelectionIds,
  runBatchOperation,
  selectRangeIds,
  toggleSelectionId,
} from '../library-batch.js';

describe('library-batch selection helpers', () => {
  it('toggles individual selection ids without mutating the input set', () => {
    const initial = new Set(['a']);
    const added = toggleSelectionId(initial, 'b');
    expect([...initial]).toEqual(['a']);
    expect([...added]).toEqual(['a', 'b']);
    const removed = toggleSelectionId(added, 'a');
    expect([...removed]).toEqual(['b']);
  });

  it('selects inclusive ranges in either direction and falls back when anchor is missing', () => {
    const order = ['b1', 'b2', 'b3', 'b4', 'b5'];
    expect([...selectRangeIds(order, 'b2', 'b4')]).toEqual(['b2', 'b3', 'b4']);
    expect([...selectRangeIds(order, 'b4', 'b2')]).toEqual(['b2', 'b3', 'b4']);
    expect([...selectRangeIds(order, 'missing', 'b3', new Set(['b1']))]).toEqual(['b1', 'b3']);
    expect([...selectRangeIds(order, null, 'b5')]).toEqual(['b5']);
  });

  it('prunes ids no longer visible or present', () => {
    const kept = pruneSelectionIds(new Set(['a', 'b', 'c']), new Set(['b', 'd']));
    expect([...kept]).toEqual(['b']);
  });
});

describe('runBatchOperation', () => {
  it('continues processing after individual failures and classifies succeeded/skipped/failed', async () => {
    const targets = [{ id: 'ok-1' }, { id: 'skip-1' }, { id: 'fail-1' }, { id: 'ok-2' }];
    const result = await runBatchOperation(targets, async (item) => {
      if (item.id === 'skip-1') return 'skipped';
      if (item.id === 'fail-1') throw new Error('disk full');
      return 'succeeded';
    });

    expect(result.succeeded).toEqual(['ok-1', 'ok-2']);
    expect(result.skipped).toEqual(['skip-1']);
    expect(result.failed).toEqual([{ id: 'fail-1', reason: 'disk full' }]);
  });

  it('formats human-readable summaries for success, partial failure, skipped, and all-failed', () => {
    const labels = {
      succeeded: '{count} succeeded',
      skipped: '{count} skipped',
      failed: '{count} failed',
      failedReason: '{reason}',
      nothingChanged: 'no items updated',
    };

    const partial = formatBatchSummary(
      'Keep offline',
      {
        succeeded: ['1', '2'],
        skipped: ['3'],
        failed: [{ id: '4', reason: 'network timeout' }],
      },
      labels,
    );
    expect(partial.kind).toBe('warning');
    expect(partial.message).toContain('2 succeeded');
    expect(partial.message).toContain('1 skipped');
    expect(partial.message).toContain('1 failed');
    expect(partial.message).toContain('network timeout');
    expect(partial.detail).toContain('4: network timeout');

    const allFailed = formatBatchSummary(
      'Remove',
      { succeeded: [], skipped: [], failed: [{ id: '1', reason: 'locked' }] },
      labels,
    );
    expect(allFailed.kind).toBe('error');

    const clean = formatBatchSummary(
      'Tag',
      { succeeded: ['1'], skipped: [], failed: [] },
      labels,
    );
    expect(clean.kind).toBeUndefined();
    expect(clean.detail).toBeUndefined();
  });
});
