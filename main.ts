// Rubik's Cube solver — Kociemba two-phase with shortest-total search.
// Original implementation written for this bounty. Node 22, stdlib only, no network.
// Deterministic: the search is budgeted by NODE COUNT, never by wall clock, so two
// executions write the same bytes. One program answers 10 cubes in a single run.
// Input: /input/<id>/cube.txt (54-letter facelet string, Kociemba order U,R,F,D,L,B).
// Output: /output/<id>/solution.txt (moves separated by spaces, half-turn metric).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------- Cube model (cubie) ----------
// Faces U=0 R=1 F=2 D=3 L=4 B=5. A move is face*3 + power (0 = quarter turn clockwise
// as seen looking at the face, 1 = half turn, 2 = counter-clockwise quarter turn).
const FACES = 'URFDLB';
// The six face turns as cubie permutations / orientation changes. This is the move
// definition shared by the competition's generator and checker (cube.mjs in the kit):
// corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB; edges UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR.
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7, FR = 8, FL = 9, BL = 10, BR = 11;
const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
// The 18 moves (face*3 + power) as composed cubie tables.
const MOVE = [];
for (let f = 0; f < 6; f++) {
  let cp = [0, 1, 2, 3, 4, 5, 6, 7], co = [0, 0, 0, 0, 0, 0, 0, 0];
  let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let p = 0; p < 3; p++) {
    const b = BASIC[f];
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let t = 0; t < 8; t++) { ncp[t] = cp[b.cp[t]]; nco[t] = (co[b.cp[t]] + b.co[t]) % 3; }
    for (let t = 0; t < 12; t++) { nep[t] = ep[b.ep[t]]; neo[t] = (eo[b.ep[t]] + b.eo[t]) % 2; }
    cp = ncp; co = nco; ep = nep; eo = neo;
    MOVE.push({ cp: cp.slice(), co: co.slice(), ep: ep.slice(), eo: eo.slice() });
  }
}
const MOVE_NAMES = [];
for (let f = 0; f < 6; f++) for (const s of ['', '2', "'"]) MOVE_NAMES.push(FACES[f] + s);
// Inverse of each move (for inverting solutions).
const MOVE_INV = new Array(18);
for (let m = 0; m < 18; m++) MOVE_INV[m] = (m % 3 === 1) ? m : (m % 3 === 0 ? m + 2 : m - 2);

// Apply move m to cubie arrays in place (cp, co, ep, eo are plain arrays).
// Uses preallocated scratch (single-threaded search: safe, no allocation per call).
const _ocp = new Array(8), _oco = new Array(8), _oep = new Array(12), _oeo = new Array(12);
function applyMove(cp, co, ep, eo, m) {
  const mv = MOVE[m];
  for (let t = 0; t < 8; t++) { _ocp[t] = cp[t]; _oco[t] = co[t]; }
  for (let t = 0; t < 12; t++) { _oep[t] = ep[t]; _oeo[t] = eo[t]; }
  for (let t = 0; t < 8; t++) { cp[t] = _ocp[mv.cp[t]]; co[t] = (_oco[mv.cp[t]] + mv.co[t]) % 3; }
  for (let t = 0; t < 12; t++) { ep[t] = _oep[mv.ep[t]]; eo[t] = (_oeo[mv.ep[t]] + mv.eo[t]) % 2; }
}

