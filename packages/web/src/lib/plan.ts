import type { FloorPlan } from "@r6coach/core";

/** Bounding box (world x/y) of a floor's footprint, or of all floors. */
export function planBounds(plan: FloorPlan, floor: number | null) {
  let minC = Infinity,
    maxC = -Infinity,
    minR = Infinity,
    maxR = -Infinity;
  for (const f of plan.floors) {
    if (floor !== null && f.index !== floor) continue;
    for (let r = 0; r < plan.rows; r++)
      for (let c = 0; c < plan.cols; c++)
        if (f.footprint[r * plan.cols + c]) {
          if (c < minC) minC = c;
          if (c > maxC) maxC = c;
          if (r < minR) minR = r;
          if (r > maxR) maxR = r;
        }
  }
  if (!Number.isFinite(minC)) return null;
  return {
    minX: plan.x0 + minC * plan.cell,
    maxX: plan.x0 + (maxC + 1) * plan.cell,
    minY: plan.y0 + minR * plan.cell,
    maxY: plan.y0 + (maxR + 1) * plan.cell,
    z: floor !== null ? plan.floors[floor].z : plan.floors[0].z,
  };
}
