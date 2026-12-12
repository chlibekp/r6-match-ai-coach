import { estimateObjective, floorAt, positionAt, type FloorPlan, type MatchData, type Moment, type RoundData } from "@r6coach/core";
import { Grid, OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type MutableRefObject } from "react";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { FOCUS_COLOR, TEAM_COLORS, TONE } from "../../lib/format.ts";
import { FloorPlanLayer } from "./FloorPlanLayer.tsx";
import { planBounds } from "../../lib/plan.ts";
import { blueprintBounds, useBlueprint } from "../../lib/blueprints.ts";

/** Siege world (x, y, z-up) → three.js (x, y-up, z). */
export const toV3 = (p: { x: number; y: number; z: number }, out = new THREE.Vector3()) => out.set(p.x, p.z, -p.y);

export interface PlaybackRef {
  t: number;
  playing: boolean;
  speed: number;
}

export interface SceneProps {
  match: MatchData;
  round: RoundData;
  focus: string;
  playback: MutableRefObject<PlaybackRef>;
  activeMoment: Moment | null;
  follow: boolean;
  /** Bumps when the camera should fly to `flyTo`. */
  flyTo: {
    key: number;
    target: { x: number; y: number; z: number };
    /** Where the target should land horizontally, in normalized device coordinates (-1…1). */
    screenX?: number;
  } | null;
  onTick: (t: number) => void;
  /** Floor plan rebuilt from the replay, if any. */
  plan: FloorPlan | null;
  /** Floor shown solid; null shows every floor. */
  activeFloor: number | null;
  /** Top-down 2D plan camera. */
  topDown: boolean;
  /** The user is lining up the map blueprint: the replay's own plan is drawn faintly on top. */
  aligning?: boolean;
}

/** World-space anchor a DOM label follows. Written by actors every frame, read by LabelProjector. */
interface Anchor {
  pos: THREE.Vector3;
  visible: boolean;
  /** Label opacity (players on other floors are dimmed). */
  opacity?: number;
}
type Anchors = MutableRefObject<Map<string, Anchor>>;

interface LabelSpec {
  id: string;
  kind: "player" | "objective";
  text: string;
  sub?: string;
  color: string;
  isFocus?: boolean;
}

function teamColor(role: string) {
  return TEAM_COLORS[role === "Recruit" ? "Unknown" : (role as keyof typeof TEAM_COLORS)];
}