// ---------- Facelet string -> cubie ----------
// Facelet indices: face f (U=0..B=5) occupies 9*f .. 9*f+8.
const fidx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fidx('U', 9), fidx('R', 1), fidx('F', 3)], [fidx('U', 7), fidx('F', 1), fidx('L', 3)],
  [fidx('U', 1), fidx('L', 1), fidx('B', 3)], [fidx('U', 3), fidx('B', 1), fidx('R', 3)],
  [fidx('D', 3), fidx('F', 9), fidx('R', 7)], [fidx('D', 1), fidx('L', 9), fidx('F', 7)],
  [fidx('D', 7), fidx('B', 9), fidx('L', 7)], [fidx('D', 9), fidx('R', 9), fidx('B', 7)],
];
const EDGE_FACELET = [
  [fidx('U', 6), fidx('R', 2)], [fidx('U', 8), fidx('F', 2)], [fidx('U', 4), fidx('L', 2)], [fidx('U', 2), fidx('B', 2)],
  [fidx('D', 6), fidx('R', 8)], [fidx('D', 2), fidx('F', 8)], [fidx('D', 4), fidx('L', 8)], [fidx('D', 8), fidx('B', 8)],
  [fidx('F', 6), fidx('R', 4)], [fidx('F', 4), fidx('L', 6)], [fidx('B', 6), fidx('L', 4)], [fidx('B', 4), fidx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
const CORNER_SORT = CORNER_COLOR.map(s => s.split('').sort().join(''));
const EDGE_SORT = EDGE_COLOR.map(s => s.split('').sort().join(''));

function faceletsToCubie(str) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const c = [str[CORNER_FACELET[i][0]], str[CORNER_FACELET[i][1]], str[CORNER_FACELET[i][2]]];
    const key = c.slice().sort().join('');
    const j = CORNER_SORT.indexOf(key);
    if (j < 0) throw new Error('bad corner at ' + i);
    cp[i] = j;
    // Orientation = index of the cubie's U/D colour among this position's facelets.
    co[i] = c.indexOf(CORNER_COLOR[j][0]);
  }
  for (let i = 0; i < 12; i++) {
    const c = [str[EDGE_FACELET[i][0]], str[EDGE_FACELET[i][1]]];
    const key = c.slice().sort().join('');
    const j = EDGE_SORT.indexOf(key);
    if (j < 0) throw new Error('bad edge at ' + i);
    ep[i] = j;
    eo[i] = c.indexOf(EDGE_COLOR[j][0]);
  }
  return { cp, co, ep, eo };
}

function isSolved(cp, co, ep, eo) {
  for (let i = 0; i < 8; i++) if (cp[i] !== i || co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (ep[i] !== i || eo[i] !== 0) return false;
  return true;
}

// Invert a cubie (for solving the inverse cube).
function invertCubie(cp, co, ep, eo) {
  const icp = new Array(8), ico = new Array(8), iep = new Array(12), ieo = new Array(12);
  for (let i = 0; i < 8; i++) { icp[cp[i]] = i; ico[cp[i]] = (3 - co[i]) % 3; }
  for (let i = 0; i < 12; i++) { iep[ep[i]] = i; ieo[ep[i]] = eo[i]; }
  return { cp: icp, co: ico, ep: iep, eo: ieo };
}
function invertMoves(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) out[i] = MOVE_INV[moves[moves.length - 1 - i]];
  return out;
}

// ---------- Coordinates ----------
// Phase 1: twist (corner orientation, 3^7=2187), flip (edge orientation, 2^11=2048),
// sliceComb (which 4 of 12 slots hold the E-slice edges, C(12,4)=495).
// Phase 2: cornerPerm (40320), edgePerm (U/D edges, 40320), slicePerm (E edges, 24).
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM.push([]);
  for (let k = 0; k <= 12; k++) BINOM[n][k] = (k < 0 || k > n) ? 0 : (k === 0 ? 1 : BINOM[n - 1][k - 1] + BINOM[n - 1][k]);
}

function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t += co[i] * (3 ** i); return t; }
function flipOf(eo) { let f = 0; for (let i = 0; i < 11; i++) f += eo[i] * (2 ** i); return f; }
function sliceCombOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  let c = 0;
  for (let k = 0; k < 4; k++) c += BINOM[pos[k]][k + 1];
  return c;
}
function permRank(p) {
  let r = 0;
  for (let i = 0; i < p.length; i++) {
    let c = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) c++;
    r += c * FACT[p.length - 1 - i];
  }
  return r;
}
function permUnrank(rank, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = Math.floor(rank / f);
    rank %= f;
    out[i] = avail.splice(d, 1)[0];
  }
  return out;
}
function cornerPermOf(cp) { return permRank(cp); }
function edgePermOf(ep) { return permRank(ep.slice(0, 8)); }
function slicePermOf(ep) { return permRank(ep.slice(8, 12).map(x => x - 8)); }

function twistToCo(t) {
  const co = new Array(8).fill(0);
  let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; t = Math.floor(t / 3); s += co[i]; }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}
