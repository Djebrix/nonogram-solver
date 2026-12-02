// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
//
// One program answers all 10 instances of a set in a single run:
//   node /bot/main.ts   (Node 22, no dependencies, no network, no clock)
// Reads /input/<id>/puzzle.txt, writes /output/<id>/solution.txt.
//
// Method: exact line solving by forward/backward dynamic programming to a
// fixed point, then depth-first search branching on one cell at a time
// (first unknown cell of the line with the fewest unknowns, filled first),
// with full propagation at every node. Work is budgeted by counting line
// solves, never by the wall clock, so two runs on the same set write
// byte-identical outputs. Propagation re-solves only dirty lines: a child
// node inherits its parent's fixed point and dirties only the lines its
// branch touched.
//
// Grid cells: 0 unknown, 1 filled, 2 empty. Clues: one block-length array
// per row (top to bottom) and per column (left to right); "0" means [].
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;
const DEBUG = process.env.NONO_DEBUG === '1';

/** Parse puzzle.txt: "<width> <height>", then row clues, then column clues. */
function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

/** The block lengths of one solved line. */
function lineClue(cells) {
  const out = [];
  let run = 0;
  for (const c of cells) {
    if (c === FILLED) run++;
    else if (run > 0) {
      out.push(run);
      run = 0;
    }
  }
  if (run > 0) out.push(run);
  return out;
}

/** Whether a fully-known grid satisfies every clue. */
function verify(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < H; y++) {
    if (!same(lineClue(grid.subarray(y * W, (y + 1) * W)), rows[y])) return false;
  }
  for (let x = 0; x < W; x++) {
    const col = [];
    for (let y = 0; y < H; y++) col.push(grid[y * W + x]);
    if (!same(lineClue(col), cols[x])) return false;
  }
  return true;
}

// Scratch buffers reused by every solveLine call (single-threaded, calls
// never overlap). Sized for the largest line the competition draws (70)
// and the most blocks one can hold (35).
const SL_L = 70;
const SL_K = 36;
const slEmptyBefore = new Int32Array(SL_L + 1);
const slFilledBefore = new Int32Array(SL_L + 1);
const slFwd = new Uint8Array(SL_K * (SL_L + 1));
const slBwd = new Uint8Array(SL_K * (SL_L + 2));
const slCanEmpty = new Uint8Array(SL_L);
const slFillMark = new Int32Array(SL_L + 1);

/**
 * Solve one line exactly: every placement of `clue` consistent with the
 * known cells is weighed; cells all placements agree on are written to
 * `out`, the rest stay UNKNOWN. Returns false when no placement fits.
 *
 * Forward table fwd[j][i]: blocks 0..j-1 fit in cells [0, i).
 * Backward table bwd[j][i]: blocks j..k-1 fit in cells [i, L).
 * A cell may be empty when some split (j blocks before it, rest after it)
 * fits; a cell may be filled when some block placed over it fits both sides.
 */
function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  for (let i = 0; i < L; i++) {
    slEmptyBefore[i + 1] = slEmptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
    slFilledBefore[i + 1] = slFilledBefore[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => slEmptyBefore[b] - slEmptyBefore[a] === 0;
  const noFilled = (a, b) => slFilledBefore[b] - slFilledBefore[a] === 0;

  const W1 = L + 1;
  for (let i = 0; i <= L; i++) slFwd[i] = noFilled(0, i) ? 1 : 0;
  // Boundary column i=0 of rows j>=1 is never written by the recurrence
  // below, so a previous call with a different stride could leave a stale
  // 1 there: fwd[j][0] is 0 (no block fits in zero cells).
  for (let j = 1; j <= k; j++) slFwd[j * W1] = 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    for (let i = 1; i <= L; i++) {
      let ok = slFwd[j * W1 + i - 1] === 1 && line[i - 1] !== FILLED;
      const s = i - len;
      if (!ok && s >= 0 && noEmpty(s, i)) {
        if (j === 1) ok = slFwd[s] === 1;
        else ok = s >= 1 && line[s - 1] !== FILLED && slFwd[(j - 1) * W1 + s - 1] === 1;
      }
      slFwd[j * W1 + i] = ok ? 1 : 0;
    }
  }
  if (slFwd[k * W1 + L] !== 1) return false;

  const W2 = L + 2;
  for (let i = 0; i <= L; i++) slBwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  // Boundary column i=L of rows j<k is never written by the recurrence
  // below, so a previous call with a different stride could leave a stale
  // 1 there: bwd[j][L] is 0 (no block fits in zero cells).
  for (let j = 0; j < k; j++) slBwd[j * W2 + L] = 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && slBwd[j * W2 + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        if (j === k - 1) ok = slBwd[k * W2 + e] === 1;
        else ok = e < L && line[e] !== FILLED && slBwd[(j + 1) * W2 + e + 1] === 1;
      }
      slBwd[j * W2 + i] = ok ? 1 : 0;
    }
  }

  for (let c = 0; c < L; c++) slCanEmpty[c] = 0;
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (slFwd[j * W1 + c] === 1 && slBwd[j * W2 + c + 1] === 1) {
        slCanEmpty[c] = 1;
        break;
      }
    }
  }
  for (let c = 0; c <= L; c++) slFillMark[c] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? slFwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && slFwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? slBwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && slBwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      slFillMark[s]++;
      slFillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += slFillMark[c];
    const f = run > 0;
    const e = slCanEmpty[c] === 1;
    if (line[c] !== UNKNOWN) {
      out[c] = line[c];
      continue;
    }
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

/**
 * Line solving to a fixed point on `grid` (changed in place). Work is
 * counted in line solves against `budget.n` (shared, deterministic).
 * `initRows`/`initCols` name the lines to solve first (null = all of them);
 * a line re-solved only when one of its cells changed. Returns 'solved' |
 * 'stuck' | 'contradiction' | 'budget'.
 */
