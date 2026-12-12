import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, Copy, Minus, Plus, RotateCcw, RotateCw, Undo2 } from "lucide-react";
import {
  alignmentToCalib,
  calibToAlignment,
  findBlueprint,
  getUserCalib,
  guessAlignment,
  setUserCalib,
  type Alignment,
  type Blueprint,
} from "../../lib/blueprints.ts";

type World = { minX: number; maxX: number; minY: number; maxY: number };

/**
 * Lets the user line Ubisoft's blueprint up with the replay by hand (move, scale, quarter turns),
 * for maps whose calibration isn't shipped. Changes apply live and are saved per map in the browser.
 */
export function AlignBlueprint({ bp, world, onClose }: { bp: Blueprint; world: World; onClose: () => void }) {
  const before = useRef(getUserCalib(bp.id) ?? null);
  const builtin = findBlueprint(bp.name)?.calib;
  const [al, setAl] = useState<Alignment>(() => (bp.calib ? calibToAlignment(bp.calib) : guessAlignment(bp, world)));
  const [fine, setFine] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => setUserCalib(bp.id, alignmentToCalib(al)), [bp.id, al]);

  // world point the transform pivots on: the middle of what the players covered
  const px = (world.minX + world.maxX) / 2;
  const py = (world.minY + world.maxY) / 2;
  const project = (a: Alignment, x: number, y: number) => {
    const c = Math.round(Math.cos((a.rot * Math.PI) / 2));
    const sn = Math.round(Math.sin((a.rot * Math.PI) / 2));
    return { c, sn, u: a.s * (c * x - sn * y) + a.tx, v: a.s * (-sn * x - c * y) + a.ty };
  };
  /** Re-solve the offset so the pivot stays put on the image after a scale or rotation change. */
  const keepPivot = (prev: Alignment, next: Alignment): Alignment => {
    const { u, v } = project(prev, px, py);
    const p = project({ ...next, tx: 0, ty: 0 }, px, py);
    return { ...next, tx: u - p.u, ty: v - p.v };
  };
  const step = fine ? 0.25 : 1.5;
  const move = (dx: number, dy: number) =>
    setAl((a) => {
      // shifting the drawing by (dx, dy) metres: the image point under world (x, y) moves to (x + dx, y + dy)
      const { c, sn } = project(a, 0, 0);
      return { ...a, tx: a.tx - a.s * (c * dx - sn * dy), ty: a.ty - a.s * (-sn * dx - c * dy) };
    });
  const scale = (f: number) => setAl((a) => keepPivot(a, { ...a, s: a.s / f }));
  const rotate = (d: number) => setAl((a) => keepPivot(a, { ...a, rot: (a.rot + d + 4) % 4 }));

  const latest = useRef({ move, scale, rotate, step });
  latest.current = { move, scale, rotate, step };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { move, scale, rotate, step } = latest.current;
      const k = e.shiftKey ? 4 : 1;
      const keys: Record<string, () => void> = {
        ArrowLeft: () => move(-step * k, 0),
        ArrowRight: () => move(step * k, 0),
        ArrowUp: () => move(0, step * k),
        ArrowDown: () => move(0, -step * k),
        Equal: () => scale(1 + 0.01 * k),
        NumpadAdd: () => scale(1 + 0.01 * k),
        Minus: () => scale(1 / (1 + 0.01 * k)),
        NumpadSubtract: () => scale(1 / (1 + 0.01 * k)),
        KeyR: () => rotate(e.shiftKey ? -1 : 1), // quarter turn clockwise (Shift: anticlockwise)
      };
      const f = keys[e.code];
      if (!f) return;
      // keep the replay's own shortcuts (arrows seek) out of it while aligning
      e.preventDefault();
      e.stopImmediatePropagation();
      f();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const cancel = () => {
    setUserCalib(bp.id, before.current);
    onClose();
  };
  const reset = () => {
    setUserCalib(bp.id, null);
    setAl(builtin ? calibToAlignment(builtin) : guessAlignment(bp, world));
  };
  const copy = async () => {
    const text = JSON.stringify({ map: bp.id, calib: alignmentToCalib(al).map((x) => +x.toFixed(7)) });
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt("Blueprint alignment", text);
    }
  };

  const ib = "grid h-7 w-7 place-items-center rounded-md text-ink-300 transition hover:bg-ink-700/70 hover:text-ink-100";
  return (
    <motion.div
      className="absolute bottom-3 left-3 z-20 w-[236px] rounded-xl border hairline bg-ink-950/90 p-3 text-ink-200 shadow-xl backdrop-blur sm:bottom-4 sm:left-4"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 8 }}
    >
      <div className="text-sm font-semibold text-ink-100">Align blueprint</div>
      <p className="mt-0.5 text-[11px] leading-snug text-ink-400">Line the blueprint's walls up with the player paths. Saved for {bp.name} in this browser.</p>
      <div className="mt-3 flex items-center gap-3">
        <div className="grid grid-cols-3 gap-0.5">
          <span />
          <button className={ib} onClick={() => move(0, step)} aria-label="Move up">
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <span />
          <button className={ib} onClick={() => move(-step, 0)} aria-label="Move left">
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
          <button
            className={`${ib} font-mono text-[9px] ${fine ? "text-signal" : ""}`}
            onClick={() => setFine(!fine)}
            title="Step size"
          >
            {fine ? "fine" : "1.5m"}
          </button>
          <button className={ib} onClick={() => move(step, 0)} aria-label="Move right">
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <span />
          <button className={ib} onClick={() => move(0, -step)} aria-label="Move down">
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
          <span />
        </div>
        <div className="space-y-1">
          <div className="flex items-center gap-0.5">
            <button className={ib} onClick={() => scale(1 / (fine ? 1.005 : 1.03))} aria-label="Smaller">
              <Minus className="h-3.5 w-3.5" />
            </button>
            <span className="w-9 text-center font-mono text-[10px] text-ink-400">size</span>
            <button className={ib} onClick={() => scale(fine ? 1.005 : 1.03)} aria-label="Bigger">
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex items-center gap-0.5">
            <button className={ib} onClick={() => rotate(-1)} aria-label="Rotate left">
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <span className="w-9 text-center font-mono text-[10px] text-ink-400">{al.rot * 90}°</span>
            <button className={ib} onClick={() => rotate(1)} aria-label="Rotate right">
              <RotateCw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
      <div className="mt-1 text-[10px] text-ink-500">Keys: arrows move · +/− size · R rotate · Shift = bigger steps</div>
      <div className="mt-3 flex items-center gap-1.5">
        <button
          onClick={onClose}
          className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-signal/15 py-1.5 text-xs font-semibold text-signal hover:bg-signal/25"
        >
          <Check className="h-3.5 w-3.5" /> Done
        </button>
        <button onClick={cancel} className="rounded-lg px-2 py-1.5 text-xs text-ink-300 hover:bg-ink-700/70" title="Discard changes">
          Cancel
        </button>
        <button onClick={reset} className={ib} title={builtin ? "Back to the shipped alignment" : "Start over"}>
          <Undo2 className="h-3.5 w-3.5" />
        </button>
        <button onClick={copy} className={ib} title="Copy the alignment (to share it)">
          {copied ? <Check className="h-3.5 w-3.5 text-signal" /> : <Copy className="h-3.5 w-3.5" />}
        </button>
      </div>
    </motion.div>
  );
}