function flipToEo(f) {
  const eo = new Array(12).fill(0);
  let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = f % 2; f = Math.floor(f / 2); s += eo[i]; }
  eo[11] = s % 2;
  return eo;
}
function sliceCombToPos(c) {
  const pos = new Array(4);
  for (let k = 3; k >= 0; k--) {
    let n = k;
    while (BINOM[n + 1][k + 1] <= c) n++;
    pos[k] = n;
    c -= BINOM[n][k + 1];
  }
  return pos;
}

// ---------- Coordinate move tables (generated once at startup) ----------
// Each table maps (move, coordinate) -> new coordinate.
function buildTwistMove() {
  const tab = [];
  for (let m = 0; m < 18; m++) {
    const row = new Uint16Array(2187);
    for (let t = 0; t < 2187; t++) {
      const co = twistToCo(t);
      const cp = [0, 1, 2, 3, 4, 5, 6, 7], ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo = new Array(12).fill(0);
      applyMove(cp, co, ep, eo, m);
      row[t] = twistOf(co);
    }
    tab.push(row);
  }
  return tab;
}
function buildFlipMove() {
  const tab = [];
  for (let m = 0; m < 18; m++) {
    const row = new Uint16Array(2048);
    for (let f = 0; f < 2048; f++) {
      const eo = flipToEo(f);
      const cp = [0, 1, 2, 3, 4, 5, 6, 7], co = new Array(8).fill(0), ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
      applyMove(cp, co, ep, eo, m);
      row[f] = flipOf(eo);
    }
    tab.push(row);
  }
  return tab;
}
function buildSliceCombMove() {
  const tab = [];
  for (let m = 0; m < 18; m++) {
    const row = new Uint16Array(495);
    for (let c = 0; c < 495; c++) {
      const pos = sliceCombToPos(c);
      const ep = new Array(12), eo = new Array(12).fill(0);
      const cp = [0, 1, 2, 3, 4, 5, 6, 7], co = new Array(8).fill(0);
      let ei = 0, ui = 0;
      for (let i = 0; i < 12; i++) ep[i] = pos.includes(i) ? 8 + ei++ : ui++;
      applyMove(cp, co, ep, eo, m);
      row[c] = sliceCombOf(ep);
    }
    tab.push(row);
  }
  return tab;
}
// Phase-2 moves only: U, U2, U', D, D2, D', R2, L2, F2, B2.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
function buildCornerMove2() {
  const tab = [];
  for (const m of P2) {
    const row = new Uint16Array(40320);
    for (let p = 0; p < 40320; p++) {
      const cp = permUnrank(p, 8);
      const co = new Array(8).fill(0), ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo = new Array(12).fill(0);
      applyMove(cp, co, ep, eo, m);
      row[p] = cornerPermOf(cp);
    }
    tab.push(row);
  }
  return tab;
}
function buildEdgeMove2() {
  const tab = [];
  for (const m of P2) {
    const row = new Uint16Array(40320);
    for (let p = 0; p < 40320; p++) {
      const ep = permUnrank(p, 8).concat([8, 9, 10, 11]);
      const cp = [0, 1, 2, 3, 4, 5, 6, 7], co = new Array(8).fill(0), eo = new Array(12).fill(0);
      applyMove(cp, co, ep, eo, m);
      row[p] = edgePermOf(ep);
    }
    tab.push(row);
  }
  return tab;
}
function buildSlicePermMove2() {
  const tab = [];
  for (const m of P2) {
    const row = new Uint8Array(24);
    for (let p = 0; p < 24; p++) {
      const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(permUnrank(p, 4).map(x => x + 8));
      const cp = [0, 1, 2, 3, 4, 5, 6, 7], co = new Array(8).fill(0), eo = new Array(12).fill(0);
      applyMove(cp, co, ep, eo, m);
      row[p] = slicePermOf(ep);
    }
    tab.push(row);
  }
  return tab;
}

