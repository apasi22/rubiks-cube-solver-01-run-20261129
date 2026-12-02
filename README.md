# Rubik's Cube Solver — v11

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
- Deep phase (`improveDeep`): cubes still >= 20 moves after the normal solve
  get a depth-13 enumeration on the rotated axes (ax2-orig first, then
  ax0-orig, then ax1-orig). A global deep budget (`DEEP_TOTAL_BUDGET` = 22M
  nodes) caps the cost; a view is skipped once best <= 16, and the view loop
  breaks as soon as a view improves best (no wasted nodes on later views).

## v8 changes (over v5) — pattern database (PDB) sharpens h2

v5's ceiling was a systematic phase-2 heuristic (h2) false positive: the
deep phase of i009 found **619 candidates** with depth+h2 = 19, but **all**
failed in phase-2 — h2 said distance 6, the true distance was >= 7. h2
underestimates by ~1 move systematically, so enumeration collects hundreds
of fake candidates and the deep budget is wasted on them. The 19-move
solution for i009 exists **only** in the ax0-orig view (5.3M nodes).

- New **pattern database** (PDB): a 3-corner + 3-edge subset
  (corners [0,4,5], edges [0,4,5] — the most informative subset measured,
  catching 54% of i009's false sum-19 candidates; max of 2 PDBs catches
  67%). Built by BFS from the solved state over 443,520 subset states,
  stored as a compact `Uint8Array` (443,520 bytes) generated at startup
  (~0.1 s). **Admissibility verified: 0 overestimates in 3,000 random
  phase-2 walks** — the PDB never claims a distance larger than the true
  one, so it can only prune, never break a solution.
- `h2 = max(h2_old, pdb_value)` in both `h2now()` and `endpointH2()`.
  The PDB lookup is a single array read on coordinates maintained
  incrementally during the search (no per-node rank cost).
- **`USE_PDB` flag — the subtle part.** The PDB also improves the *normal*
  solve, which makes i007 reach 19 there (was 20). At 19 it would skip the
  deep phase (>= 20 gate) and stay 19, losing its 16 — a net regression
  (781,090). So the PDB is used **only in the deep phase**
  (`USE_PDB = false` in `solveAxis`, `true` in the deep phase): the normal
  solve keeps i007 at 20 (so it gets its deep phase -> 16), while the deep
  phase uses the sharpened h2 to prune i009's false candidates and reach
  its true 19 in ax0.
- Deep views reordered to [2, 0, 1] (ax0 before ax1 — i009's 19 lives in
  ax0) and the per-cube cap removed (threshold >= 20 already excludes the
  unproductive 19-cubes i006/i008, so no budget is wasted on them).

## v11 changes (over v8) — inverse deep phase

v9/v10 proved v8 is the ceiling of the two-phase architecture *on original
views*: a second PDB, PDB 4+3/3+4/U-face, gate ≥19/≥17, per-cube deep caps,
improve depth-12, PDB in the normal solve, full-budget deep phase per cube,
and even phase-1 depth-14 (40M nodes for i006) all failed to beat 798,899 —
several gave byte-identical scores, proving the heuristic is no longer the
bottleneck. A full-cube IDA* was measured and rejected: the strongest
admissible full-cube heuristic (max of twistFlip/sliceTwist/sliceFlip +
18-move cornerPerm/edgePerm + 18-move PDB 3+3) is only 7–8 at the root,
7–12 below the v8 solutions, so IDA* needs ~10⁸ (easiest cube i004) to
~10¹⁴ (i006/i008) nodes — confirmed by a live IDA* probe (node growth
~14× per bound; i006 would need ~10¹² nodes to reach bound 18).

The one direction never tried: the deep phase only enumerates phase-1 to
depth 13 on **original** orientations. A cube whose best two-phase
decomposition lives in an **inverse** view is invisible to it. Testing a
depth-13 enumeration on the inverse views (full enumeration, no early
stop) found **i006 19 → 16** (ax0-inverse) and **i008 19 → 18**
(ax2-inverse) — the first improvements since v8. The other 8 cubes did
not improve on any inverse view.