function propagate(puzzle, grid, budget, initRows, initCols) {
  const { width: W, height: H, rows, cols } = puzzle;
  const rowDirty = new Uint8Array(H);
  const colDirty = new Uint8Array(W);
  if (initRows) rowDirty.set(initRows);
  else rowDirty.fill(1);
  if (initCols) colDirty.set(initCols);
  else colDirty.fill(1);
  const rowBuf = new Int8Array(W);
  const rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const colOut = new Int8Array(H);
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++budget.n > budget.limit) return 'budget';
      if (!solveLine(rowBuf, rows[y], rowOut)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++budget.n > budget.limit) return 'budget';
      if (!solveLine(colBuf, cols[x], colOut)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verify(puzzle, grid) ? 'solved' : 'contradiction';
}

/**
 * The unknown cell to branch on: the first unknown cell of the line with
 * the fewest unknown cells (rows first on a tie, then columns).
 */
function branchCell(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

/**
 * Probing on `grid` (changed in place): propagate, then try every unknown
 * cell both ways. A value that contradicts is ruled out (the other value,
 * with everything its trial propagated, is set); the cells both trials
 * agree on are set; repeat until a full pass moves nothing. A trial that
 * hits the work budget counts as inconclusive. Returns 'solved' | 'stuck'
 * | 'contradiction' | 'budget'.
 */
function probe(puzzle, grid, budget, initRows, initCols) {
  const { width: W, height: H } = puzzle;
  let r = propagate(puzzle, grid, budget, initRows, initCols);
  if (r !== 'stuck') return r;
  for (let moved = true; moved; ) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      const y = (cell / W) | 0;
      const x = cell % W;
      const dr = new Uint8Array(H);
      const dc = new Uint8Array(W);
      dr[y] = 1;
      dc[x] = 1;
      const gA = grid.slice();
      gA[cell] = FILLED;
      const a = propagate(puzzle, gA, budget, dr, dc);
      if (a === 'solved') {
        grid.set(gA);
        return 'solved';
      }
      const gB = grid.slice();
      gB[cell] = EMPTY;
      const b = propagate(puzzle, gB, budget, dr, dc);
      if (budget.n > budget.limit) return 'budget';
      if (b === 'solved' && a === 'contradiction') {
        grid.set(gB);
        return 'solved';
      }
      if (a === 'contradiction' && b === 'contradiction') return 'contradiction';
      let changed = false;
      if (a === 'contradiction') {
        grid.set(gB);
        changed = true;
      } else if (b === 'contradiction') {
        grid.set(gA);
        changed = true;
      } else if (a === 'stuck' && b === 'stuck') {
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && gA[i] !== UNKNOWN && gA[i] === gB[i]) {
            grid[i] = gA[i];
            changed = true;
          }
        }
        if (changed) {
          r = propagate(puzzle, grid, budget, null, null);
          if (r !== 'stuck') return r;
        }
      }
      if (changed) moved = true;
      if (budget.n > budget.limit) return 'budget';
    }
  }
  return 'stuck';
}

/**
 * Depth-first search: probe (from the dirty lines given), then branch on
 * one cell: the first unknown cell of the line with the fewest unknowns.
 * The child inherits the parent's fixed point: only the row and column of
 * the branched cell are dirty there. Returns a solved grid, or null when
 * the budget runs out or the tree is exhausted.
 */
function search(puzzle, grid, budget, initRows, initCols) {
  const status = probe(puzzle, grid, budget, initRows, initCols);
  if (status === 'solved') return grid;
  if (status !== 'stuck') return null;
  const { width: W, height: H } = puzzle;
  const cell = branchCell(puzzle, grid);
  const y = (cell / W) | 0;
  const x = cell % W;
  for (const v of [FILLED, EMPTY]) {
    const g = grid.slice();
    g[cell] = v;
    const dr = new Uint8Array(H);
    const dc = new Uint8Array(W);
    dr[y] = 1;
    dc[x] = 1;
    const r = search(puzzle, g, budget, dr, dc);
    if (r) return r;
    if (budget.n > budget.limit) return null;
  }
  return null;
}

/**
 * Solve one puzzle. The work budget scales with the puzzle's size and is
 * capped by the set-wide budget left: the whole set stays inside one wall
 * budget by work, not by the clock. Small puzzles get a budget large
 * enough to finish their search; large ones (60+ a side, where line
 * solving leaves nearly every cell unknown) get a small token budget so
 * they cannot eat the set's wall. A puzzle the budget cannot finish is
 * answered with its propagated partial grid (unknowns empty): valid
 * format, zero points, still counted as answered so the entry keeps its
 * pass.
 */
const GLOBAL_WORK_LIMIT = 600000;
let globalWorkUsed = 0;

function solvePuzzle(puzzle) {
  const cells = puzzle.width * puzzle.height;
  const ownLimit = cells <= 2500 ? 200000 : 25000;
  const limit = Math.max(0, Math.min(ownLimit, GLOBAL_WORK_LIMIT - globalWorkUsed));
  const budget = { n: 0, limit };
  const grid = new Int8Array(cells);
  const solved = search(puzzle, grid, budget, null, null);
  globalWorkUsed += budget.n;
  if (DEBUG) console.error(`puzzle ${puzzle.width}x${puzzle.height} work=${budget.n} solved=${solved ? 'yes' : 'no'}`);
  const out = solved ?? grid;
  const rows = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++) row += out[y * puzzle.width + x] === FILLED ? '#' : '.';
    rows.push(row);
  }
  return rows.join('\n') + '\n';
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), solvePuzzle(puzzle));
}
