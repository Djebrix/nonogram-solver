# Nonogram Solver — exact line solving, probing, and backtracking search

[![GitHub repo size](https://img.shields.io/github/repo-size/Djebrix/nonogram-solver)](https://github.com/Djebrix/nonogram-solver)
[![GitHub last commit](https://img.shields.io/github/last-commit/Djebrix/nonogram-solver)](https://github.com/Djebrix/nonogram-solver/commits/main)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/Djebrix/nonogram-solver/blob/main/LICENSE)

Entry for the make.fun bounty [Build the best nonogram solver](https://make.fun/bounty/nonogram-solver-01-run-20261202)
(`nonogram-solver-01-run-20261202`, $150 over 50 places, deadline 19:00 WIB 4 December 2026).

## What it does

`main.ts` (Node 22, no dependencies, no network, no clock) answers all 10
instances of a set in one run: it reads `/input/<id>/puzzle.txt` and writes
`/output/<id>/solution.txt` for each one.

Method, in order of strength:

1. **Exact line solving** — forward/backward dynamic programming over each
   row and column: every placement of the clue consistent with the known
   cells is weighed, and cells all placements agree on are settled. Solved
   to a fixed point, re-solving only dirty lines.
2. **Probing** — every unknown cell is tried both ways; a value that
   contradicts is ruled out, and cells both trials agree on are settled.
   Repeats until a full pass moves nothing.
3. **Depth-first search** — branches on the first unknown cell of the line
   with the fewest unknowns, filled first, with full probing at every node.

Work is budgeted by counting line solves, never by the wall clock, so two
runs on the same set write byte-identical outputs. Small puzzles get a
large budget, large ones (60+ a side, where line solving leaves nearly
every cell unknown) a small token budget, and the set has a global work
cap — the whole set stays inside one 60-second wall budget by work, not
by the clock. A puzzle the budget cannot finish is answered with its
propagated partial grid (unknowns empty): valid format, zero points, still
counted as answered.

## Practice score

On the kit's practice set, local run (5.5 s total): **600,000 / 1,000,000**
— 6 of 10 instances solved (i001–i006), the four 60–70-a-side instances
unfinished. The house baseline (`line-guess` 1.0.0) scores 200,000 on the
same set.

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Layout

- `main.ts` — the whole solver (parse, line DP, propagation, probing, search, driver)
- `LICENSE` — MIT
