import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { X } from "lucide-react";
import { blueprintUrl, type Blueprint } from "../../lib/blueprints.ts";

const FLOOR_NAME: Record<string, string> = {
  b2: "B2",
  b1: "Basement",
  "1f": "1F",
  "2f": "2F",
  "3f": "3F",
  "4f": "4F",
  "5f": "5F",
  roof: "Roof",
};

/** Full-size view of Ubisoft's official blueprint, one tab per floor. */
export function BlueprintViewer({ bp, initial, onClose }: { bp: Blueprint; initial?: number; onClose: () => void }) {
  const pages = bp.floors.map((f, i) => ({ i, label: FLOOR_NAME[f] ?? `Image ${i + 1}` })).filter((p) => bp.floors[p.i] !== "");
  const [page, setPage] = useState(initial ?? pages.find((p) => bp.floors[p.i] === "1f")?.i ?? 0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // bottom-up order reads like the in-game floor picker
  const order = ["b2", "b1", "1f", "2f", "3f", "4f", "5f", "roof"];
  const sorted = [...pages].sort((a, b) => order.indexOf(bp.floors[b.i]) - order.indexOf(bp.floors[a.i]));

  return (
    <motion.div
      className="absolute inset-0 z-30 flex flex-col bg-ink-950/95 backdrop-blur"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
    >
      <div className="flex items-center gap-2 border-b hairline px-3 py-2">
        <div className="mr-2 text-sm font-semibold text-ink-100">{bp.name}</div>
        <div className="flex flex-wrap gap-1">
          {sorted.map((p) => (
            <button
              key={p.i}
              onClick={() => setPage(p.i)}
              className={`rounded-md px-2 py-1 font-mono text-[11px] transition ${page === p.i ? "bg-signal/15 text-signal" : "text-ink-300 hover:bg-ink-700/70 hover:text-ink-100"}`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <button onClick={onClose} className="ml-auto rounded-md p-1.5 text-ink-300 hover:bg-ink-700/70 hover:text-ink-100" aria-label="Close blueprint">
          <X className="h-4 w-4" />
        </button>
      </div>
      <PanZoom key={bp.id} src={blueprintUrl(bp, page)} alt={`${bp.name} blueprint`} focus={bp.building} />
      <div className="px-3 py-1.5 text-right text-[10px] text-ink-400">Official blueprint © Ubisoft Entertainment</div>
    </motion.div>
  );
}

/** Image view that opens framed on `focus` (normalised [u0, v0, u1, v1]); wheel zooms, drag pans. */
function PanZoom({ src, alt, focus }: { src: string; alt: string; focus?: number[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<[number, number] | null>(null);
  const [view, setView] = useState<{ k: number; x: number; y: number } | null>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !natural || view) return;
    const [W, H] = [el.clientWidth, el.clientHeight];
    const [iw, ih] = natural;
    const [u0, v0, u1, v1] = focus ?? [0, 0, 1, 1];
    const pad = 0.08;
    const fw = (u1 - u0) * iw * (1 + 2 * pad);
    const fh = (v1 - v0) * ih * (1 + 2 * pad);
    const k = Math.min(W / fw, H / fh, Math.max(W / iw, H / ih) * 6);
    const cx = ((u0 + u1) / 2) * iw;
    const cy = ((v0 + v1) / 2) * ih;
    setView({ k, x: W / 2 - cx * k, y: H / 2 - cy * k });
  }, [natural, focus, view]);

  return (
    <div
      ref={box}
      className="relative min-h-0 flex-1 cursor-grab overflow-hidden active:cursor-grabbing"
      onWheel={(e) => {
        if (!view || !box.current) return;
        const r = box.current.getBoundingClientRect();
        const mx = e.clientX - r.left;
        const my = e.clientY - r.top;
        const f = Math.exp(-e.deltaY * 0.0015);
        setView({ k: view.k * f, x: mx - (mx - view.x) * f, y: my - (my - view.y) * f });
      }}
      onPointerDown={(e) => {
        drag.current = { x: e.clientX, y: e.clientY };
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!drag.current || !view) return;
        const dx = e.clientX - drag.current.x;
        const dy = e.clientY - drag.current.y;
        drag.current = { x: e.clientX, y: e.clientY };
        setView({ ...view, x: view.x + dx, y: view.y + dy });
      }}
      onPointerUp={() => (drag.current = null)}
      onDoubleClick={() => setView(null)}
    >
      <img
        src={src}
        alt={alt}
        draggable={false}
        onLoad={(e) => setNatural([e.currentTarget.naturalWidth, e.currentTarget.naturalHeight])}
        className="absolute left-0 top-0 max-w-none origin-top-left select-none"
        style={view ? { transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` } : { opacity: 0 }}
      />
    </div>
  );
}
