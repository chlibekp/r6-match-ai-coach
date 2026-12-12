import { useSyncExternalStore } from "react";
import registry from "./blueprints.json";

/**
 * Ubisoft's official map blueprints (one overhead image per floor), bundled under /blueprints.
 * `calib` maps replay world metres to normalised image coordinates:
 *   u = a·x + b·y + c,  v = d·x + e·y + f   (u, v in 0…1, v measured from the top of the image)
 * It is fitted offline from real replays (player paths against each floor's outline); maps without one fall
 * back to the floor plan rebuilt from the replay.
 */
export interface Blueprint {
  id: string;
  name: string;
  aliases: string[];
  /** floor id per image (1-based file names): "b1", "1f", "2f", "3f", "roof"; "" = not used */
  floors: string[];
  calib?: number[];
  /** world height of the storey shown by each image (calibrated maps) */
  floorZ?: (number | null)[];
  /** bounding box of the building across floors, normalised image coords [u0, v0, u1, v1] */
  building?: number[];
  /** where `calib` comes from: fitted and shipped with the app, or aligned by the user */
  calibSource?: "builtin" | "user";
}

const maps = registry as Blueprint[];
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export function findBlueprint(map: string | undefined): Blueprint | undefined {
  if (!map) return undefined;
  const key = norm(map);
  return maps.find((m) => norm(m.name) === key || m.aliases.some((a) => norm(a) === key));
}

const LABEL_TO_ID: Record<string, string> = { Basement: "b1", B2: "b2", "1F": "1f", "2F": "2f", "3F": "3f", "4F": "4f", "5F": "5f" };

/**
 * Blueprint image index (0-based) for one of our floors. Calibrated maps store the world height
 * of each storey, which also covers maps whose floors sit far above z = 0; otherwise floors are
 * matched by name, and the topmost floor falls back to the roof image.
 */
export function blueprintFloorIndex(bp: Blueprint, floor: { label: string; z: number }, isTop: boolean): number | undefined {
  if (bp.floorZ) {
    let best: number | undefined;
    for (let i = 0; i < bp.floorZ.length; i++) {
      const z = bp.floorZ[i];
      if (z === null || z === undefined) continue;
      if (Math.abs(z - floor.z) < 1.6 && (best === undefined || Math.abs(z - floor.z) < Math.abs(bp.floorZ[best]! - floor.z))) best = i;
    }
    return best;
  }
  const id = LABEL_TO_ID[floor.label];
  let i = id ? bp.floors.indexOf(id) : -1;
  if (i < 0 && isTop) i = bp.floors.indexOf("roof");
  return i < 0 ? undefined : i;
}

export const blueprintUrl = (bp: Blueprint, index: number) => `/blueprints/${bp.id}/${index + 1}.webp`;

const wallCache = new Map<string, Promise<number[][][]>>();
/** Wall segments traced from the blueprint images: per image, [u0, v0, u1, v1, thickness_u]. */
export function blueprintWalls(bp: Blueprint): Promise<number[][][]> {
  let p = wallCache.get(bp.id);
  if (!p) {
    p = fetch(`/blueprints/${bp.id}/walls.json`)
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => []);
    wallCache.set(bp.id, p);
  }
  return p;
}

/** World (x, y) of a normalised image point, by inverting the calibration. */
export function imageToWorld(calib: number[], u: number, v: number): [number, number] {
  const [a, b, c, d, e, f] = calib;
  const det = a * e - b * d;
  const du = u - c;
  const dv = v - f;
  return [(e * du - b * dv) / det, (a * dv - d * du) / det];
}

/** World bounds of the blueprint's building, for framing the 2D view. */
export function blueprintBounds(bp: Blueprint) {
  if (!bp.calib || !bp.building) return null;
  const [u0, v0, u1, v1] = bp.building;
  const pts = [imageToWorld(bp.calib, u0, v0), imageToWorld(bp.calib, u1, v0), imageToWorld(bp.calib, u0, v1), imageToWorld(bp.calib, u1, v1)];
  return {
    minX: Math.min(...pts.map((p) => p[0])),
    maxX: Math.max(...pts.map((p) => p[0])),
    minY: Math.min(...pts.map((p) => p[1])),
    maxY: Math.max(...pts.map((p) => p[1])),
  };
}

/* ---------- user alignment (kept in localStorage, per map) ---------- */

/** A blueprint placement in image pixels on a 1600×900 basis: rotation in quarter turns, px per metre, offset. */
export interface Alignment {
  rot: number;
  s: number;
  tx: number;
  ty: number;
}
const BW = 1600;
const BH = 900;

export function alignmentToCalib({ rot, s, tx, ty }: Alignment): number[] {
  const th = (rot * Math.PI) / 2;
  const c = Math.round(Math.cos(th));
  const sn = Math.round(Math.sin(th));
  return [(s * c) / BW, (-s * sn) / BW, tx / BW, (-s * sn) / BH, (-s * c) / BH, ty / BH];
}

export function calibToAlignment(calib: number[]): Alignment {
  const [a, b, c, , , f] = calib;
  const sc = a * BW;
  const ss = -b * BW;
  const th = Math.atan2(ss, sc);
  return { rot: ((Math.round(th / (Math.PI / 2)) % 4) + 4) % 4, s: Math.hypot(sc, ss), tx: c * BW, ty: f * BH };
}

/** Initial guess: the replay's footprint centred on the blueprint's building, north up. */
export function guessAlignment(bp: Blueprint, world: { minX: number; maxX: number; minY: number; maxY: number }): Alignment {
  const [u0, v0, u1, v1] = bp.building ?? [0.3, 0.2, 0.7, 0.8];
  const s = Math.min(((u1 - u0) * BW) / Math.max(10, world.maxX - world.minX), ((v1 - v0) * BH) / Math.max(10, world.maxY - world.minY));
  const cx = (world.minX + world.maxX) / 2;
  const cy = (world.minY + world.maxY) / 2;
  return { rot: 0, s, tx: ((u0 + u1) / 2) * BW - s * cx, ty: ((v0 + v1) / 2) * BH + s * cy };
}

const STORE_KEY = "r6coach.blueprintAlign.v1";
let overrides: Record<string, number[]> = {};
try {
  overrides = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}") ?? {};
} catch {
  overrides = {};
}
const listeners = new Set<() => void>();
let version = 0;

export function setUserCalib(id: string, calib: number[] | null) {
  overrides = { ...overrides };
  if (calib) overrides[id] = calib;
  else delete overrides[id];
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(overrides));
  } catch {
    /* private mode: keep it for this session only */
  }
  version++;
  listeners.forEach((l) => l());
}
export const getUserCalib = (id: string): number[] | undefined => overrides[id];

const resolved = new Map<string, { v: number; bp: Blueprint | undefined }>();
/** The map's blueprint, with the user's own alignment (if any) taking precedence over the shipped one. */
export function useBlueprint(map: string | undefined): Blueprint | undefined {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => {
      const key = map ?? "";
      const hit = resolved.get(key);
      if (hit && hit.v === version) return hit.bp;
      const base = findBlueprint(map);
      let bp = base;
      if (base) {
        const user = overrides[base.id];
        // a user's alignment has no per-floor heights: floors are then matched by name
        if (user) bp = { ...base, calib: user, floorZ: undefined, calibSource: "user" };
        else if (base.calib) bp = { ...base, calibSource: "builtin" };
      }
      resolved.set(key, { v: version, bp });
      return bp;
    },
  );
}
