/**
 * Floor plan reconstruction from replay data alone (no game assets).
 *
 *  - Floors: peaks in the heights players stood at (plus peaks in map-object heights for
 *    floors nobody visited).
 *  - Building footprint: the replay's static map objects (wall panels, doors, windows…)
 *    sit on the building's walls; closing and hole-filling their occupancy gives each
 *    floor's outline.
 *  - Walls: runs of collinear map objects become wall segments.
 *  - Walkable area: every position a player stood on, across all rounds.
 */
import type { MatchData } from "../types.ts";

export interface PlanFloor {
  index: number;
  label: string;
  /** Floor elevation (m). */
  z: number;
  /** Elevation of the floor above, or z + 4. */
  top: number;
  /** Grid bitmaps (cols × rows, row-major, y-up: row 0 = minimum y). */
  footprint: Uint8Array;
  walkable: Uint8Array;
  /** Wall segments, flat [x1, y1, x2, y2, …] in world metres. */
  walls: number[];
  /** Map objects on this floor, flat [x, y, z, yaw]. */
  objects: number[];
}

export interface FloorPlan {
  cell: number;
  x0: number;
  y0: number;
  cols: number;
  rows: number;
  floors: PlanFloor[];
}

const STOREY = 2.6;

function matchObjects(match: MatchData): number[] {
  if (match.mapObjects?.length) return match.mapObjects;
  for (const r of match.rounds) if (r.mapObjects?.length) return r.mapObjects;
  return [];
}

/** Detects floor elevations from where players stood and where map objects are. */
export function detectFloors(heights: number[], objectHeights: number[]): number[] {
  const floors: number[] = [];
  const bin = 0.25;
  const counts = new Map<number, number>();
  for (const h of heights) counts.set(Math.round(h / bin), (counts.get(Math.round(h / bin)) ?? 0) + 1);
  const min = Math.max(12, heights.length * 0.02);
  for (const [k, c] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
    if (c < min) break;
    const z = k * bin;
    if (floors.some((f) => Math.abs(f - z) < STOREY)) continue;
    floors.push(z);
  }
  // refine to the mean of nearby standing heights
  for (let i = 0; i < floors.length; i++) {
    let s = 0;
    let n = 0;
    for (const h of heights)
      if (Math.abs(h - floors[i]) < 0.6) {
        s += h;
        n++;
      }
    if (n) floors[i] = s / n;
  }
  // floors nobody visited: dense layers of map objects
  const ob = new Map<number, number>();
  for (const h of objectHeights) ob.set(Math.floor(h / 0.5), (ob.get(Math.floor(h / 0.5)) ?? 0) + 1);
  const omin = Math.max(20, objectHeights.length * 0.06);
  for (const [k, c] of [...ob.entries()].sort((a, b) => b[1] - a[1])) {
    if (c < omin) break;
    const z = k * 0.5;
    if (floors.some((f) => Math.abs(f - z) < STOREY + 0.4)) continue;
    // only when it is the bottom of a layer (objects stand on floors)
    if ((ob.get(k - 1) ?? 0) > c * 0.5) continue;
    floors.push(z);
  }
  if (floors.length === 0) floors.push(0);
  return floors.sort((a, b) => a - b);
}

function labelFloors(zs: number[]): string[] {
  // ground floor: the floor closest to z = 0 (Siege maps are modelled around it)
  let g = 0;
  zs.forEach((z, i) => {
    if (Math.abs(z) < Math.abs(zs[g])) g = i;
  });
  return zs.map((_, i) => (i < g ? (g - i === 1 ? "Basement" : `B${g - i}`) : `${i - g + 1}F`));
}

