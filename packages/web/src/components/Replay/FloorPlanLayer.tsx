import type { FloorPlan, PlanFloor } from "@r6coach/core";
import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { planBounds } from "../../lib/plan.ts";
import { blueprintFloorIndex, blueprintUrl, blueprintWalls, imageToWorld, type Blueprint } from "../../lib/blueprints.ts";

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

function FloorMesh({
  plan,
  floor,
  active,
  flat,
  ghost = false,
}: {
  plan: FloorPlan;
  floor: PlanFloor;
  active: number | null;
  flat: boolean;
  /** drawn faintly over a blueprint while the user aligns it */
  ghost?: boolean;
}) {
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
  planeMat.opacity = ghost ? style.plane * 0.55 : style.plane;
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
        position={[plan.x0 + (plan.cols * plan.cell) / 2, floor.z + (ghost ? 0.06 : 0.02), -(plan.y0 + (plan.rows * plan.cell) / 2)]}
        renderOrder={ghost ? 4 : 1}
      />
      <primitive object={walls} />
      <primitive object={edges} />
    </group>
  );
}

/**
 * One floor of Ubisoft's official blueprint, placed in world space with the map's calibration.
 * In 3D, the blueprint's own wall lines are raised into low cut-away walls so the view stays crisp
 * up close (the images are only ~5–15 px per metre).
 */
function BlueprintFloor({
  url,
  calib,
  z,
  top,
  walls,
  visible,
  flat,
}: {
  url: string;
  calib: number[];
  z: number;
  top: number;
  walls: number[][] | undefined;
  visible: boolean;
  flat: boolean;
}) {
  const [texture, setTexture] = useState<THREE.Texture | null>(null);
  useEffect(() => {
    let alive = true;
    let tex: THREE.Texture | undefined;
    new THREE.TextureLoader().load(url, (t) => {
      tex = t;
      if (!alive) return t.dispose();
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      setTexture(t);
    });
    return () => {
      alive = false;
      tex?.dispose();
    };
  }, [url]);

  const geom = useMemo(() => {
    // image corners (normalised u, v from the top-left) → world → three.js (x, height, -y)
    const corners: [number, number][] = [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ];
    const pos: number[] = [];
    const uv: number[] = [];
    for (const [u, v] of corners) {
      const [x, y] = imageToWorld(calib, u, v);
      pos.push(x, z, -y);
      uv.push(u, 1 - v);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex([0, 2, 1, 1, 2, 3]);
    return g;
  }, [calib, z]);
  useEffect(() => () => geom.dispose(), [geom]);

  const wallMesh = useMemo(() => {
    if (!walls || walls.length === 0) return null;
    const uPerMetre = Math.hypot(calib[0], calib[1]);
    const wallH = Math.max(0.6, Math.min(WALL_H, top - z - 0.3));
    const box = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshStandardMaterial({ color: "#e6eefc", emissive: "#3a4a66", roughness: 0.7, transparent: true, opacity: 0.85 });
    const mesh = new THREE.InstancedMesh(box, mat, walls.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    walls.forEach((w, i) => {
      const [x1, y1] = imageToWorld(calib, w[0], w[1]);
      const [x2, y2] = imageToWorld(calib, w[2], w[3]);
      const len = Math.hypot(x2 - x1, y2 - y1);
      const thick = Math.max(0.12, Math.min(0.6, w[4] / uPerMetre));
      q.setFromAxisAngle(up, Math.atan2(y2 - y1, x2 - x1));
      m.compose(new THREE.Vector3((x1 + x2) / 2, z + wallH / 2, -(y1 + y2) / 2), q, new THREE.Vector3(len + thick, wallH, thick));
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.renderOrder = 2;
    return mesh;
  }, [walls, calib, z, top]);
  useEffect(
    () => () => {
      if (!wallMesh) return;
      wallMesh.geometry.dispose();
      (wallMesh.material as THREE.Material).dispose();
    },
    [wallMesh],
  );

  if (!texture) return null;
  return (
    <group visible={visible}>
      <mesh geometry={geom} renderOrder={1}>
        <meshBasicMaterial map={texture} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} fog={false} />
      </mesh>
      {wallMesh && !flat && <primitive object={wallMesh} />}
    </group>
  );
}

export function FloorPlanLayer({
  plan,
  active,
  flat,
  blueprint,
  aligning = false,
}: {
  plan: FloorPlan;
  active: number | null;
  flat: boolean;
  blueprint?: Blueprint;
  aligning?: boolean;
}) {
  const [walls, setWalls] = useState<number[][][] | undefined>();
  useEffect(() => {
    if (!blueprint?.calib) return;
    let alive = true;
    blueprintWalls(blueprint).then((w) => alive && setWalls(w));
    return () => {
      alive = false;
    };
  }, [blueprint]);
  const top = plan.floors.length - 1;
  // with all floors shown, the blueprint of the ground floor stands in for the map
  const ground = plan.floors.reduce((best, f) => (Math.abs(f.z) < Math.abs(plan.floors[best].z) ? f.index : best), 0);
  return (
    <>
      {plan.floors.map((f) => {
        const idx = blueprint?.calib ? blueprintFloorIndex(blueprint, f, f.index === top) : undefined;
        if (blueprint?.calib && idx !== undefined)
          return (
            <group key={f.index}>
              <BlueprintFloor
                url={blueprintUrl(blueprint, idx)}
                calib={blueprint.calib}
                z={f.z + 0.02}
                top={f.top}
                walls={walls?.[idx]}
                flat={flat}
                visible={active === null ? f.index === ground : f.index === active}
              />
              {aligning && <FloorMesh plan={plan} floor={f} active={active} flat ghost />}
            </group>
          );
        return <FloorMesh key={f.index} plan={plan} floor={f} active={active} flat={flat} />;
      })}
    </>
  );
}
