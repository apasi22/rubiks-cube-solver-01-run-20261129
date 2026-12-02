# Rubik's Cube Solver — v4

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

## v4 changes (over v3)

Node budgets raised 3x (the only change; search structure unchanged):

| | v3 | v4 |
|---|---|---|
| per-cube total | 3.5M | 10.5M |
| ax0 orig / inv | 900k / 600k | 2.7M / 1.8M |
| ax1, ax2 (each, orig/inv) | 500k | 1.5M |

## Measured (practice set, grade-local, 1 CPU)

| | v3 | v4 |
|---|---|---|
| practice score (/1,000,000) | 721,246 | **740,829** |
| mean moves | 18.40 | **18.10** |
| per-cube moves | 16,18,18,20,17,19,20,19,20,17 | 16,17,16,20,17,19,20,19,20,17 |
| runtime (bot, 1 CPU) | 19.6 s | ~35 s |
| total nodes | 22.1M | 38.5M |

Biggest single gain: i003 18 -> 16 moves. The three 20-move cubes
(i004, i007, i009) stay at 20 even at 4x budget — the search has converged
there; deeper phase-1 enumeration, larger phase-2 caps, more candidates,
all-depths first solutions, and a phase-2 transposition table were all tried
and did not help (deeper enumeration made it worse). The remaining gap to
the ~840,000 top-10 bar is a heuristic-quality gap, not a budget gap.

## Verification

- `grade-local` (kit CLI, `--driver process`): score above, 10/10 solved,
  `l1.reproduced: true` (two runs byte-identical).
- Runtime ~35 s on 1 CPU, inside the 60 s limit with margin.

## Files

- `main.ts` — the solver (Node 22, erasable TypeScript, stdlib only).
- `LICENSE` — MIT.