class Grid {
  readonly cols: number;
  readonly rows: number;
  readonly cell: number;
  readonly x0: number;
  readonly y0: number;
  constructor(x0: number, y0: number, cols: number, rows: number, cell: number) {
    this.x0 = x0;
    this.y0 = y0;
    this.cols = cols;
    this.rows = rows;
    this.cell = cell;
  }
  mask() {
    return new Uint8Array(this.cols * this.rows);
  }
  ci(x: number) {
    return Math.floor((x - this.x0) / this.cell);
  }
  ri(y: number) {
    return Math.floor((y - this.y0) / this.cell);
  }
  disk(m: Uint8Array, x: number, y: number, r: number) {
    const c = this.ci(x);
    const rr = this.ri(y);
    const n = Math.ceil(r / this.cell);
    const r2 = (r / this.cell) ** 2;
    for (let dy = -n; dy <= n; dy++)
      for (let dx = -n; dx <= n; dx++) {
        if (dx * dx + dy * dy > r2) continue;
        const cx = c + dx;
        const cy = rr + dy;
        if (cx >= 0 && cy >= 0 && cx < this.cols && cy < this.rows) m[cy * this.cols + cx] = 1;
      }
  }
  /** Morphological dilation with a square-ish (chamfer) radius in cells. */
  dilate(m: Uint8Array, n: number) {
    let cur = m;
    for (let i = 0; i < n; i++) {
      const next = new Uint8Array(cur);
      for (let y = 0; y < this.rows; y++)
        for (let x = 0; x < this.cols; x++) {
          if (cur[y * this.cols + x]) continue;
          const plus = i % 2 === 0; // alternate cross / square for a rounder shape
          let hit = false;
          for (let dy = -1; dy <= 1 && !hit; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              if (plus && dx !== 0 && dy !== 0) continue;
              const xx = x + dx;
              const yy = y + dy;
              if (xx >= 0 && yy >= 0 && xx < this.cols && yy < this.rows && cur[yy * this.cols + xx]) {
                hit = true;
                break;
              }
            }
          if (hit) next[y * this.cols + x] = 1;
        }
      cur = next;
    }
    return cur;
  }
  erode(m: Uint8Array, n: number) {
    const inv = m.map((v) => (v ? 0 : 1));
    return this.dilate(inv, n).map((v) => (v ? 0 : 1));
  }
  /** Removes 4-connected islands smaller than `minCells`. */
  keepLarge(m: Uint8Array, minCells: number) {
    const label = new Int32Array(m.length).fill(-1);
    const out = new Uint8Array(m.length);
    for (let start = 0; start < m.length; start++) {
      if (!m[start] || label[start] >= 0) continue;
      const comp: number[] = [start];
      label[start] = start;
      for (let k = 0; k < comp.length; k++) {
        const i = comp[k];
        const x = i % this.cols;
        for (const n of [x > 0 ? i - 1 : -1, x < this.cols - 1 ? i + 1 : -1, i - this.cols, i + this.cols]) {
          if (n < 0 || n >= m.length || !m[n] || label[n] >= 0) continue;
          label[n] = start;
          comp.push(n);
        }
      }
      if (comp.length >= minCells) for (const i of comp) out[i] = 1;
    }
    return out;
  }
  /** Sets every 0-cell not connected to the border. */
  fillHoles(m: Uint8Array) {
    const out = new Uint8Array(m.length).fill(1);
    const stack: number[] = [];
    const push = (x: number, y: number) => {
      const i = y * this.cols + x;
      if (m[i] || !out[i]) return;
      out[i] = 0;
      stack.push(i);
    };
    for (let x = 0; x < this.cols; x++) {
      push(x, 0);
      push(x, this.rows - 1);
    }
    for (let y = 0; y < this.rows; y++) {
      push(0, y);
      push(this.cols - 1, y);
    }
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % this.cols;
      const y = (i - x) / this.cols;
      if (x > 0) push(x - 1, y);
      if (x < this.cols - 1) push(x + 1, y);
      if (y > 0) push(x, y - 1);
      if (y < this.rows - 1) push(x, y + 1);
    }
    return out;
  }
}

/**
 * Groups collinear upright objects into wall segments. Runs on the same line are joined
 * across gaps up to `join` metres; then openings are cut wherever a player stepped across
 * the wall (`steps`: flat [x1, y1, x2, y2, …] movement steps on this floor).
 */