// Combined twist+flip prune table: distance to orient all corners AND all edges.
// This is the strong phase-1 heuristic (the max of the separate twist/flip tables
// underestimates by ~5 moves; the combined table is nearly exact for orientation).
// 2187*2048 = 4,478,976 states; generated once at startup by BFS using the
// separate twist/flip move tables (no extra memory for a combined move table).
function buildTwistFlipPrune(twistMove, flipMove) {
  const N = 2187 * 2048;
  const dist = new Int8Array(N).fill(-1);
  dist[0] = 0;
  const queue = new Int32Array(N);
  let head = 0, tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const tf = queue[head++];
    const tw = (tf / 2048) | 0, fl = tf % 2048;
    const d = dist[tf] + 1;
    for (let m = 0; m < 18; m++) {
      const ntf = twistMove[m][tw] * 2048 + flipMove[m][fl];
      if (dist[ntf] < 0) { dist[ntf] = d; queue[tail++] = ntf; }
    }
  }
  return dist;
}

// Combined phase-2 prune tables: distance to solve (corner permutation + E-slice
// permutation) jointly, and (U/D edge permutation + E-slice permutation) jointly.
// The max of the single-coordinate tables underestimates phase-2 badly (a 14-move
// phase-2 can read as 6); the combined tables are nearly exact and make phase-2
// search fast. 40320*24 = 967,680 states each; BFS with the phase-2 move tables.
function buildCornerSlicePrune(cornerMove2, slicePermMove2) {
  const N = 40320 * 24;
  const dist = new Int8Array(N).fill(-1);
  dist[0] = 0;
  const queue = new Int32Array(N);
  let head = 0, tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const cs = queue[head++];
    const cp = (cs / 24) | 0, sp = cs % 24;
    const d = dist[cs] + 1;
    for (let i = 0; i < 10; i++) {
      const ncs = cornerMove2[i][cp] * 24 + slicePermMove2[i][sp];
      if (dist[ncs] < 0) { dist[ncs] = d; queue[tail++] = ncs; }
    }
  }
  return dist;
}
function buildEdgeSlicePrune(edgeMove2, slicePermMove2) {
  const N = 40320 * 24;
  const dist = new Int8Array(N).fill(-1);
  dist[0] = 0;
  const queue = new Int32Array(N);
  let head = 0, tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const es = queue[head++];
    const ep = (es / 24) | 0, sp = es % 24;
    const d = dist[es] + 1;
    for (let i = 0; i < 10; i++) {
      const nes = edgeMove2[i][ep] * 24 + slicePermMove2[i][sp];
      if (dist[nes] < 0) { dist[nes] = d; queue[tail++] = nes; }
    }
  }
  return dist;
}

// ---------- Pruning tables (BFS from solved, generated once at startup) ----------
// `start` is the solved coordinate value (0 for every coordinate except sliceComb,
// whose solved value is 494: the E-slice edges in slots 8,9,10,11).
function bfsPrune(nStates, moveTab, nMoves, start) {
  const dist = new Int8Array(nStates).fill(-1);
  dist[start] = 0;
  const queue = [start];
  let head = 0;
  while (head < queue.length) {
    const s = queue[head++];
    const d = dist[s] + 1;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveTab[m][s];
      if (dist[ns] < 0) { dist[ns] = d; queue.push(ns); }
    }
  }
  return dist;
}

// Built lazily on first use (and only once per process).
let TABLES = null;
function getTables() {
  if (TABLES) return TABLES;
  const twistMove = buildTwistMove();
  const flipMove = buildFlipMove();
  const sliceCombMove = buildSliceCombMove();
  const cornerMove2 = buildCornerMove2();
  const edgeMove2 = buildEdgeMove2();
  const slicePermMove2 = buildSlicePermMove2();
  TABLES = {
    twistMove, flipMove, sliceCombMove, cornerMove2, edgeMove2, slicePermMove2,
    twistPrune: bfsPrune(2187, twistMove, 18, 0),
    flipPrune: bfsPrune(2048, flipMove, 18, 0),
    sliceCombPrune: bfsPrune(495, sliceCombMove, 18, 494),
    cornerPrune: bfsPrune(40320, cornerMove2, 10, 0),
    edgePrune: bfsPrune(40320, edgeMove2, 10, 0),
    slicePermPrune: bfsPrune(24, slicePermMove2, 10, 0),
    twistFlipPrune: buildTwistFlipPrune(twistMove, flipMove),
    cornerSlicePrune: buildCornerSlicePrune(cornerMove2, slicePermMove2),
    edgeSlicePrune: buildEdgeSlicePrune(edgeMove2, slicePermMove2),
  };
  T = TABLES; // keep the search's table reference in sync
  return TABLES;
}

