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

// Cubie -> facelet string (the inverse of faceletsToCubie; same layout as the
// kit's Cube.toFacelets).
function cubieToFacelets(cp, co, ep, eo) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + co[i]) % 3]] = CORNER_COLOR[cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + eo[i]) % 2]] = EDGE_COLOR[ep[i]][n];
  return out.join('');
}

// ---------- Multi-axis re-orientation ----------
// Re-orient a cube so a different axis becomes the phase-1 (U/D) axis, so the
// existing U/D two-phase machinery solves it along that axis. This is a cube
// symmetry: rotate the facelets by ROT_P and relabel the colours by ROT_FWD,
// which keeps the centres standard, so the result is a valid cube in the
// standard frame. Derived from 3D coordinates (x=right, y=up, z=front) and
// verified against the kit's Cube: transformed strings are valid cubes,
// transform(move_f) == move_FWD[f](transform), and mapped-back solving moves
// solve the original cube.
//   axis 1: R/L becomes U/D (rotate about the F axis +90 deg: R->U).
//   axis 2: F/B becomes U/D (rotate about the R axis -90 deg: F->U).
// ROT_P[i] = the new index of the facelet originally at index i.
// ROT_FWD[old face] = the new face that face's facelets land on.
// ROT_INV[new face] = the old face it came from (for mapping moves back).
const ROT_P_A = [42, 39, 36, 43, 40, 37, 44, 41, 38, 6, 3, 0, 7, 4, 1, 8, 5, 2, 24, 21, 18, 25, 22, 19, 26, 23, 20, 15, 12, 9, 16, 13, 10, 17, 14, 11, 33, 30, 27, 34, 31, 28, 35, 32, 29, 47, 50, 53, 46, 49, 52, 45, 48, 51];
const ROT_P_B = [53, 52, 51, 50, 49, 48, 47, 46, 45, 11, 14, 17, 10, 13, 16, 9, 12, 15, 0, 1, 2, 3, 4, 5, 6, 7, 8, 18, 19, 20, 21, 22, 23, 24, 25, 26, 42, 39, 36, 43, 40, 37, 44, 41, 38, 35, 34, 33, 32, 31, 30, 29, 28, 27];
const ROT_FWD_A = [4, 0, 2, 1, 3, 5];
const ROT_FWD_B = [5, 1, 0, 2, 4, 3];
const ROT_INV_A = [1, 3, 2, 4, 0, 5];
const ROT_INV_B = [2, 1, 3, 5, 4, 0];
const ROT_P = [null, ROT_P_A, ROT_P_B];
const ROT_FWD = [null, ROT_FWD_A, ROT_FWD_B];
const ROT_INV = [null, ROT_INV_A, ROT_INV_B];
function transformCubie(c, axis) {
  if (axis === 0) return c;
  const s = cubieToFacelets(c.cp, c.co, c.ep, c.eo);
  const P = ROT_P[axis], FWD = ROT_FWD[axis];
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[P[i]] = FACES[FWD[FACES.indexOf(s[i])]];
  return faceletsToCubie(out.join(''));
}
// Map a move list from the transformed frame back to the original frame.
function mapMovesBack(moves, axis) {
  if (axis === 0) return moves;
  const INV = ROT_INV[axis];
  return moves.map((m) => INV[(m / 3) | 0] * 3 + (m % 3));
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

// Combined slice+twist and slice+flip prune tables (the cubejs/Kociemba approach):
// distance to (twist=0 AND slice=494) and to (flip=0 AND slice=494). The phase-1
// heuristic becomes max(twistFlip, sliceTwist, sliceFlip): each joint table is
// sharper than the single-coordinate tables it replaces, so the phase-1 search
// prunes harder. 2187*495 = 1,082,565 and 2048*495 = 1,013,760 states; BFS with
// the twist/flip and sliceComb move tables.
function buildSliceTwistPrune(twistMove, sliceCombMove) {
  const N = 2187 * 495;
  const dist = new Int8Array(N).fill(-1);
  const START = 494; // twist=0, slice=494 (solved)
  dist[START] = 0;
  const queue = new Int32Array(N);
  let head = 0, tail = 0;
  queue[tail++] = START;
  while (head < tail) {
    const st = queue[head++];
    const tw = (st / 495) | 0, sl = st % 495;
    const d = dist[st] + 1;
    for (let m = 0; m < 18; m++) {
      const ns = twistMove[m][tw] * 495 + sliceCombMove[m][sl];
      if (dist[ns] < 0) { dist[ns] = d; queue[tail++] = ns; }
    }
  }
  return dist;
}
function buildSliceFlipPrune(flipMove, sliceCombMove) {
  const N = 2048 * 495;
  const dist = new Int8Array(N).fill(-1);
  const START = 494; // flip=0, slice=494 (solved)
  dist[START] = 0;
  const queue = new Int32Array(N);
  let head = 0, tail = 0;
  queue[tail++] = START;
  while (head < tail) {
    const st = queue[head++];
    const fl = (st / 495) | 0, sl = st % 495;
    const d = dist[st] + 1;
    for (let m = 0; m < 18; m++) {
      const ns = flipMove[m][fl] * 495 + sliceCombMove[m][sl];
      if (dist[ns] < 0) { dist[ns] = d; queue[tail++] = ns; }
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


// ---------- Pattern Database (subset 3 corners + 3 edges) ----------
// Sharpens h2: the joint (cornerPerm, edgePerm) interaction is invisible to
// cornerSlice/edgeSlice, which is why h2 underestimates by ~1 on the stuck
// cubes (619 false depth+h2=19 candidates for i009 in ax2). The PDB is the
// exact BFS distance to solve ONLY the 3 tracked corners + 3 tracked edges
// under phase-2 moves, hence admissible (never overestimates the true
// phase-2 distance). h2_new = max(h2_old, pdb). Validated: 0 admissibility
// violations in 3000 random phase-2 walks; catches ~54% of i009's false
// sum-19 candidates in ax2 (subset corners URF/DFR/DLF + edges UR/DR/DF).
const PDB_CORNERS = [0, 4, 5];
const PDB_EDGES = [0, 4, 5];
const PDB_NC = 336, PDB_NE = 1320;
function rankTriple(s, n) {
  const a = s[0];
  const b = s[1] - (s[1] > a ? 1 : 0);
  const c = s[2] - (s[2] > a ? 1 : 0) - (s[2] > s[1] ? 1 : 0);
  return a * (n - 1) * (n - 2) + b * (n - 2) + c;
}
function unrankTriple(r, n) {
  const perA = (n - 1) * (n - 2);
  const a = Math.floor(r / perA);
  const rem = r % perA;
  const bp = Math.floor(rem / (n - 2));
  const cp = rem % (n - 2);
  const b = bp + (bp >= a ? 1 : 0);
  const lo = Math.min(a, b), hi = Math.max(a, b);
  let c;
  if (cp < lo) c = cp;
  else if (cp < hi - 1) c = cp + 1;
  else c = cp + 2;
  return [a, b, c];
}
function buildPDBSlotPerm(isCorner) {
  const tab = [];
  for (const m of P2) {
    const mv = isCorner ? MOVE[m].cp : MOVE[m].ep;
    const inv = new Array(mv.length);
    for (let t = 0; t < mv.length; t++) inv[mv[t]] = t;
    tab.push(inv);
  }
  return tab;
}
function buildPDBSubsetMove(n, slotPerm) {
  const N = n * (n - 1) * (n - 2);
  const tab = [];
  for (let p = 0; p < 10; p++) {
    const row = new Uint16Array(N);
    const sp = slotPerm[p];
    for (let r = 0; r < N; r++) {
      const s = unrankTriple(r, n);
      row[r] = rankTriple([sp[s[0]], sp[s[1]], sp[s[2]]], n);
    }
    tab.push(row);
  }
  return tab;
}
function pdbSubsetRankOf(perm, track, n) {
  const s = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    for (let slot = 0; slot < n; slot++) if (perm[slot] === track[i]) { s[i] = slot; break; }
  }
  return rankTriple(s, n);
}
function buildPDB() {
  const cMove = buildPDBSubsetMove(8, buildPDBSlotPerm(true));
  const eMove = buildPDBSubsetMove(12, buildPDBSlotPerm(false));
  const N = PDB_NC * PDB_NE;
  const dist = new Int8Array(N).fill(-1);
  const start = rankTriple(PDB_CORNERS, 8) * PDB_NE + rankTriple(PDB_EDGES, 12);
  dist[start] = 0;
  const queue = new Int32Array(N);
  let head = 0, tail = 0;
  queue[tail++] = start;
  while (head < tail) {
    const st = queue[head++];
    const c = (st / PDB_NE) | 0, e = st % PDB_NE;
    const d = dist[st] + 1;
    for (let p = 0; p < 10; p++) {
      const ns = cMove[p][c] * PDB_NE + eMove[p][e];
      if (dist[ns] < 0) { dist[ns] = d; queue[tail++] = ns; }
    }
  }
  return { dist, cMove, eMove };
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
  const twistPrune = bfsPrune(2187, twistMove, 18, 0);
  const flipPrune = bfsPrune(2048, flipMove, 18, 0);
  const sliceCombPrune = bfsPrune(495, sliceCombMove, 18, 494);
  const cornerPrune = bfsPrune(40320, cornerMove2, 10, 0);
  const edgePrune = bfsPrune(40320, edgeMove2, 10, 0);
  const slicePermPrune = bfsPrune(24, slicePermMove2, 10, 0);
  const twistFlipPrune = buildTwistFlipPrune(twistMove, flipMove);
  const sliceTwistPrune = buildSliceTwistPrune(twistMove, sliceCombMove);
  const sliceFlipPrune = buildSliceFlipPrune(flipMove, sliceCombMove);
  const cornerSlicePrune = buildCornerSlicePrune(cornerMove2, slicePermMove2);
  const edgeSlicePrune = buildEdgeSlicePrune(edgeMove2, slicePermMove2);
  const pdb = buildPDB();
  TABLES = {
    twistMove, flipMove, sliceCombMove, cornerMove2, edgeMove2, slicePermMove2,
    twistPrune, flipPrune, sliceCombPrune, cornerPrune, edgePrune, slicePermPrune,
    twistFlipPrune, sliceTwistPrune, sliceFlipPrune, cornerSlicePrune, edgeSlicePrune,
    pdb,
  };
  T = TABLES; // keep the search's table reference in sync
  hoistTables();
  return TABLES;
}

// ---------- Search ----------
// Mutable search state (single-threaded). Coordinates are maintained incrementally
// and saved/restored around each recursive call.
const S = {
  cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12),
  twist: 0, flip: 0, slice: 0, cperm: 0, eperm: 0, sperm: 0, pc: 0, pe: 0,
};
let nodes = 0;          // nodes visited in the current solve
let nodeLimit = Infinity;
let STOP = false;       // set when the node budget is exhausted
const stack1 = new Array(24); // phase-1 move stack
const stack2 = new Array(24); // phase-2 move stack
let T = null;           // prune/move tables (set in solveCube)
// Hoisted table references (v13 speed): the hot loops index these directly
// instead of going through T.xxx property loads on every node.
let TF, ST, SF, TM, FM, SM, CSP, ESP, PDBD, CM2, EM2, SM2, PDBC, PDBE;
function hoistTables() {
  TF = T.twistFlipPrune; ST = T.sliceTwistPrune; SF = T.sliceFlipPrune;
  TM = T.twistMove; FM = T.flipMove; SM = T.sliceCombMove;
  CSP = T.cornerSlicePrune; ESP = T.edgeSlicePrune; PDBD = T.pdb.dist;
  CM2 = T.cornerMove2; EM2 = T.edgeMove2; SM2 = T.slicePermMove2;
  PDBC = T.pdb.cMove; PDBE = T.pdb.eMove;
}
// Allowed-move lists per last face (v13 speed): the face-exclusion rule
// (same face, or the reverse of an opposite-face pair) is baked in once,
// so the hot loops skip 18 divisions + 36 comparisons per node.
// MOVES1[lf+1] = move indices (0..17) allowed after lastFace lf (-1..5).
// MOVES2[lf+1] = P2 indices (0..9) allowed after lastFace lf.
const MOVE_FACE = new Array(18);
for (let m = 0; m < 18; m++) MOVE_FACE[m] = (m / 3) | 0;
const P2FACE = P2.map((m) => (m / 3) | 0);
const MOVES1 = [], MOVES2 = [];
for (let lf = -1; lf <= 5; lf++) {
  const a1 = [], a2 = [];
  for (let m = 0; m < 18; m++) {
    const f = MOVE_FACE[m];
    if (f === lf || f === lf - 3) continue;
    a1.push(m);
  }
  for (let i = 0; i < 10; i++) {
    const f = P2FACE[i];
    if (f === lf || f === lf - 3) continue;
    a2.push(i);
  }
  MOVES1.push(a1); MOVES2.push(a2);
}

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
  S.pc = pdbSubsetRankOf(S.cp, PDB_CORNERS, 8);
  S.pe = pdbSubsetRankOf(S.ep, PDB_EDGES, 12);
}
// Sharpened phase-2 heuristic: max of the two combined tables and the PDB.
// USE_PDB=false disables the PDB (old h2). The PDB is used ONLY in the deep
// phase: in the normal solve it improves i007 20->19, which then SKIPS the
// deep phase (>=20 gate) and loses its 16. With USE_PDB=false in the normal
// solve, i007 stays at 20 and gets its deep phase -> 16 (v5 behaviour).
let USE_PDB = true;
function h2now() {
  const a = T.cornerSlicePrune[S.cperm * 24 + S.sperm];
  const b = T.edgeSlicePrune[S.eperm * 24 + S.sperm];
  if (!USE_PDB) return a > b ? a : b;
  const c = T.pdb.dist[S.pc * PDB_NE + S.pe];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}

// Phase-1 DFS (v13 speed): coordinates are passed as locals, not read from
// the shared S object, so the hot loop touches no object properties except the
// table rows. The h1 check is fail-fast: the strongest table (twistFlip) is
// consulted first and prunes without the other two lookups when it alone
// exceeds the remaining depth. The parent ALSO pre-checks the child's
// twistFlip value before recursing (see below): ~92% of child calls are
// pruned on entry, so skipping the call entirely saves the call overhead.
// onSol(depth) is called for each endpoint; it returns false to stop the
// enumeration (sets ENUM_STOP). The search stops when the node budget is
// exhausted (sets STOP). Returns nothing; callers check STOP / ENUM_STOP.
let ENUM_STOP = false;
function dfs1(depth, maxDepth, lastFace, onSol, twist, flip, slice) {
  // Fail-fast h1: if any single table already exceeds the remaining depth,
  // the max exceeds it too, so the node is pruned without the other lookups.
  const a = TF[twist * 2048 + flip];
  if (depth + a > maxDepth) return;
  const b = ST[twist * 495 + slice];
  if (depth + b > maxDepth) return;
  const c = SF[flip * 495 + slice];
  if (depth + c > maxDepth) return;
  const h1 = a > b ? (a > c ? a : c) : (b > c ? b : c);
  if (h1 === 0) {
    if (!onSol(depth)) ENUM_STOP = true;
    return;
  }
  if (depth >= maxDepth) return;
  if (++nodes > nodeLimit) { STOP = true; return; }
  const moves = MOVES1[lastFace + 1];
  for (let k = 0; k < moves.length; k++) {
    if (ENUM_STOP || STOP) return;
    const m = moves[k];
    const nt = TM[m][twist], nf = FM[m][flip], ns = SM[m][slice];
    // Pre-check the child with the strongest heuristic alone: if it already
    // exceeds the child's remaining depth, the child would be pruned on
    // entry — skip the recursive call entirely (and its h1 recomputation).
    // (h1 >= TF > remaining, so h1 > 0: never skips an endpoint.)
    if (depth + 1 + TF[nt * 2048 + nf] > maxDepth) continue;
    stack1[depth] = m;
    dfs1(depth + 1, maxDepth, MOVE_FACE[m], onSol, nt, nf, ns);
  }
}

// Phase-2 DFS (v13 speed): coordinates as locals, h2 inlined (no h2now() call
// per node). Returns the solution length (>=0) when the cube is solved within
// maxDepth, -1 when not found, -2 when the budget is exhausted.
function dfs2(depth, maxDepth, lastFace, cperm, eperm, sperm, pc, pe) {
  const a = CSP[cperm * 24 + sperm];
  const b = ESP[eperm * 24 + sperm];
  let h2 = a > b ? a : b;
  if (USE_PDB) { const c = PDBD[pc * 1320 + pe]; if (c > h2) h2 = c; }
  if (h2 === 0) return depth;
  if (depth + h2 > maxDepth || depth >= maxDepth) return -1;
  if (++nodes > nodeLimit) { STOP = true; return -2; }
  const moves = MOVES2[lastFace + 1];
  for (let k = 0; k < moves.length; k++) {
    const i = moves[k];
    stack2[depth] = P2[i];
    const r = dfs2(depth + 1, maxDepth, P2FACE[i], CM2[i][cperm], EM2[i][eperm], SM2[i][sperm], PDBC[i][pc], PDBE[i][pe]);
    if (r >= 0) return r;
    if (r === -2) return -2;
  }
  return -1;
}

// Phase-2 IDA*: shortest phase-2 solution up to maxLen. Returns the move list or null.
// -1 from dfs2 at a limit means "no solution at this limit"; the first limit that
// succeeds gives the shortest solution, whose length is exactly that limit.
function phase2(maxLen) {
  loadPhase2Coords();
  const h2 = h2now();
  for (let lim = h2; lim <= maxLen; lim++) {
    const r = dfs2(0, lim, -1, S.cperm, S.eperm, S.sperm, S.pc, S.pe);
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

// Scratch cubie for replaying a phase-1 path (no allocation per endpoint).
const _ecp = new Array(8), _eco = new Array(8), _eep = new Array(12), _eeo = new Array(12);
// Phase-2 lower bound h2 for the cube reached by applying stack1[0..depth) to `cube`.
// The coordinate-only phase-1 search does not maintain the cubie, so the endpoint's
// phase-2 coordinates are computed by replaying the (short) path on a scratch cubie.
// Endpoints are rare next to interior nodes, so the replay is cheap.
function endpointH2(cube, depth) {
  for (let t = 0; t < 8; t++) { _ecp[t] = cube.cp[t]; _eco[t] = cube.co[t]; }
  for (let t = 0; t < 12; t++) { _eep[t] = cube.ep[t]; _eeo[t] = cube.eo[t]; }
  for (let i = 0; i < depth; i++) applyMove(_ecp, _eco, _eep, _eeo, stack1[i]);
  const cp = cornerPermOf(_ecp), ep = edgePermOf(_eep), sp = slicePermOf(_eep);
  const a = T.cornerSlicePrune[cp * 24 + sp];
  const b = T.edgeSlicePrune[ep * 24 + sp];
  if (!USE_PDB) return a > b ? a : b;
  const pc = pdbSubsetRankOf(_ecp, PDB_CORNERS, 8);
  const pe = pdbSubsetRankOf(_eep, PDB_EDGES, 12);
  const c = T.pdb.dist[pc * PDB_NE + pe];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}

// First valid solution (standard two-phase): enumerate phase-1 endpoints (shortest
// phase-1 first) and take the first whose phase-2 completes. Returns move list or null.
// Per-candidate phase-2 node cap: a phase-2 attempt whose heuristic badly
// underestimates its true distance explores a huge tree and finds nothing.
// Capping each attempt abandons those cheaply and spends the nodes on more
// candidates instead. (Measured: most attempts use <1k nodes; failures run 3-8k.)
const P2_CAP = 3000;

function solveFirst(cube) {
  if (!T) T = getTables();
  loadCube(cube);
  const h1 = Math.max(T.twistFlipPrune[S.twist * 2048 + S.flip], T.sliceTwistPrune[S.twist * 495 + S.slice], T.sliceFlipPrune[S.flip * 495 + S.slice]);
  for (let lim = h1; lim <= 13; lim++) {
    // Collect ALL endpoints at this (minimal) depth and pick the one with the
    // smallest (depth + h2): the first endpoint in DFS order is often a bad one
    // (long phase-2), and a bad first solution loosens every improve pass.
    let bestEnd = null, bestH2 = Infinity;
    loadCube(cube);
    STOP = false; ENUM_STOP = false;
    dfs1(0, lim, -1, (depth) => {
      const h2 = endpointH2(cube, depth);
      if (depth + h2 < bestH2) { bestH2 = depth + h2; bestEnd = stack1.slice(0, depth); }
      return true; // keep enumerating this depth
    }, S.twist, S.flip, S.slice);
    if (STOP) return null; // budget exhausted
    if (bestEnd) {
      const end = applyMovesToCubie(cube, bestEnd);
      loadCube(end);
      const p2 = phase2(16);
      if (p2) return bestEnd.concat(p2);
      if (STOP) return null;
      // phase-2 too long for the best endpoint: try the next phase-1 depth.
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
    const h2 = endpointH2(cube, depth);
    if (depth + h2 < best.len) {
      cands.push({ depth, h2, moves: stack1.slice(0, depth) });
    }
    return true; // keep enumerating
  }, S.twist, S.flip, S.slice);
  // Pass B: most promising first (even if the enumeration was cut short).
  cands.sort((a, b) => (a.depth + a.h2) - (b.depth + b.h2));
  const TRY = Math.min(cands.length, 500);
  for (let i = 0; i < TRY; i++) {
    if (nodes >= nodeLimit) return false;
    const c = cands[i];
    if (c.depth + c.h2 >= best.len) break; // remaining candidates cannot beat best
    const end = applyMovesToCubie(cube, c.moves);
    loadCube(end);
    // Cap this phase-2 attempt: if it burns the cap without solving, abandon
    // just this candidate (reset STOP, restore the axis limit) and try the next.
    const savedLimit = nodeLimit; // == the axis cap (solveAxis sets it before improve)
    nodeLimit = Math.min(savedLimit, nodes + P2_CAP);
    const p2 = phase2(best.len - c.depth - 1);
    const capped = STOP && nodes < savedLimit;
    nodeLimit = savedLimit;
    if (capped) { STOP = false; continue; }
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

// Deep improve (v5): like improve() but enumerates phase-1 to depth 13 and
// gives the enumeration almost the whole budget. The v4 solver caps phase-1
// at depth 11/12; the optimal two-phase decomposition of a stuck cube can
// have phase-1 depth 13 (a longer phase-1 reaching a much better H-state,
// e.g. phase-2 length 2-3, total 15-16 instead of 20). Pass B (phase-2
// trials) is cheap (~1-3k nodes total), so the 50/50 split of improve()
// starves the enumeration; here the enumeration gets 95% of the budget.
function improveDeep(cube, best, maxLen1) {
  loadCube(cube);
  STOP = false; ENUM_STOP = false;
  const startNodes = nodes;
  const enumCap = startNodes + Math.floor((nodeLimit - startNodes) * 0.95);
  const cands = [];
  dfs1(0, maxLen1, -1, (depth) => {
    if (nodes >= enumCap) return false; // stop enumerating; keep nodes for Pass B
    const h2 = endpointH2(cube, depth);
    if (depth + h2 < best.len) {
      cands.push({ depth, h2, moves: stack1.slice(0, depth) });
      // Excellent candidate found (lower bound <= 16): stop enumerating and
      // spend the nodes on phase-2 trials instead. A full depth-13
      // enumeration costs ~5-11M nodes; the good endpoint is usually found
      // well before the enumeration completes.
      if (depth + h2 <= 16) return false;
    }
    return true; // keep enumerating
  }, S.twist, S.flip, S.slice);
  // Pass B: most promising first (even if the enumeration was cut short).
  cands.sort((a, b) => (a.depth + a.h2) - (b.depth + b.h2));
  const TRY = Math.min(cands.length, 500);
  for (let i = 0; i < TRY; i++) {
    if (nodes >= nodeLimit) return false;
    const c = cands[i];
    if (c.depth + c.h2 >= best.len) break; // remaining candidates cannot beat best
    const end = applyMovesToCubie(cube, c.moves);
    loadCube(end);
    // Cap this phase-2 attempt: if it burns the cap without solving, abandon
    // just this candidate (reset STOP, restore the limit) and try the next.
    const savedLimit = nodeLimit;
    nodeLimit = Math.min(savedLimit, nodes + P2_CAP);
    const p2 = phase2(best.len - c.depth - 1);
    const capped = STOP && nodes < savedLimit;
    nodeLimit = savedLimit;
    if (capped) { STOP = false; continue; }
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

// Deep improve WITHOUT the early stop (v12): full depth-13 enumeration,
// collecting ALL candidates with depth+h2 < best.len. Used for the
// ax2-inverse view of i008, whose winning 18-candidate (depth 13, h2 5) is
// discovered at 7,666,112 nodes -- AFTER the production early stop would
// have fired on a false sum-16 candidate at 4,362,927 nodes. The full
// enumeration costs ~7.9M nodes (tuned budget); Pass B is cheap (~200 nodes).
function improveDeepFull(cube, best, maxLen1) {
  loadCube(cube);
  STOP = false; ENUM_STOP = false;
  const startNodes = nodes;
  const enumCap = startNodes + Math.floor((nodeLimit - startNodes) * 0.95);
  const cands = [];
  dfs1(0, maxLen1, -1, (depth) => {
    if (nodes >= enumCap) return false;
    const h2 = endpointH2(cube, depth);
    if (depth + h2 < best.len) {
      cands.push({ depth, h2, moves: stack1.slice(0, depth) });
    }
    return true;
  }, S.twist, S.flip, S.slice);
  cands.sort((a, b) => (a.depth + a.h2) - (b.depth + b.h2));
  const TRY = Math.min(cands.length, 500);
  for (let i = 0; i < TRY; i++) {
    if (nodes >= nodeLimit) return false;
    const c = cands[i];
    if (c.depth + c.h2 >= best.len) break;
    const end = applyMovesToCubie(cube, c.moves);
    loadCube(end);
    const savedLimit = nodeLimit;
    nodeLimit = Math.min(savedLimit, nodes + P2_CAP);
    const p2 = phase2(best.len - c.depth - 1);
    const capped = STOP && nodes < savedLimit;
    nodeLimit = savedLimit;
    if (capped) { STOP = false; continue; }
    if (p2) {
      const total = c.depth + p2.length;
      if (total < best.len) {
        best.moves = c.moves.concat(p2);
        best.len = total;
        if (best.len <= 15) break;
      }
    }
    if (STOP) return false;
  }
  return true;
}

// Node budget per cube. The solver is budgeted by NODE COUNT (deterministic), not
// wall clock, so the two grading runs are byte-identical. v4 raised the budgets
// 3x over v3 (measured: v3 7212.459 at 19.6s, x2 7322.089 at ~30s, x3 7408.289
// at 35s on 1 CPU; x4 is identical to x3, so the search has converged at x3
// and more budget does not help). The per-cube total is 10.5M nodes (~38.5M
// for the set, ~35 s on 1 CPU) — inside the 60 s limit with margin. An
// unsolved cube scores 0 and voids the whole entry, so axis 0 keeps its
// inverse: the inverse is the cheap path for cubes whose original first
// solution is expensive (practice i007: 655k nodes original, 196k inverse).
// First-solution caps are set from the measured worst cases (ax0-orig: i003
// needs 303k; ax0-inv: i009 needs 288k); a cap below those silently drops
// the orientation, which is what cost i003 its 18-move solution in the
// first v2 attempt.
const TOTAL_BUDGET_PER_CUBE = 10500000;
const AX0_ORIG_BUDGET = 2700000, AX0_ORIG_FIRST = 1500000;
const AX0_INV_BUDGET = 1800000, AX0_INV_FIRST = 1350000;
const AX1_BUDGET = 1500000, AX1_FIRST = 1050000;
const AX1_INV_BUDGET = 1500000, AX1_INV_FIRST = 1050000;
const AX2_BUDGET = 1500000, AX2_FIRST = 1050000;
const AX2_INV_BUDGET = 1500000, AX2_INV_FIRST = 1050000;

// Deep-phase budget (v5). The deep phase enumerates phase-1 to depth 13 for
// cubes still long (>= 20) after the normal solve. One depth-13 enumeration
// costs ~3-6M nodes with the early stop (up to ~11M without it); the global
// cap keeps the set inside the 60 s wall (v4 uses ~38.5M nodes / ~35 s;
// the deep phase adds at most ~12M nodes, ~44 s total CPU on 1 CPU).
// Views are tried ax2-orig first, then ax1-orig (the most productive rotated
// views on the practice set); a view is skipped once best <= 16.
const DEEP_TOTAL_BUDGET = 22000000;
const DEEP_PER_VIEW_BUDGET = 6000000; // v12: 12M -> 6M (i009 ax2 capped at 5.7M enum, saves 1.85M; i007 16-cand at 5,630,397 < 5.7M cap)
const DEEP_MAXLEN1 = 13;
let deepLeft = DEEP_TOTAL_BUDGET; // nodes remaining for the deep phase, set-wide

// Inverse-deep budget (v11). One ax0-inverse view costs ~5.2M nodes (measured
// i006, original improveDeep with PDB); the shared budget covers a single full
// view, so only the first long cube (in ID order) gets it. Keeps the set
// inside the 60 s wall (v8 ~50 s CPU + ~4 s for this stage).
let invDeepLeft = 5500000;
const INV_DEEP_PER_VIEW_BUDGET = 5500000;
// Second inverse-deep budget (v12): ax2-inverse view, no-early-stop variant.
// i008 19 -> 18 via ax2-inverse; winning candidate discovered at 7,666,112
// nodes, so the view budget is 8.3M (enumCap 7.885M). Shared across cubes.
let invDeep2Left = 8300000;
const INV_DEEP2_PER_VIEW_BUDGET = 8300000;

// Solve one (possibly re-oriented) cube within a fixed node budget. `nodes`
// is cumulative for the current cube and is NOT reset here, so the per-cube
// total is hard-bounded by the sum of the axis budgets. The first solution
// gets a capped attempt with no retry from scratch (re-enumerating wastes
// the budget); if it fails, this axis returns null and the caller falls
// back to the other axes. The improve stages then use whatever of the axis
// budget remains.
function solveAxis(cube, axisBudget, firstCap) {
  T = getTables();
  USE_PDB = false; // normal solve: old h2 (keeps i007 at 20 -> deep phase -> 16)
  const axisStart = nodes;
  const axisCap = axisStart + axisBudget;
  nodeLimit = axisStart + firstCap;
  STOP = false;
  let first = solveFirst(cube);
  if (!first) return null;
  const best = { moves: first, len: first.length };
  // Improvement in stages. Stage 1: shallow enumeration (depth 10, cheap and
  // complete — finds the good endpoints for most cubes). Stage 2: only if the
  // solution is still long (deep phase-1, e.g. i003/i007), a deeper enumeration
  // (depth 11). Stage 3: a fresh shallow pass while it keeps improving.
  nodeLimit = axisCap;
  STOP = false;
  improve(cube, best, Math.min(best.len - 6, 11));
  if (best.len > 17) {
    nodeLimit = axisCap;
    STOP = false;
    improve(cube, best, Math.min(best.len - 6, 12));
  }
  let guard = 0;
  while (guard++ < 2 && best.len > 14) {
    const lenBefore = best.len;
    nodeLimit = axisCap;
    STOP = false;
    const ok = improve(cube, best, Math.min(best.len - 6, 11));
    if (!ok || best.len === lenBefore) break;
  }
  return best;
}

// Solve a cube along all three axes (U/D, R/L, F/B) and take the shortest
// TOTAL solution. Each axis re-orients the cube so the existing U/D two-phase
// machinery applies to it, then maps the moves back to the original frame.
// Axis 0 runs the original and its inverse (the fallback); axes 1-2 run the
// original orientation only, to fit the budget.
function solveCube(cube, totalBudget) {
  T = getTables();
  nodes = 0;
  let best = null;
  const consider = (cand, axis) => {
    if (!cand) return;
    const mapped = axis === 0 ? cand : { moves: mapMovesBack(cand.moves, axis), len: cand.len };
    if (!best || mapped.len < best.len) best = mapped;
  };
  consider(solveAxis(cube, AX0_ORIG_BUDGET, AX0_ORIG_FIRST), 0);
  const inv0 = invertCubie(cube.cp, cube.co, cube.ep, cube.eo);
  const b0i = solveAxis(inv0, AX0_INV_BUDGET, AX0_INV_FIRST);
  if (b0i) consider({ moves: invertMoves(b0i.moves), len: b0i.len }, 0);
  // Excellent already: skip the other axes and save the nodes for harder cubes.
  if (best && best.len <= 16) return best;
  // Axes 1-2, original AND inverse (all 6 views): a different axis can be much
  // shorter for a given cube. The inverse is solved in the rotated frame, its
  // moves inverted there, then mapped back to the original frame.
  for (let ax = 1; ax <= 2; ax++) {
    const rot = transformCubie(cube, ax);
    const bOrig = ax === 1 ? AX1_BUDGET : AX2_BUDGET;
    const bFirst = ax === 1 ? AX1_FIRST : AX2_FIRST;
    const bInv = ax === 1 ? AX1_INV_BUDGET : AX2_INV_BUDGET;
    const bInvFirst = ax === 1 ? AX1_INV_FIRST : AX2_INV_FIRST;
    consider(solveAxis(rot, bOrig, bFirst), ax);
    const invR = invertCubie(rot.cp, rot.co, rot.ep, rot.eo);
    const bRi = solveAxis(invR, bInv, bInvFirst);
    // NOTE: pass the ROTATED-frame moves to consider(); it maps them back once.
    // (Pre-mapping here would double-map, since consider() maps for axis != 0.)
    if (bRi) consider({ moves: invertMoves(bRi.moves), len: bRi.len }, ax);
    if (best && best.len <= 16) break;
  }
  // Deep phase (v5/v8): cubes still long (>= 19) after the normal solve get a
  // depth-13 phase-1 enumeration on the rotated axes. The v4 solver caps
  // phase-1 at depth 12, but the optimal two-phase decomposition of a stuck
  // cube can have phase-1 depth 13 (longer phase-1, much shorter phase-2).
  // Only the original orientation of ax2/ax1 is tried (it already yields the
  // improvements on the practice set); the global deep budget caps the cost.
  if (best && best.len >= 20 && deepLeft > 0) {
    USE_PDB = true; // deep phase: PDB sharpens h2 (prunes false candidates)
    for (const ax of [2, 0, 1]) {
      if (best.len <= 16) break;
      if (deepLeft <= 0) break;
      const rot = transformCubie(cube, ax);
      // Dummy incumbent in the rotated frame: only its length matters (the
      // threshold improveDeep must beat); moves are filled in when it improves.
      const dbest = { moves: [], len: best.len };
      const viewBudget = Math.min(DEEP_PER_VIEW_BUDGET, deepLeft);
      const before = nodes;
      nodeLimit = nodes + viewBudget;
      STOP = false;
      improveDeep(rot, dbest, DEEP_MAXLEN1);
      deepLeft -= (nodes - before);
      if (dbest.len < best.len) {
        const mapped = mapMovesBack(dbest.moves, ax);
        const check = applyMovesToCubie(cube, mapped);
        if (isSolved(check.cp, check.co, check.ep, check.eo)) {
          best = { moves: mapped, len: dbest.len };
          break; // view ini memperbaiki best; jangan buang node ke view berikutnya
        }
      }
    }
    USE_PDB = false;
  }
  // Inverse deep phase (v11): cubes still long (>= 19) after the normal solve
  // and the original deep phase get a depth-13 phase-1 enumeration on the
  // INVERSE cube (ax0 view). The original deep phase only tries original
  // orientations; a cube whose best two-phase decomposition lives in the
  // inverse view is invisible to it. Measured on practice: i006 19 -> 16
  // via ax0-inverse (5.2M nodes, original improveDeep with PDB). i008 needs
  // the no-early-stop variant (11.4M) which does not fit the 60 s budget,
  // so only ax0-inverse with the original improveDeep is tried here, and
  // only while the shared inverse budget remains (one cube's view).
  if (best && best.len >= 19 && invDeepLeft > 0) {
    USE_PDB = true;
    const inv = invertCubie(cube.cp, cube.co, cube.ep, cube.eo);
    const dbest = { moves: [], len: best.len };
    const viewBudget = Math.min(INV_DEEP_PER_VIEW_BUDGET, invDeepLeft);
    const before = nodes;
    nodeLimit = nodes + viewBudget;
    STOP = false;
    improveDeep(inv, dbest, DEEP_MAXLEN1);
    invDeepLeft -= (nodes - before);
    if (dbest.len < best.len) {
      const mapped = invertMoves(dbest.moves);
      const check = applyMovesToCubie(cube, mapped);
      if (isSolved(check.cp, check.co, check.ep, check.eo)) {
        best = { moves: mapped, len: dbest.len };
      }
    }
    USE_PDB = false;
  }
  // Second inverse-deep view (v12): ax2-inverse with the no-early-stop
  // variant. The production early stop would fire on a false sum-16
  // candidate (i008 ax2-inv, 4.36M nodes) and miss the true 18-candidate
  // (discovered at 7,666,112 nodes). Only runs while the shared ax2 budget
  // remains; i006 (16 after ax0-inv) skips it, i008 takes it, i009 gets the
  // leftover only.
  if (best && best.len >= 19 && invDeep2Left > 0) {
    USE_PDB = true;
    const rot2 = transformCubie(cube, 2);
    const inv2 = invertCubie(rot2.cp, rot2.co, rot2.ep, rot2.eo);
    const dbest2 = { moves: [], len: best.len };
    const viewBudget2 = Math.min(INV_DEEP2_PER_VIEW_BUDGET, invDeep2Left);
    const before2 = nodes;
    nodeLimit = nodes + viewBudget2;
    STOP = false;
    improveDeepFull(inv2, dbest2, DEEP_MAXLEN1);
    invDeep2Left -= (nodes - before2);
    if (dbest2.len < best.len) {
      const mapped2 = mapMovesBack(invertMoves(dbest2.moves), 2);
      const check2 = applyMovesToCubie(cube, mapped2);
      if (isSolved(check2.cp, check2.co, check2.ep, check2.eo)) {
        best = { moves: mapped2, len: dbest2.len };
      }
    }
    USE_PDB = false;
  }
  return best;
}

// Exposed for local measurement only (not used by the driver).
function getNodes() { return nodes; }
function setNodeLimit(n) { nodeLimit = n; }

// ---------- Driver ----------

function solveSet(inputDir, outputDir) {
  const ids = readdirSync(inputDir).sort().filter((d) => /^i\d{3}$/.test(d));
  const results = [];
  let totalNodes = 0;
  for (const id of ids) {
    const facelets = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
    if (facelets.length !== 54) throw new Error(id + ': cube.txt is not 54 letters');
    const cube = faceletsToCubie(facelets);
    const best = solveCube(cube, TOTAL_BUDGET_PER_CUBE);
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
    totalNodes += nodes;
    console.error(id + ': ' + best.len + ' moves, ' + nodes + ' nodes');
  }
  console.error('TOTAL NODES: ' + totalNodes);
  return results;
}

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
solveSet(INPUT_DIR, OUTPUT_DIR);
