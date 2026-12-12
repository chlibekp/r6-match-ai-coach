import type { FloorPlan, PlanFloor } from "@r6coach/core";
import { useEffect, useMemo } from "react";
import * as THREE from "three";

/** How a floor is shown: the active floor is solid, floors below are faint, floors above are hidden. */
export function floorStyle(index: number, active: number | null) {
  if (active === null) return { plane: 0.5, walls: 0.22, visible: true };
  if (index === active) return { plane: 1, walls: 0.5, visible: true };
  if (index < active) return { plane: 0.2, walls: 0.05, visible: true };
  return { plane: 0, walls: 0, visible: false };
}

/** Cut-away wall height: low enough to see into rooms from above. */
const WALL_H = 1.4;

/** Draws one floor as a blueprint texture: footprint, 1 m grid, walkable area, outline and walls. */
function drawFloor(plan: FloorPlan, floor: PlanFloor): HTMLCanvasElement {
  const { cols, rows, cell } = plan;
  const ppc = Math.max(2, Math.min(8, Math.floor(2048 / Math.max(cols, rows))));
  const W = cols * ppc;
  const H = rows * ppc;
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext("2d")!;
  const px = (c: number) => c * ppc;
  const py = (r: number) => H - (r + 1) * ppc; // row 0 = minimum y = bottom of the image
  const fp = floor.footprint;
  const wk = floor.walkable;

  // footprint (row runs)
  const footprintPath = new Path2D();
  for (let r = 0; r < rows; r++) {
    let c = 0;
    while (c < cols) {
      if (!fp[r * cols + c]) {
        c++;
        continue;
      }
      const start = c;
      while (c < cols && fp[r * cols + c]) c++;
      footprintPath.rect(px(start), py(r), (c - start) * ppc, ppc);
    }
  }
  ctx.fillStyle = "rgba(16, 30, 50, 0.96)";
  ctx.fill(footprintPath);

  // 1 m blueprint grid inside the building
  ctx.save();
  ctx.clip(footprintPath);
  ctx.strokeStyle = "rgba(94, 240, 255, 0.07)";
  ctx.lineWidth = 1;
  const step = ppc / cell; // pixels per metre
  const ox = ((-plan.x0 % 1) + 1) % 1;
  const oy = ((-plan.y0 % 1) + 1) % 1;
  ctx.beginPath();
  for (let x = ox * step; x < W; x += step) {
    ctx.moveTo(Math.round(x) + 0.5, 0);
    ctx.lineTo(Math.round(x) + 0.5, H);
  }
  for (let y = H - oy * step; y > 0; y -= step) {
    ctx.moveTo(0, Math.round(y) + 0.5);
    ctx.lineTo(W, Math.round(y) + 0.5);
  }
  ctx.stroke();
  ctx.restore();

  // walkable area (brighter inside, faint outside the building)
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (!wk[i]) continue;
      ctx.fillStyle = fp[i] ? "rgba(94, 240, 255, 0.09)" : "rgba(120, 150, 190, 0.13)";
      ctx.fillRect(px(c), py(r), ppc, ppc);
    }

  // building outline
  ctx.strokeStyle = "rgba(94, 240, 255, 0.75)";
  ctx.lineWidth = Math.max(1.5, ppc * 0.45);
  ctx.lineCap = "square";
  ctx.beginPath();
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      if (!fp[r * cols + c]) continue;
      const x = px(c);
      const y = py(r);
      if (c === 0 || !fp[r * cols + c - 1]) (ctx.moveTo(x, y), ctx.lineTo(x, y + ppc));
      if (c === cols - 1 || !fp[r * cols + c + 1]) (ctx.moveTo(x + ppc, y), ctx.lineTo(x + ppc, y + ppc));
      if (r === rows - 1 || !fp[(r + 1) * cols + c]) (ctx.moveTo(x, y), ctx.lineTo(x + ppc, y));
      if (r === 0 || !fp[(r - 1) * cols + c]) (ctx.moveTo(x, y + ppc), ctx.lineTo(x + ppc, y + ppc));
    }
  ctx.stroke();

  // walls
  const wx = (x: number) => ((x - plan.x0) / cell) * ppc;
  const wy = (y: number) => H - ((y - plan.y0) / cell) * ppc;
  ctx.strokeStyle = "rgba(226, 236, 255, 0.92)";
  ctx.lineWidth = Math.max(2, step * 0.22);
  ctx.lineCap = "round";
  ctx.beginPath();
  const w = floor.walls;
  for (let i = 0; i + 3 < w.length; i += 4) {
    ctx.moveTo(wx(w[i]), wy(w[i + 1]));
    ctx.lineTo(wx(w[i + 2]), wy(w[i + 3]));
  }
  ctx.stroke();
  return cv;
}