// ---------- Search ----------
// Mutable search state (single-threaded). Coordinates are maintained incrementally
// and saved/restored around each recursive call.
const S = {
  cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12),
  twist: 0, flip: 0, slice: 0, cperm: 0, eperm: 0, sperm: 0,
};
let nodes = 0;          // nodes visited in the current solve
let nodeLimit = Infinity;
let STOP = false;       // set when the node budget is exhausted
const stack1 = new Array(24); // phase-1 move stack
const stack2 = new Array(24); // phase-2 move stack
let T = null;           // prune/move tables (set in solveCube)

function loadCube(c) {
  S.cp = c.cp.slice(); S.co = c.co.slice(); S.ep = c.ep.slice(); S.eo = c.eo.slice();
  S.twist = twistOf(S.co); S.flip = flipOf(S.eo); S.slice = sliceCombOf(S.ep);
  S.cperm = cornerPermOf(S.cp);
  S.eperm = 0; S.sperm = 0;
}
// Phase-2 coordinates are only meaningful inside subgroup H.
function loadPhase2Coords() {
  S.cperm = cornerPermOf(S.cp);
  S.eperm = edgePermOf(S.ep);
  S.sperm = slicePermOf(S.ep);
}

// Phase-1 DFS: enumerates subgroup-H endpoints up to maxDepth. onSol(depth) is called
// for each endpoint; it returns false to stop the enumeration (sets ENUM_STOP).
// The search stops when the node budget is exhausted (sets STOP). Returns nothing;
// callers check STOP / ENUM_STOP.
let ENUM_STOP = false;
function dfs1(depth, maxDepth, lastFace, onSol) {
  const h1 = Math.max(T.twistFlipPrune[S.twist * 2048 + S.flip], T.sliceCombPrune[S.slice]);
  if (h1 === 0) {
    if (!onSol(depth)) ENUM_STOP = true;
    return;
  }
  if (depth + h1 > maxDepth || depth >= maxDepth) return;
  if (++nodes > nodeLimit) { STOP = true; return; }
  for (let m = 0; m < 18; m++) {
    if (ENUM_STOP || STOP) return;
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    const ot = S.twist, of = S.flip, os = S.slice;
    applyMove(S.cp, S.co, S.ep, S.eo, m);
    S.twist = T.twistMove[m][ot];
    S.flip = T.flipMove[m][of];
    S.slice = T.sliceCombMove[m][os];
    stack1[depth] = m;
    dfs1(depth + 1, maxDepth, face, onSol);
    applyMove(S.cp, S.co, S.ep, S.eo, MOVE_INV[m]);
    S.twist = ot; S.flip = of; S.slice = os;
  }
}

// Phase-2 DFS (moves restricted to P2). Returns the solution length (>=0) when the
// cube is solved within maxDepth, -1 when not found, -2 when the budget is exhausted.
function dfs2(depth, maxDepth, lastFace) {
  const h2 = Math.max(T.cornerSlicePrune[S.cperm * 24 + S.sperm], T.edgeSlicePrune[S.eperm * 24 + S.sperm]);
  if (h2 === 0) return depth;
  if (depth + h2 > maxDepth || depth >= maxDepth) return -1;
  if (++nodes > nodeLimit) { STOP = true; return -2; }
  for (let i = 0; i < 10; i++) {
    const m = P2[i];
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    const oc = S.cperm, oe = S.eperm, os = S.sperm;
    applyMove(S.cp, S.co, S.ep, S.eo, m);
    S.cperm = T.cornerMove2[i][oc];
    S.eperm = T.edgeMove2[i][oe];
    S.sperm = T.slicePermMove2[i][os];
    stack2[depth] = m;
    const r = dfs2(depth + 1, maxDepth, face);
    if (r >= 0) return r;
    if (r === -2) return -2;
    applyMove(S.cp, S.co, S.ep, S.eo, MOVE_INV[m]);
    S.cperm = oc; S.eperm = oe; S.sperm = os;
  }
  return -1;
}

