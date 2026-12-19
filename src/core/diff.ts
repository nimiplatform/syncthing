/**
 * Line-by-line LCS diff engine and merge builder for Syncthing `.sync-conflict-*` resolution.
 */

export type DiffRowKind = 'context' | 'removed' | 'added' | 'modified';

export interface SideBySideDiffRow {
  readonly kind: DiffRowKind;
  readonly leftLineNum: number | null;
  readonly leftText: string;
  readonly rightLineNum: number | null;
  readonly rightText: string;
}

export interface ConflictDiffSummary {
  readonly rows: readonly SideBySideDiffRow[];
  readonly unchangedLines: number;
  readonly removedLines: number;
  readonly addedLines: number;
  readonly modifiedLines: number;
}

interface RawOp {
  readonly kind: 'equal' | 'delete' | 'insert';
  readonly leftLineNum: number | null;
  readonly rightLineNum: number | null;
  readonly text: string;
}

function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  return text.replace(/\r\n/g, '\n').split('\n');
}

function computeLcsOps(left: readonly string[], right: readonly string[]): RawOp[] {
  const m = left.length;
  const n = right.length;
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));

  for (let i = m - 1; i >= 0; i -= 1) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    for (let j = n - 1; j >= 0; j -= 1) {
      if (left[i] === right[j]) {
        row[j] = (nextRow[j + 1] ?? 0) + 1;
      } else {
        const down = nextRow[j] ?? 0;
        const across = row[j + 1] ?? 0;
        row[j] = down >= across ? down : across;
      }
    }
  }

  const ops: RawOp[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (left[i] === right[j]) {
      ops.push({ kind: 'equal', leftLineNum: i + 1, rightLineNum: j + 1, text: left[i] ?? '' });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      ops.push({ kind: 'delete', leftLineNum: i + 1, rightLineNum: null, text: left[i] ?? '' });
      i += 1;
    } else {
      ops.push({ kind: 'insert', leftLineNum: null, rightLineNum: j + 1, text: right[j] ?? '' });
      j += 1;
    }
  }

  while (i < m) {
    ops.push({ kind: 'delete', leftLineNum: i + 1, rightLineNum: null, text: left[i] ?? '' });
    i += 1;
  }
  while (j < n) {
    ops.push({ kind: 'insert', leftLineNum: null, rightLineNum: j + 1, text: right[j] ?? '' });
    j += 1;
  }

  return ops;
}

/**
 * Computes paired side-by-side diff rows between a local file and its remote conflict copy.
 */
export function computeSideBySideDiff(
  localText: string,
  remoteText: string,
): ConflictDiffSummary {
  const leftLines = splitLines(localText);
  const rightLines = splitLines(remoteText);
  const ops = computeLcsOps(leftLines, rightLines);

  const rows: SideBySideDiffRow[] = [];
  let unchangedLines = 0;
  let removedLines = 0;
  let addedLines = 0;
  let modifiedLines = 0;

  let idx = 0;
  while (idx < ops.length) {
    const op = ops[idx]!;
    if (op.kind === 'equal') {
      unchangedLines += 1;
      rows.push({
        kind: 'context',
        leftLineNum: op.leftLineNum,
        leftText: op.text,
        rightLineNum: op.rightLineNum,
        rightText: op.text,
      });
      idx += 1;
      continue;
    }

    // Group adjacent delete + insert runs to pair modified lines cleanly side by side
    const deletes: RawOp[] = [];
    const inserts: RawOp[] = [];
    while (idx < ops.length && ops[idx]!.kind !== 'equal') {
      if (ops[idx]!.kind === 'delete') {
        deletes.push(ops[idx]!);
      } else {
        inserts.push(ops[idx]!);
      }
      idx += 1;
    }

    const maxPair = Math.max(deletes.length, inserts.length);
    for (let k = 0; k < maxPair; k += 1) {
      const del = deletes[k];
      const ins = inserts[k];
      if (del && ins) {
        modifiedLines += 1;
        rows.push({
          kind: 'modified',
          leftLineNum: del.leftLineNum,
          leftText: del.text,
          rightLineNum: ins.rightLineNum,
          rightText: ins.text,
        });
      } else if (del) {
        removedLines += 1;
        rows.push({
          kind: 'removed',
          leftLineNum: del.leftLineNum,
          leftText: del.text,
          rightLineNum: null,
          rightText: '',
        });
      } else if (ins) {
        addedLines += 1;
        rows.push({
          kind: 'added',
          leftLineNum: null,
          leftText: '',
          rightLineNum: ins.rightLineNum,
          rightText: ins.text,
        });
      }
    }
  }

  return {
    rows,
    unchangedLines,
    removedLines,
    addedLines,
    modifiedLines,
  };
}

/**
 * Produces a clean merged draft combining shared context, non-overlapping additions
 * from both sides, and clear paired lines where both local and remote diverged.
 */
export function buildSmartMergedContent(
  localText: string,
  remoteText: string,
  remoteLabel = 'Remote',
): string {
  const diff = computeSideBySideDiff(localText, remoteText);
  const mergedLines: string[] = [];

  for (const row of diff.rows) {
    if (row.kind === 'context') {
      mergedLines.push(row.leftText);
    } else if (row.kind === 'removed') {
      mergedLines.push(row.leftText);
    } else if (row.kind === 'added') {
      mergedLines.push(row.rightText);
    } else {
      mergedLines.push(row.leftText);
      if (row.rightText.trim() !== row.leftText.trim()) {
        mergedLines.push(`${row.rightText}  // merged from ${remoteLabel}`);
      }
    }
  }

  return mergedLines.join('\n');
}
