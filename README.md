# Rubik's Cube Solver — v5

Kociemba two-phase solver (original implementation), Node 22 stdlib only.
One program answers 10 cubes in a single run (60 s wall, 1 CPU, deterministic
by node count — never by wall clock).

## Method

- Cubie model + coordinate search (twist/flip/sliceComb phase 1;
  cornerPerm/edgePerm/slicePerm phase 2).
- Combined prune tables, generated once at startup by BFS:
  twistFlip, sliceTwist, sliceFlip (phase 1); cornerSlice, edgeSlice (phase 2).
- `solveFirst`: shortest phase-1 depth first, best endpoint by (depth + h2).
- `improve`: collect promising phase-1 endpoints (depth + h2 < best), sort by
  lower bound, run phase-2 on the most promising first (per-attempt cap).
- 6 views: 3 axes (U/D, R/L, F/B) x original + inverse; shortest total wins.
  Stops early when a view reaches <= 16 moves.

## v5 changes (over v4) — deep phase-1 to depth 13

v4 capped phase-1 at depth 11/12 and converged there (x4 budget = x3). The
diagnosis: the optimal two-phase decomposition of a stuck cube can have
**phase-1 depth 13** — a longer phase-1 reaching a much better H-state
(phase-2 length 2-3 instead of 8-9). v4 never enumerates depth 13, so it
misses those endpoints entirely (measured: depth-13 endpoints give i004 a
15-move and i007 a 16-move solution; at depth <= 12 no endpoint beats 20).

- New `improveDeep`: like `improve()` but enumerates phase-1 to depth 13 and
  gives the enumeration 95% of the budget (phase-2 trials are cheap, ~1-3k
  nodes, so the 50/50 split of `improve()` starves the enumeration).
- New deep phase in `solveCube`: cubes still >= 20 moves after the normal
  solve get a depth-13 enumeration on the rotated axes (ax2-orig first, then
  ax1-orig; original orientation only). A global deep budget
  (`DEEP_TOTAL_BUDGET` = 12M nodes) caps the cost; a view is skipped once
  best <= 16. The enumeration stops early once an endpoint with
  (depth + h2) <= 16 is found. The phase-2 heuristic is unchanged — the gain
  comes from reaching better endpoints, not from a sharper heuristic.

## Measured (practice set, grade-local, 1 CPU)

| | v4 | **v5** |
|---|---|---|
| practice score (/1,000,000) | 740,829 | **793,368** (+52,539) |
| mean moves | 18.10 | **17.30** |
| per-cube moves | 16,17,16,20,17,19,20,19,20,17 | 16,17,16,**15**,17,19,**16**,19,20,17 |
| runtime (bot, 1 CPU) | ~35 s | ~43-44 s CPU (user) |
| total nodes | 38.5M | 50.5M |

Biggest gains: i004 20 -> **15** moves (ax2-orig, phase-1 13 + phase-2 2),
i007 20 -> **16** (ax2-orig, phase-1 13 + phase-2 3). i009 stays at 20 —
the deep budget is exhausted before it gets a full depth-13 try (its
depth-13 best is 19 on ax0/ax1-orig, worth +55). The remaining gap to the
~840,000 top-10 bar is ~47k; reaching it would need i009 (and i006/i008)
to improve as well, which needs a larger deep budget than the 60 s wall
allows.

## Verification

- `grade-local` (kit CLI, `--driver process`): score above, 10/10 solved,
  `l1.reproduced: true` (two runs byte-identical).
- Runtime ~43-44 s CPU on 1 CPU (two direct runs: 44.1 s / 42.5 s user),
  inside the 60 s limit (margin ~16 s). Wall time on a shared VM varies
  (58-65 s) with host load; on a dedicated 1-CPU grader it tracks CPU time.
- Every solution is verified to solve its cube before being written.

## Files

- `main.ts` — the solver (Node 22, erasable TypeScript, stdlib only).
- `LICENSE` — MIT.