// Phase-2 IDA*: shortest phase-2 solution up to maxLen. Returns the move list or null.
// -1 from dfs2 at a limit means "no solution at this limit"; the first limit that
// succeeds gives the shortest solution, whose length is exactly that limit.
function phase2(maxLen) {
  loadPhase2Coords();
  const h2 = Math.max(T.cornerSlicePrune[S.cperm * 24 + S.sperm], T.edgeSlicePrune[S.eperm * 24 + S.sperm]);
  for (let lim = h2; lim <= maxLen; lim++) {
    const r = dfs2(0, lim, -1);
    if (r === -2) return null;
    if (r >= 0) return stack2.slice(0, lim);
  }
  return null;
}

// Apply a move list to a fresh cubie copy; returns the resulting cubie.
function applyMovesToCubie(c, moves) {
  const cp = c.cp.slice(), co = c.co.slice(), ep = c.ep.slice(), eo = c.eo.slice();
  for (const m of moves) applyMove(cp, co, ep, eo, m);
  return { cp, co, ep, eo };
}

// First valid solution (standard two-phase): enumerate phase-1 endpoints (shortest
// phase-1 first) and take the first whose phase-2 completes. Returns move list or null.
function solveFirst(cube) {
  if (!T) T = getTables();
  loadCube(cube);
  const h1 = Math.max(T.twistFlipPrune[S.twist * 2048 + S.flip], T.sliceCombPrune[S.slice]);
  for (let lim = h1; lim <= 13; lim++) {
    let found = null;
    loadCube(cube);
    STOP = false; ENUM_STOP = false;
    dfs1(0, lim, -1, (depth) => {
      found = stack1.slice(0, depth);
      return false; // stop at the first phase-1 endpoint of this depth
    });
    if (STOP) return null; // budget exhausted
    if (found) {
      const end = applyMovesToCubie(cube, found);
      loadCube(end);
      const p2 = phase2(16);
      if (p2) return found.concat(p2);
      if (STOP) return null;
      // phase-2 too long for this endpoint: try the next phase-1 depth.
    }
  }
  return null;
}

// Improve a solution in two passes: (A) enumerate phase-1 endpoints up to maxLen1
// and collect the promising ones (depth + h2 < best.len); (B) sort them by the
// lower bound (depth + h2) and run phase-2 on the most promising first. Trying
// endpoints in DFS order wastes the budget on mediocre ones; the good endpoints
// (depth+h2 15-18) are rare, so they must be tried first. Updates best in place.
// Returns false if the node budget ran out.
function improve(cube, best, maxLen1) {
  // Pass A: collect promising phase-1 endpoints. Cap the enumeration at half the
  // remaining budget so Pass B still has nodes for phase-2 searches.
  loadCube(cube);
  STOP = false; ENUM_STOP = false;
  const startNodes = nodes;
  const enumCap = startNodes + Math.floor((nodeLimit - startNodes) / 2);
  const cands = [];
  dfs1(0, maxLen1, -1, (depth) => {
    if (nodes >= enumCap) return false; // stop enumerating; keep nodes for Pass B
    loadPhase2Coords();
    const h2 = Math.max(T.cornerSlicePrune[S.cperm * 24 + S.sperm], T.edgeSlicePrune[S.eperm * 24 + S.sperm]);
    if (depth + h2 < best.len) {
      cands.push({ depth, h2, moves: stack1.slice(0, depth) });
    }
    return true; // keep enumerating
  });
  // Pass B: most promising first (even if the enumeration was cut short).
  cands.sort((a, b) => (a.depth + a.h2) - (b.depth + b.h2));
  const TRY = Math.min(cands.length, 300);
  for (let i = 0; i < TRY; i++) {
    if (nodes >= nodeLimit) return false;
    const c = cands[i];
    if (c.depth + c.h2 >= best.len) break; // remaining candidates cannot beat best
    const end = applyMovesToCubie(cube, c.moves);
    loadCube(end);
    const p2 = phase2(best.len - c.depth - 1);
    if (p2) {
      const total = c.depth + p2.length;
      if (total < best.len) {
        best.moves = c.moves.concat(p2);
        best.len = total;
        if (best.len <= 15) break; // excellent; stop early
      }
    }
    if (STOP) return false;
  }
  return true;
}