function FloorMesh({ plan, floor, active, flat }: { plan: FloorPlan; floor: PlanFloor; active: number | null; flat: boolean }) {
  const { texture, planeGeom, planeMat, walls, edges } = useMemo(() => {
    const texture = new THREE.CanvasTexture(drawFloor(plan, floor));
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    texture.generateMipmaps = true;
    const planeGeom = new THREE.PlaneGeometry(plan.cols * plan.cell, plan.rows * plan.cell);
    const planeMat = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, side: THREE.DoubleSide });

    const n = floor.walls.length / 4;
    const wallH = Math.min(WALL_H, floor.top - floor.z - 0.3);
    const box = new THREE.BoxGeometry(1, 1, 1);
    const wallMat = new THREE.MeshStandardMaterial({
      color: "#9fb8db",
      emissive: "#1d3150",
      roughness: 0.6,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    });
    const mesh = new THREE.InstancedMesh(box, wallMat, Math.max(1, n));
    mesh.count = n;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < n; i++) {
      const [x1, y1, x2, y2] = floor.walls.slice(i * 4, i * 4 + 4);
      const len = Math.hypot(x2 - x1, y2 - y1);
      q.setFromAxisAngle(up, Math.atan2(y2 - y1, x2 - x1));
      m.compose(new THREE.Vector3((x1 + x2) / 2, floor.z + wallH / 2, -(y1 + y2) / 2), q, new THREE.Vector3(len, wallH, 0.16));
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.renderOrder = 2;

    // crisp top edges of the cut-away walls
    const pts: number[] = [];
    const top = floor.z + wallH + 0.01;
    for (let i = 0; i < n; i++) {
      const [x1, y1, x2, y2] = floor.walls.slice(i * 4, i * 4 + 4);
      pts.push(x1, top, -y1, x2, top, -y2);
    }
    const edgeGeom = new THREE.BufferGeometry();
    edgeGeom.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    const edges = new THREE.LineSegments(edgeGeom, new THREE.LineBasicMaterial({ color: "#d6e6ff", transparent: true, opacity: 0.8 }));
    edges.renderOrder = 3;
    return { texture, planeGeom, planeMat, walls: mesh, edges };
  }, [plan, floor]);

  useEffect(
    () => () => {
      texture.dispose();
      planeGeom.dispose();
      planeMat.dispose();
      walls.geometry.dispose();
      (walls.material as THREE.Material).dispose();
      edges.geometry.dispose();
      (edges.material as THREE.Material).dispose();
    },
    [texture, planeGeom, planeMat, walls, edges],
  );

  const style = floorStyle(floor.index, active);
  planeMat.opacity = style.plane;
  (walls.material as THREE.MeshStandardMaterial).opacity = style.walls;
  (edges.material as THREE.LineBasicMaterial).opacity = Math.min(1, style.walls * 1.7);
  walls.visible = !flat;
  edges.visible = !flat;

  return (
    <group visible={style.visible}>
      <mesh
        geometry={planeGeom}
        material={planeMat}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[plan.x0 + (plan.cols * plan.cell) / 2, floor.z + 0.02, -(plan.y0 + (plan.rows * plan.cell) / 2)]}
        renderOrder={1}
      />
      <primitive object={walls} />
      <primitive object={edges} />
    </group>
  );
}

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

export function FloorPlanLayer({ plan, active, flat }: { plan: FloorPlan; active: number | null; flat: boolean }) {
  return (
    <>
      {plan.floors.map((f) => (
        <FloorMesh key={f.index} plan={plan} floor={f} active={active} flat={flat} />
      ))}
    </>
  );
}