export function wallSegments(objects: number[][], steps: number[] = [], join = 3.2): number[] {
  const byDir = new Map<number, number[][]>();
  for (const o of objects) {
    let a = o[3] % Math.PI;
    if (a < 0) a += Math.PI;
    const k = Math.round(a / (Math.PI / 36)) % 36; // 5° buckets
    (byDir.get(k) ?? byDir.set(k, []).get(k)!).push(o);
  }
  const out: number[] = [];
  for (const [k, list] of byDir) {
    const a = (k * Math.PI) / 36;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const pts = list.map((o) => ({ u: o[0] * c + o[1] * s, v: -o[0] * s + o[1] * c })).sort((p, q) => p.v - q.v);
    // steps in the same rotated frame
    const st: number[] = [];
    for (let i = 0; i + 3 < steps.length; i += 4) {
      st.push(steps[i] * c + steps[i + 1] * s, -steps[i] * s + steps[i + 1] * c, steps[i + 2] * c + steps[i + 3] * s, -steps[i + 2] * s + steps[i + 3] * c);
    }
    let i = 0;
    while (i < pts.length) {
      let j = i + 1;
      while (j < pts.length && pts[j].v - pts[j - 1].v < 0.35) j++;
      const line = pts.slice(i, j).sort((p, q) => p.u - q.u);
      const v = line.reduce((acc, p) => acc + p.v, 0) / line.length;
      let start = 0;
      for (let m = 1; m <= line.length; m++) {
        if (m === line.length || line[m].u - line[m - 1].u > join) {
          const run = line.slice(start, m);
          start = m;
          const u1 = run[0].u - 0.45;
          const u2 = run[run.length - 1].u + 0.45;
          if (run.length < 2 && u2 - u1 < 0.9) continue;
          // openings: where movement steps cross this line within the run
          const cuts: [number, number][] = [];
          for (let q = 0; q < st.length; q += 4) {
            const v1 = st[q + 1] - v;
            const v2 = st[q + 3] - v;
            if (v1 * v2 > 0 || v1 === v2) continue;
            const f = v1 / (v1 - v2);
            const u = st[q] + (st[q + 2] - st[q]) * f;
            if (u > u1 - 0.5 && u < u2 + 0.5) cuts.push([u - 0.65, u + 0.65]);
          }
          cuts.sort((p, q) => p[0] - q[0]);
          let cur = u1;
          const emit = (from: number, to: number) => {
            if (to - from >= 0.35) out.push(from * c - v * s, from * s + v * c, to * c - v * s, to * s + v * c);
          };
          for (const [g1, g2] of cuts) {
            if (g2 <= cur) continue;
            if (g1 > cur) emit(cur, Math.min(g1, u2));
            cur = Math.max(cur, g2);
            if (cur >= u2) break;
          }
          if (cur < u2) emit(cur, u2);
        }
      }
      i = j;
    }
  }
  return out.map((v) => Math.round(v * 100) / 100);
}

/** Keeps wall segments whose midpoint lies on the (slightly grown) building footprint. */
function insideOnly(grid: Grid, mask: Uint8Array, walls: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i + 3 < walls.length; i += 4) {
    const c = grid.ci((walls[i] + walls[i + 2]) / 2);
    const r = grid.ri((walls[i + 1] + walls[i + 3]) / 2);
    if (c >= 0 && r >= 0 && c < grid.cols && r < grid.rows && mask[r * grid.cols + c]) out.push(walls[i], walls[i + 1], walls[i + 2], walls[i + 3]);
  }
  return out;
}