// Node budget per cube. The solver is budgeted by NODE COUNT (deterministic), not
// wall clock, so the two grading runs are byte-identical. Roughly 300k nodes/sec
// on the grader's 1 CPU; the 60 s limit for 10 cubes allows ~1.5M nodes/cube.
// First-solution cap must cover the hardest cubes (i007 needs ~655k nodes).
const FIRST_BUDGET = 800000;
const IMPROVE_BUDGET_PER_CUBE = 400000;

// Solve a single cube (first solution + staged improvement). Returns
// { moves, len } or null.
function solveSingle(cube, budget) {
  T = getTables();
  nodes = 0;
  // First solution: generous cap so the hardest practice cubes (i007 ~655k
  // nodes) still solve. An unsolved cube scores 0 and voids the whole entry,
  // so reliability here matters more than speed.
  nodeLimit = FIRST_BUDGET;
  STOP = false;
  let first = solveFirst(cube);
  if (!first) {
    // Last resort: raise the cap and retry once (still deterministic).
    nodeLimit = FIRST_BUDGET * 3;
    STOP = false;
    first = solveFirst(cube);
    if (!first) return null;
  }
  const best = { moves: first, len: first.length };
  // Improvement in stages. Stage 1: shallow enumeration (depth 10, cheap and
  // complete — finds the good endpoints for most cubes). Stage 2: only if the
  // solution is still long (deep phase-1, e.g. i003/i007), a deeper enumeration
  // (depth 11). Stage 3: a fresh shallow pass while it keeps improving.
  nodeLimit = nodes + budget;
  STOP = false;
  improve(cube, best, Math.min(best.len - 6, 10));
  if (best.len > 19) {
    nodeLimit = nodes + budget;
    STOP = false;
    improve(cube, best, Math.min(best.len - 6, 11));
  }
  let guard = 0;
  while (guard++ < 2 && best.len > 14) {
    const lenBefore = best.len;
    nodeLimit = nodes + budget;
    STOP = false;
    const ok = improve(cube, best, Math.min(best.len - 6, 10));
    if (!ok || best.len === lenBefore) break;
  }
  return best;
}

// Solve one cube, trying both the cube and its inverse. The two-phase solver is
// heuristic, so the inverse cube can yield a shorter solution than the original
// (same length when inverted back). Returns the shorter of the two, or null.
// The inverse gets half the improvement budget to keep the total time in check.
function solveCube(cube, budget) {
  const bestOrig = solveSingle(cube, budget);
  const inv = invertCubie(cube.cp, cube.co, cube.ep, cube.eo);
  const bestInvRaw = solveSingle(inv, Math.floor(budget / 2));
  if (!bestInvRaw) return bestOrig;
  const bestInv = { moves: invertMoves(bestInvRaw.moves), len: bestInvRaw.len };
  if (!bestOrig) return bestInv;
  return bestInv.len < bestOrig.len ? bestInv : bestOrig;
}

// Exposed for local measurement only (not used by the driver).
function getNodes() { return nodes; }
function setNodeLimit(n) { nodeLimit = n; }

// ---------- Driver ----------

function solveSet(inputDir, outputDir) {
  const ids = readdirSync(inputDir).sort().filter((d) => /^i\d{3}$/.test(d));
  const results = [];
  for (const id of ids) {
    const facelets = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
    if (facelets.length !== 54) throw new Error(id + ': cube.txt is not 54 letters');
    const cube = faceletsToCubie(facelets);
    const best = solveCube(cube, IMPROVE_BUDGET_PER_CUBE);
    if (!best) throw new Error(id + ': no solution found');
    // Verify the solution actually solves the cube (cheap, catches search bugs).
    const check = applyMovesToCubie(cube, best.moves);
    if (!isSolved(check.cp, check.co, check.ep, check.eo)) {
      throw new Error(id + ': solution does not solve the cube (len ' + best.len + ')');
    }
    const text = best.moves.map((m) => MOVE_NAMES[m]).join(' ');
    mkdirSync(join(outputDir, id), { recursive: true });
    writeFileSync(join(outputDir, id, 'solution.txt'), text + '\n');
    results.push({ id, len: best.len, nodes });
    console.error(id + ': ' + best.len + ' moves, ' + nodes + ' nodes');
  }
  return results;
}

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
solveSet(INPUT_DIR, OUTPUT_DIR);