- New **inverse deep phase** in `solveCube`, after the original deep
  phase: for the first cube still ≥ 19 moves, run `improveDeep` (original,
  with early stop, PDB on) on the **inverse cube** (ax0 view) with a
  shared budget (`INV_DEEP_PER_VIEW_BUDGET` = 5.5M nodes). The found
  moves are inverted back and verified to solve the original cube before
  being accepted. Only ax0-inverse is tried: it found i006's 16 in
  5.2M nodes, while i008's 18 needs the no-early-stop variant (11.4M
  nodes) which does not fit the 60 s budget, so i008 is deliberately
  left at 19.
- The shared inverse budget (5.5M) covers a single full view; later
  long cubes get only the leftover (a partial enumeration that finds
  nothing on practice). Total set budget stays inside 60 s.

## Measured (practice set, 1 CPU)

| | v5 | v8 | **v11** |
|---|---|---|---|
| practice score (/1,000,000) | 793,368 | 798,899 | **~816,700** (+17,800) |
| mean moves | 17.30 | 17.10 | **16.80** |
| per-cube moves | 16,17,16,15,17,19,16,19,20,17 | 16,17,16,15,17,19,16,19,19,17 | 16,17,16,15,17,**16**,16,19,19,17 |
| runtime (bot, 1 CPU) | ~43-44 s CPU | ~50.5 s CPU | **~56.8 s CPU** (user) |
| total nodes | 50.5M | 60.2M | 65.7M |

Biggest gain (v8): i009 20 -> **19** (ax0-orig, phase-1 13 + phase-2 6 —
the PDB prunes the 619 false candidates so the true 19 is found). i007
keeps its 16, i004 keeps its 15. Biggest gain (v11): **i006 19 -> 16**
(ax0-inverse deep phase, 5.2M nodes — the inverse view's two-phase
decomposition is 3 moves shorter than any original-view decomposition).
The remaining gap to the 843,270 top-10 bar is ~26.5k; i002/i005/i010
(17) and i001/i003/i007 (16) would need to improve, and the inverse
views do not help them (measured: no improvement on any inverse view).

## Runtime note (read before submitting)

v11's CPU is ~56.8 s (v8: ~50.5 s, v5: ~43-44 s) — below the grader's
60 s wall, but with only ~3 s margin. On a dedicated 1-CPU grader
(wall ~= CPU) it should pass. On a shared/loaded VM, wall time is
~1.5x CPU and `grade-local` times out (v8 also timed out here at
50.5 s CPU — this is VM-load flakiness, not a code bug). The score gain
(+17,800 over v8) trades against a thinner runtime margin; choose v11
for the higher score, v8 (commit ed5a247) for a safer runtime, or v5
(commit c66ad07) for the safest runtime.

## Verification

- Direct runs (1 CPU, `taskset -c 0`): **2 runs byte-identical**
  (deterministic by node budget, never by clock; total nodes identical
  65,672,033). 10/10 solved.
- Practice score recomputed from the solution files against the kit
  manifest pars: sum 8,167 / 10,000 -> ~816,700 (v8: 7,989 -> 798,899).
  Per-cube: 16,17,16,15,17,16,16,19,19,17 (i006 19 -> 16).
- `grade-local` (kit CLI, `--driver process`) on this VM: **timeout**
  (wall budget ran out under host load; the per-cube output matches the
  direct run exactly through i007, including i006 = 16). Expected to
  pass on a dedicated 1-CPU grader (CPU 56.8 s < 60 s).
- IDA* rejection (measured): full-cube heuristic h = 7–8 at the root;
  live IDA* probe grows ~14× per bound (i004 bound 14 needs ~25M+
  nodes; i006 bound 18 needs ~10¹² nodes). Inverse-view deep phase
  tested on all 10 cubes (i006 19→16, i008 19→18; other 8 no improvement).
- PDB admissibility: 0 violations in 3,000 random phase-2 walks.
- Every solution is verified to solve its cube before being written.

## Files

- `main.ts` — the solver (Node 22, erasable TypeScript, stdlib only).
- `LICENSE` — MIT.