export function ReplayScene(props: SceneProps) {
  const anchors = useRef(new Map<string, Anchor>());
  const els = useRef(new Map<string, HTMLDivElement>());
  const objective = useMemo(() => estimateObjective(props.round), [props.round]);
  const labels = useMemo<LabelSpec[]>(() => {
    const list: LabelSpec[] = props.round.tracks.flatMap((track) => {
      const player = props.round.players.find((p) => p.username === track.username);
      if (!player) return [];
      const isFocus = player.key === props.focus || player.username === props.focus;
      return [{ id: track.username, kind: "player" as const, text: track.username, sub: player.operator, color: isFocus ? FOCUS_COLOR : teamColor(player.role), isFocus }];
    });
    if (objective) list.push({ id: "__objective", kind: "objective", text: "Objective", color: "#ffd166" });
    return list;
  }, [props.round, props.focus, objective]);

  return (
    <div className="relative h-full w-full">
      <Canvas
        camera={{ position: [30, 38, 42], fov: 42, near: 0.1, far: 2000 }}
        dpr={[1, 2]}
        gl={{ antialias: true, powerPreference: "high-performance" }}
        onCreated={({ gl }) => gl.setClearColor("#05070b")}
      >
        <fog attach="fog" args={["#05070b", 70, 190]} />
        <ambientLight intensity={0.55} />
        <directionalLight position={[20, 40, 10]} intensity={1.1} />
        <SceneContent {...props} objective={objective} anchors={anchors} />
        <LabelProjector anchors={anchors} els={els} />
      </Canvas>
      <div className="pointer-events-none absolute inset-0 isolate overflow-hidden" aria-hidden>
        {labels.map((l) => (
          <div
            key={l.id}
            ref={(el) => {
              if (el) els.current.set(l.id, el);
              else els.current.delete(l.id);
            }}
            className="absolute left-0 top-0 origin-bottom will-change-transform"
            style={{ opacity: 0 }}
          >
            {l.kind === "objective" ? (
              <div className="whitespace-nowrap rounded border border-[#ffd166]/40 bg-ink-950/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#ffd166]">
                {l.text}
              </div>
            ) : (
              <div
                className="whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-semibold shadow-lg"
                style={{
                  background: l.isFocus ? FOCUS_COLOR : "rgba(5,7,11,0.82)",
                  color: l.isFocus ? "#05070b" : l.color,
                  border: `1px solid ${l.color}66`,
                }}
              >
                {l.text}
                {l.sub && <span className="ml-1 text-[9px] font-medium uppercase tracking-wider opacity-60">{l.sub}</span>}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Projects anchors to screen space and moves the DOM labels; no React renders per frame. */
function LabelProjector({ anchors, els }: { anchors: Anchors; els: MutableRefObject<Map<string, HTMLDivElement>> }) {
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera, size }) => {
    for (const [id, el] of els.current) {
      const a = anchors.current.get(id);
      if (!a || !a.visible) {
        if (el.style.opacity !== "0") el.style.opacity = "0";
        continue;
      }
      v.copy(a.pos).project(camera);
      if (v.z > 1 || Math.abs(v.x) > 1.2 || Math.abs(v.y) > 1.2) {
        el.style.opacity = "0";
        continue;
      }
      const x = ((v.x + 1) / 2) * size.width;
      const y = ((1 - v.y) / 2) * size.height;
      const scale = THREE.MathUtils.clamp(42 / camera.position.distanceTo(a.pos), 0.55, 1.25);
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%) scale(${scale.toFixed(3)})`;
      el.style.zIndex = String(Math.round((1 - v.z) * 10000));
      el.style.opacity = String(a.opacity ?? 1);
    }
  });
  return null;
}

function SceneContent({
  match,
  round,
  focus,
  playback,
  activeMoment,
  follow,
  flyTo,
  onTick,
  objective,
  anchors,
  plan,
  activeFloor,
  topDown,
  aligning = false,
}: SceneProps & { objective: ReturnType<typeof estimateObjective>; anchors: Anchors }) {
  const controls = useRef<OrbitControlsImpl>(null);
  const blueprint = useBlueprint(match.map);
  const bounds = useMemo(() => computeBounds(match), [match]);
  const floorY = bounds ? bounds.minZ - 0.05 : 0;
  const center = bounds ? new THREE.Vector3((bounds.minX + bounds.maxX) / 2, floorY, -(bounds.minY + bounds.maxY) / 2) : new THREE.Vector3();

  // initial framing
  const { camera } = useThree();
  useEffect(() => {
    if (!controls.current) return;
    const focusTrack = round.tracks.find((t) => t.username === focus);
    const start = focusTrack ? positionAt(focusTrack, 0) : undefined;
    const target = start ? toV3(start) : objective ? toV3(objective) : center.clone();
    controls.current.target.copy(target);
    camera.position.copy(target.clone().add(new THREE.Vector3(18, 26, 26)));
    controls.current.update();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round]);

  // Fly animation
  const fly = useRef<{ target: THREE.Vector3; cam: THREE.Vector3 } | null>(null);
  const topDownRef = useRef(topDown);
  topDownRef.current = topDown;
  useEffect(() => {
    if (!flyTo || !controls.current) return;
    const target = toV3(flyTo.target);
    const offset = camera.position.clone().sub(controls.current.target);
    const len = THREE.MathUtils.clamp(offset.length(), 14, topDownRef.current ? 60 : 34);
    offset.setLength(len);
    if (topDownRef.current) offset.set(0, len, 0.001);
    else if (offset.y < len * 0.45) offset.y = len * 0.6;
    offset.setLength(len);
    if (flyTo.screenX && camera instanceof THREE.PerspectiveCamera) {
      // move the look-at point sideways so the subject sits at screenX
      const halfWidth = len * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect;
      const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), offset).normalize();
      target.addScaledVector(right, -flyTo.screenX * halfWidth);
    }
    fly.current = { target, cam: target.clone().add(offset) };
  }, [flyTo, camera]);

  // switch between the 3D orbit view and a top-down 2D plan
  const viewMounted = useRef(false);
  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    if (!viewMounted.current && !topDown) {
      viewMounted.current = true;
      return;
    }
    viewMounted.current = true;
    let target = c.target.clone();
    const dist = camera.position.distanceTo(target);
    if (topDown) {
      // frame the whole building straight from above
      let len = THREE.MathUtils.clamp(dist * 1.15, 30, 90);
      const pb = plan ? planBounds(plan, activeFloor) : null;
      const bb = blueprint ? blueprintBounds(blueprint) : null;
      const b = bb && pb ? { ...bb, z: pb.z } : pb;
      if (b && camera instanceof THREE.PerspectiveCamera) {
        target = new THREE.Vector3((b.minX + b.maxX) / 2, b.z, -(b.minY + b.maxY) / 2);
        const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
        len = (Math.max((b.maxX - b.minX) / camera.aspect, b.maxY - b.minY) / 2 / tan) * 1.12;
      }
      fly.current = { target, cam: target.clone().add(new THREE.Vector3(0, len, 0.001)) };
      // the polar lock is applied once the fly-in ends, so the view settles north-up
      c.enableRotate = false;
      c.screenSpacePanning = true;
    } else {
      const len = THREE.MathUtils.clamp(dist, 18, 40);
      fly.current = { target, cam: target.clone().add(new THREE.Vector3(0.45, 0.75, 0.6).normalize().multiplyScalar(len)) };
      c.minPolarAngle = 0;
      c.maxPolarAngle = Math.PI * 0.49;
      c.enableRotate = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topDown]);

  const lastTick = useRef(0);
  useFrame((_, dt) => {
    const pb = playback.current;
    if (pb.playing) pb.t = Math.min(round.duration + 1, pb.t + dt * pb.speed);
    if (pb.t >= round.duration + 1) pb.playing = false;
    const c = controls.current;
    if (c) {
      if (fly.current) {
        c.target.lerp(fly.current.target, 1 - Math.pow(0.002, dt));
        camera.position.lerp(fly.current.cam, 1 - Math.pow(0.004, dt));
        if (c.target.distanceTo(fly.current.target) < 0.05 && camera.position.distanceTo(fly.current.cam) < 0.1) {
          // snap: near the pole a residual offset would leave the plan rotated
          c.target.copy(fly.current.target);
          camera.position.copy(fly.current.cam);
          c.update();
          fly.current = null;
          if (topDownRef.current) c.maxPolarAngle = 0.0001;
        }
        c.update();
      } else if (follow) {
        const track = round.tracks.find((t) => t.username === focus);
        const p = track ? positionAt(track, pb.t) : undefined;
        if (p) {
          const next = toV3(p);
          const delta = next.clone().sub(c.target).multiplyScalar(1 - Math.pow(0.02, dt));
          c.target.add(delta);
          camera.position.add(delta);
          c.update();
        }
      }
    }
    lastTick.current += dt;
    if (lastTick.current > 0.08) {
      lastTick.current = 0;
      onTick(pb.t);
    }
  });

  return (
    <>
      <OrbitControls
        ref={controls}
        makeDefault
        enableDamping
        dampingFactor={0.08}
        maxPolarAngle={Math.PI * 0.49}
        minDistance={4}
        maxDistance={160}
        onStart={() => (fly.current = null)}
      />
      <Grid
        visible={!blueprint?.calib}
        position={[center.x, floorY - 0.02, center.z]}
        args={[400, 400]}
        cellSize={1}
        cellThickness={0.5}
        cellColor="#141c2a"
        sectionSize={8}
        sectionThickness={1}
        sectionColor="#1d2a40"
        fadeDistance={160}
        fadeStrength={1.5}
        infiniteGrid
      />
      {plan ? <FloorPlanLayer plan={plan} active={activeFloor} flat={topDown} blueprint={blueprint} aligning={aligning} /> : <GhostMap match={match} />}
      {objective && <Objective position={objective} anchors={anchors} />}
      {round.tracks.map((track) => {
        const player = round.players.find((p) => p.username === track.username);
        if (!player) return null;
        const isFocus = player.key === focus || player.username === focus;
        return (
          <PlayerActor
            key={track.username}
            round={round}
            username={track.username}
            color={isFocus ? FOCUS_COLOR : teamColor(player.role)}
            teamColor={teamColor(player.role)}
            isFocus={isFocus}
            playback={playback}
            anchors={anchors}
            plan={plan}
            activeFloor={activeFloor}
          />
        );
      })}
      <KillBeams round={round} focus={focus} playback={playback} />
      {activeMoment?.focus && <MomentBeacon position={activeMoment.focus} color={TONE[activeMoment.tone].color} />}
    </>
  );
}

function computeBounds(match: MatchData) {
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity,
    minZ = Infinity;
  for (const r of match.rounds)
    for (const t of r.tracks)
      for (const s of t.samples) {
        if (s.t < 0) continue;
        minX = Math.min(minX, s.x);
        maxX = Math.max(maxX, s.x);
        minY = Math.min(minY, s.y);
        maxY = Math.max(maxY, s.y);
        minZ = Math.min(minZ, s.z);
      }
  return Number.isFinite(minX) ? { minX, maxX, minY, maxY, minZ } : null;
}

/** Point cloud of every position anyone stood on, across all rounds: the walkable areas of the map. */
function GhostMap({ match }: { match: MatchData }) {
  const geom = useMemo(() => {
    const seen = new Set<string>();
    const pos: number[] = [];
    const col: number[] = [];
    let zMin = Infinity,
      zMax = -Infinity;
    const pts: { x: number; y: number; z: number }[] = [];
    for (const r of match.rounds)
      for (const tr of r.tracks)
        for (let i = 0; i < tr.samples.length; i++) {
          const a = tr.samples[i];
          const b = tr.samples[i + 1];
          const steps = b && Math.hypot(b.x - a.x, b.y - a.y) < 6 ? Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.45) : 1;
          for (let k = 0; k < steps; k++) {
            const f = k / steps;
            const p = b ? { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f } : a;
            const key = `${Math.round(p.x * 2)}:${Math.round(p.y * 2)}:${Math.round(p.z * 1.5)}`;
            if (seen.has(key)) continue;
            seen.add(key);
            pts.push(p);
            zMin = Math.min(zMin, p.z);
            zMax = Math.max(zMax, p.z);
          }
        }
    const lo = new THREE.Color("#1f5fff");
    const hi = new THREE.Color("#5ef0ff");
    const c = new THREE.Color();
    for (const p of pts) {
      pos.push(p.x, p.z + 0.02, -p.y);
      const k = zMax > zMin ? (p.z - zMin) / (zMax - zMin) : 0.5;
      c.copy(lo).lerp(hi, k);
      col.push(c.r, c.g, c.b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    return g;
  }, [match]);
  useEffect(() => () => geom.dispose(), [geom]);
  return (
    <points geometry={geom}>
      <pointsMaterial size={0.32} vertexColors transparent opacity={0.28} sizeAttenuation depthWrite={false} blending={THREE.AdditiveBlending} />
    </points>
  );
}

function Objective({ position, anchors }: { position: { x: number; y: number; z: number }; anchors: Anchors }) {
  const ring = useRef<THREE.Mesh>(null);
  useEffect(() => {
    const map = anchors.current;
    map.set("__objective", { pos: toV3(position).add(new THREE.Vector3(0, 3.4, 0)), visible: true });
    return () => void map.delete("__objective");
  }, [position, anchors]);
  useFrame(({ clock }) => {
    if (!ring.current) return;
    const s = 1 + ((clock.elapsedTime * 0.6) % 1) * 1.6;
    ring.current.scale.set(s, s, s);
    (ring.current.material as THREE.MeshBasicMaterial).opacity = 0.55 * (1 - ((clock.elapsedTime * 0.6) % 1));
  });
  const p = toV3(position);
  return (
    <group position={p}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.05, 0]}>
        <ringGeometry args={[2.6, 2.9, 64]} />
        <meshBasicMaterial color="#ffd166" transparent opacity={0.8} />
      </mesh>
      <mesh ref={ring} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.04, 0]}>
        <ringGeometry args={[2.6, 2.75, 64]} />
        <meshBasicMaterial color="#ffd166" transparent opacity={0.4} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]}>
        <circleGeometry args={[2.6, 64]} />
        <meshBasicMaterial color="#ffd166" transparent opacity={0.06} />
      </mesh>
    </group>
  );
}

function PlayerActor({
  round,
  username,
  color,
  teamColor,
  isFocus,
  playback,
  anchors,
  plan,
  activeFloor,
}: {
  round: RoundData;
  username: string;
  color: string;
  teamColor: string;
  isFocus: boolean;
  playback: MutableRefObject<PlaybackRef>;
  anchors: Anchors;
  plan: FloorPlan | null;
  activeFloor: number | null;
}) {
  const track = round.tracks.find((t) => t.username === username)!;
  const deathT = useMemo(() => {
    const d = round.feedback.find((f) => (f.type === "Kill" && f.target === username) || (f.type === "Death" && f.username === username));
    return d?.t;
  }, [round, username]);
  const body = useRef<THREE.Group>(null);
  const skull = useRef<THREE.Group>(null);
  const tmp = useMemo(() => new THREE.Vector3(), []);
  const anchor = useMemo<Anchor>(() => ({ pos: new THREE.Vector3(), visible: false }), []);
  useEffect(() => {
    const map = anchors.current;
    map.set(username, anchor);
    return () => void map.delete(username);
  }, [anchors, username, anchor]);

  // Trail: full path; reveal up to the current time via drawRange.
  const trail = useMemo(() => {
    const pts = track.samples.map((s) => new THREE.Vector3(s.x, s.z + 0.08, -s.y));
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    const m = new THREE.LineBasicMaterial({ color, transparent: true, opacity: isFocus ? 0.9 : 0.35 });
    return new THREE.Line(g, m);
  }, [track, color, isFocus]);
  useEffect(() => () => {
    trail.geometry.dispose();
    (trail.material as THREE.Material).dispose();
  }, [trail]);

  const deathPos = useMemo(() => (deathT !== undefined ? positionAt(track, deathT) : undefined), [track, deathT]);

  // players on other floors are drawn faint
  const materials = useRef<THREE.Material[]>([]);
  const dim = useRef(-1);
  useEffect(() => {
    const mats: THREE.Material[] = [];
    body.current?.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m && !mats.includes(m)) {
        m.transparent = true;
        m.userData.baseOpacity = m.opacity;
        mats.push(m);
      }
    });
    materials.current = mats;
    dim.current = -1;
  }, []);

  useFrame(() => {
    const t = playback.current.t;
    const p = positionAt(track, t);
    const alive = deathT === undefined || t < deathT;
    const other = !!(p && plan && activeFloor !== null && floorAt(plan, p.z) !== activeFloor);
    const level = other ? 0.22 : 1;
    if (dim.current !== level) {
      dim.current = level;
      for (const m of materials.current) m.opacity = (m.userData.baseOpacity ?? 1) * level;
      (trail.material as THREE.LineBasicMaterial).opacity = (isFocus ? 0.9 : 0.35) * (other ? 0.4 : 1);
    }
    anchor.opacity = other ? 0.3 : 1;
    const visible = !!p && t >= track.samples[0].t - 0.5;
    if (body.current && p) {
      toV3(p, tmp);
      body.current.position.copy(tmp);
      body.current.rotation.y = p.yaw;
      body.current.visible = visible && alive;
    }
    if (skull.current) skull.current.visible = !alive;
    let idx = 0;
    const s = track.samples;
    while (idx < s.length && s[idx].t <= t) idx++;
    trail.geometry.setDrawRange(0, Math.max(0, idx));
    anchor.visible = visible && alive;
    if (p) anchor.pos.copy(tmp).setY(tmp.y + 2.45);
  });

  return (
    <>
      <primitive object={trail} />
      <group ref={body}>
        {/* body */}
        <mesh position={[0, 0.95, 0]}>
          <capsuleGeometry args={[0.34, 1.1, 6, 16]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={isFocus ? 0.9 : 0.45} roughness={0.4} metalness={0.1} />
        </mesh>
        {/* facing wedge */}
        <mesh position={[0.55, 1.45, 0]} rotation={[0, 0, -Math.PI / 2]}>
          <coneGeometry args={[0.18, 0.42, 12]} />
          <meshBasicMaterial color="#ffffff" />
        </mesh>
        {/* view cone on the ground */}
        <mesh position={[0, 0.06, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[isFocus ? 4.5 : 3, 24, -Math.PI / 7, (2 * Math.PI) / 7]} />
          <meshBasicMaterial color={color} transparent opacity={isFocus ? 0.22 : 0.1} depthWrite={false} />
        </mesh>
        <mesh position={[0, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.55, isFocus ? 0.8 : 0.66, 32]} />
          <meshBasicMaterial color={isFocus ? FOCUS_COLOR : teamColor} transparent opacity={0.9} />
        </mesh>
        {isFocus && (
          <mesh position={[0, 0.04, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <circleGeometry args={[1.6, 32]} />
            <meshBasicMaterial color={FOCUS_COLOR} transparent opacity={0.12} depthWrite={false} />
          </mesh>
        )}
      </group>
      {deathPos && (
        <group ref={skull} position={toV3(deathPos)} visible={false}>
          <mesh position={[0, 0.08, 0]} rotation={[-Math.PI / 2, 0, Math.PI / 4]}>
            <planeGeometry args={[1.2, 0.22]} />
            <meshBasicMaterial color={isFocus ? "#ff4d63" : teamColor} transparent opacity={0.95} />
          </mesh>
          <mesh position={[0, 0.08, 0]} rotation={[-Math.PI / 2, 0, -Math.PI / 4]}>
            <planeGeometry args={[1.2, 0.22]} />
            <meshBasicMaterial color={isFocus ? "#ff4d63" : teamColor} transparent opacity={0.95} />
          </mesh>
          {isFocus && (
            <mesh position={[0, 0.06, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[0.9, 1.05, 32]} />
              <meshBasicMaterial color="#ff4d63" transparent opacity={0.7} />
            </mesh>
          )}
        </group>
      )}
    </>
  );
}

/** Tracer from killer to victim, shown for a moment after each kill. */
function KillBeams({ round, focus, playback }: { round: RoundData; focus: string; playback: MutableRefObject<PlaybackRef> }) {
  const beams = useMemo(() => {
    return round.feedback
      .filter((f) => f.type === "Kill" && f.username && f.target)
      .map((f) => {
        const kt = round.tracks.find((t) => t.username === f.username);
        const vt = round.tracks.find((t) => t.username === f.target);
        const a = kt ? positionAt(kt, f.t) : undefined;
        const b = vt ? positionAt(vt, f.t) : undefined;
        if (!a || !b) return null;
        const involvesFocus = [f.username, f.target].some((u) => round.players.find((p) => p.username === u)?.key === focus || u === focus);
        const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(a.x, a.z + 1.4, -a.y), new THREE.Vector3(b.x, b.z + 1.2, -b.y)]);
        const m = new THREE.LineBasicMaterial({ color: involvesFocus ? "#ff4d63" : "#ffffff", transparent: true, opacity: 0 });
        return { t: f.t, line: new THREE.Line(g, m) };
      })
      .filter((x) => x !== null);
  }, [round, focus]);
  useEffect(
    () => () => {
      for (const b of beams) {
        b.line.geometry.dispose();
        (b.line.material as THREE.Material).dispose();
      }
    },
    [beams],
  );
  useFrame(() => {
    const t = playback.current.t;
    for (const b of beams) {
      const age = t - b.t;
      const visible = age >= -0.05 && age < 2.5;
      b.line.visible = visible;
      (b.line.material as THREE.LineBasicMaterial).opacity = visible ? Math.max(0, 1 - age / 2.5) : 0;
    }
  });
  return (
    <>
      {beams.map((b, i) => (
        <primitive key={i} object={b.line} />
      ))}
    </>
  );
}

function MomentBeacon({ position, color }: { position: { x: number; y: number; z: number }; color: string }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (ref.current) ref.current.scale.setScalar(1 + Math.sin(clock.elapsedTime * 4) * 0.08);
  });
  return (
    <group ref={ref} position={toV3(position)}>
      <mesh position={[0, 6, 0]}>
        <cylinderGeometry args={[0.06, 0.06, 12, 8]} />
        <meshBasicMaterial color={color} transparent opacity={0.7} />
      </mesh>
      <mesh position={[0, 0.07, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[2.2, 2.45, 48]} />
        <meshBasicMaterial color={color} transparent opacity={0.9} />
      </mesh>
    </group>
  );
}