export function buildFloorPlan(match: MatchData): FloorPlan | null {
  const flat = matchObjects(match);
  const objects: number[][] = [];
  for (let i = 0; i + 4 < flat.length; i += 5) objects.push([flat[i], flat[i + 1], flat[i + 2], flat[i + 3], flat[i + 4]]);
  const samples: number[][] = [];
  for (const r of match.rounds) for (const t of r.tracks) for (const s of t.samples) samples.push([s.x, s.y, s.z]);
  if (objects.length < 20 && samples.length < 50) return null;

  const zs = detectFloors(
    samples.map((s) => s[2]),
    objects.filter((o) => !o[4]).map((o) => o[2]),
  );
  const labels = labelFloors(zs);

  // grid bounds: the building (objects) plus where players went, capped
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  // Objects far outside where anyone walked are stray props / skybox actors: keep them out of the bounds.
  let sx0 = Infinity,
    sy0 = Infinity,
    sx1 = -Infinity,
    sy1 = -Infinity;
  for (const p of samples) {
    sx0 = Math.min(sx0, p[0]);
    sy0 = Math.min(sy0, p[1]);
    sx1 = Math.max(sx1, p[0]);
    sy1 = Math.max(sy1, p[1]);
  }
  const near = (p: number[]) => samples.length < 200 || (p[0] > sx0 - 15 && p[0] < sx1 + 15 && p[1] > sy0 - 15 && p[1] < sy1 + 15);
  for (const p of objects.length >= 20 ? objects.filter(near).concat(samples) : samples) {
    minX = Math.min(minX, p[0]);
    minY = Math.min(minY, p[1]);
    maxX = Math.max(maxX, p[0]);
    maxY = Math.max(maxY, p[1]);
  }
  const pad = 6;
  const span = Math.max(maxX - minX, maxY - minY) + pad * 2;
  const cell = Math.max(0.4, span / 420);
  const grid = new Grid(minX - pad, minY - pad, Math.ceil((maxX - minX + pad * 2) / cell), Math.ceil((maxY - minY + pad * 2) / cell), cell);

  const floorOf = (z: number, slack: number) => {
    let f = 0;
    for (let i = 0; i < zs.length; i++) if (z >= zs[i] - slack) f = i;
    return f;
  };

  const sparse = objects.length < 800 && samples.length > 2000;
  const floors: PlanFloor[] = zs.map((z, index) => {
    const top = zs[index + 1] ?? z + 4;
    const objs = objects.filter((o) => floorOf(o[2], 0.5) === index);
    const upright = objs.filter((o) => !o[4]);

    const objMask = grid.mask();
    for (const o of objs) grid.disk(objMask, o[0], o[1], 1.0);
    const walk = grid.mask();
    const steps: number[] = [];
    for (const r of match.rounds)
      for (const t of r.tracks) {
        let prev: { x: number; y: number; z: number } | undefined;
        for (const s of t.samples) {
          const onFloor = s.z >= z - 0.7 && s.z < z + 1.3;
          if (onFloor) {
            grid.disk(walk, s.x, s.y, 0.55);
            if (prev && Math.hypot(s.x - prev.x, s.y - prev.y) < 3) {
              steps.push(prev.x, prev.y, s.x, s.y);
              const n = Math.ceil(Math.hypot(s.x - prev.x, s.y - prev.y) / (cell * 0.8));
              for (let k = 1; k < n; k++) grid.disk(walk, prev.x + ((s.x - prev.x) * k) / n, prev.y + ((s.y - prev.y) * k) / n, 0.55);
            }
            prev = s;
          } else prev = undefined;
        }
      }
    // building outline: close the wall-object mask, fill enclosed rooms
    const closeN = Math.round(2.4 / cell);
    let footprint = objs.length >= 12 ? grid.fillHoles(grid.erode(grid.dilate(objMask, closeN), closeN)) : grid.mask();
    // Newer builds replicate only a few hundred map objects: the outline then comes mostly from
    // where players walked (closed so corridors and rooms merge into one floor shape).
    if (sparse) {
      const walkN = Math.max(1, Math.round(1.2 / cell));
      const walked = grid.erode(grid.dilate(walk, walkN), walkN);
      for (let i = 0; i < footprint.length; i++) footprint[i] = footprint[i] | walked[i];
    }
    // drop specks: small islands are lone props, not rooms
    footprint = grid.keepLarge(grid.dilate(grid.erode(footprint, 2), 2), Math.round(12 / (cell * cell)));

    return {
      index,
      label: labels[index],
      z: Math.round(z * 100) / 100,
      top: Math.round(top * 100) / 100,
      footprint,
      walkable: walk,
      walls: insideOnly(grid, grid.dilate(footprint, 3), wallSegments(upright, steps)),
      objects: objs.flatMap((o) => [o[0], o[1], o[2], o[3]]),
    };
  });

  return { cell, x0: grid.x0, y0: grid.y0, cols: grid.cols, rows: grid.rows, floors };
}

/** Floor index for a height. */
export function floorAt(plan: FloorPlan, z: number): number {
  let f = 0;
  for (let i = 0; i < plan.floors.length; i++) if (z >= plan.floors[i].z - 0.8) f = i;
  return f;
}
