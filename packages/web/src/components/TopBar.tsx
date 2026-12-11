import { ArrowLeft, Cpu } from "lucide-react";

export function Logo({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <defs>
        <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#5ef0ff" />
          <stop offset="1" stopColor="#2b7bff" />
        </linearGradient>
      </defs>
      <path d="M32 6 54 18.5v27L32 58 10 45.5v-27z" fill="none" stroke="url(#lg)" strokeWidth="4" />
      <path d="M32 18 43 24.5v13L32 44 21 37.5v-13z" fill="url(#lg)" opacity="0.18" />
      <circle cx="32" cy="32" r="6" fill="#5ef0ff" />
    </svg>
  );
}

export function TopBar({ onHome, showHome }: { onHome: () => void; showHome: boolean }) {
  return (
    <header className="sticky top-0 z-40 border-b hairline bg-ink-950/70 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-4 px-4 sm:px-6">
        <button onClick={onHome} className="group flex items-center gap-2.5" aria-label="Home">
          <Logo className="h-7 w-7 transition-transform group-hover:rotate-[30deg]" />
          <span className="font-display text-[15px] font-semibold tracking-wide">
            R6 <span className="text-signal">MATCH</span> COACH
          </span>
        </button>
        {showHome && (
          <button
            onClick={onHome}
            className="ml-2 hidden items-center gap-1.5 rounded-md px-2 py-1 text-xs text-ink-300 transition hover:bg-ink-800 hover:text-ink-100 sm:flex"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> New analysis
          </button>
        )}
        <div className="ml-auto flex items-center gap-2 rounded-full border hairline bg-ink-900/70 px-3 py-1 text-[11px] text-ink-300">
          <Cpu className="h-3.5 w-3.5 text-signal" />
          <span className="hidden sm:inline">Powered by</span> Cloudflare Workers AI
        </div>
      </div>
    </header>
  );
}
