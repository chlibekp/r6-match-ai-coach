import { analyzeMatch, buildMatch, type CoachReport, type MatchData, type RoundData } from "@r6coach/core";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Landing } from "./components/Landing.tsx";
import { Parsing } from "./components/Parsing.tsx";
import { PlayerPicker } from "./components/PlayerPicker.tsx";
import { ReportView, type CoachState } from "./components/Report/ReportView.tsx";
import { TopBar } from "./components/TopBar.tsx";
import { fetchCoach, loadBundle, loadDemo, shareBundle } from "./lib/api.ts";
import { groupByMatch, isRec, parseFiles, type ParseProgress } from "./lib/files.ts";

type View =
  | { kind: "landing"; error?: string }
  | { kind: "parsing"; progress: ParseProgress[] }
  | { kind: "pick"; matches: RoundData[][]; failed: ParseProgress[] }
  | { kind: "loading"; message: string }
  | { kind: "report"; match: MatchData; report: CoachReport; coach: CoachState; shareId?: string; demo?: boolean };

const reportIdFromPath = () => window.location.pathname.match(/^\/r\/([a-z0-9]+)$/)?.[1];

export default function App() {
  const [view, setView] = useState<View>(() => (reportIdFromPath() ? { kind: "loading", message: "Loading shared report…" } : { kind: "landing" }));
  const coachAbort = useRef<AbortController | null>(null);

  // Shared report links: /r/:id
  useEffect(() => {
    const id = reportIdFromPath();
    if (!id) return;
    loadBundle(id)
      .then((b) => setView({ kind: "report", match: b.match, report: b.report, coach: b.report.coach.source === "ai" ? "ai" : "offline", shareId: id }))
      .catch((e: Error) => setView({ kind: "landing", error: e.message }));
  }, []);

  const goHome = useCallback(() => {
    coachAbort.current?.abort();
    window.history.pushState(null, "", "/");
    setView({ kind: "landing" });
  }, []);

  const runCoach = useCallback((match: MatchData, report: CoachReport, demo = false) => {
    coachAbort.current?.abort();
    const ctrl = new AbortController();
    coachAbort.current = ctrl;
    setView({ kind: "report", match, report, coach: "loading", demo });
    fetchCoach(report, ctrl.signal)
      .then((enhanced) => {
        if (ctrl.signal.aborted) return;
        setView((v) => (v.kind === "report" && v.report.createdAt === report.createdAt ? { ...v, report: enhanced, coach: "ai" } : v));
      })
      .catch(() => {
        if (ctrl.signal.aborted) return;
        setView((v) => (v.kind === "report" && v.report.createdAt === report.createdAt ? { ...v, coach: "offline" } : v));
      });
  }, []);

  const analyze = useCallback(
    (rounds: RoundData[], focusKey: string) => {
      const match = buildMatch(rounds);
      const report = analyzeMatch(match, { focus: focusKey });
      runCoach(match, report);
    },
    [runCoach],
  );

  const onFiles = useCallback(async (files: File[]) => {
    const recs = files.filter(isRec);
    if (recs.length === 0) {
      setView({ kind: "landing", error: "No .rec files found. Siege saves replays in Documents/My Games/Rainbow Six - Siege/<id>/MatchReplay/Match-…" });
      return;
    }
    setView({ kind: "parsing", progress: [] });
    let last: ParseProgress[] = [];
    const rounds = await parseFiles(recs, (progress) => {
      last = progress;
      setView({ kind: "parsing", progress });
    });
    const failed = last.filter((p) => p.status === "error");
    if (rounds.length === 0) {
      setView({ kind: "landing", error: failed[0]?.error ?? "None of the files could be read as Siege replays." });
      return;
    }
    setView({ kind: "pick", matches: groupByMatch(rounds), failed });
  }, []);

  const onDemo = useCallback(async () => {
    setView({ kind: "loading", message: "Loading demo match…" });
    try {
      const b = await loadDemo();
      runCoach(b.match, analyzeMatch(b.match, { focus: b.report.focus.key }), true);
    } catch (e) {
      setView({ kind: "landing", error: (e as Error).message });
    }
  }, [runCoach]);

  const onShare = useCallback(async () => {
    if (view.kind !== "report") return;
    if (view.shareId) return view.shareId;
    const id = await shareBundle({ v: 1, report: view.report, match: view.match });
    setView((v) => (v.kind === "report" ? { ...v, shareId: id } : v));
    window.history.replaceState(null, "", `/r/${id}`);
    return id;
  }, [view]);

  return (
    <div className="tactical-bg min-h-screen">
      <TopBar onHome={goHome} showHome={view.kind !== "landing"} />
      <AnimatePresence mode="wait">
        <motion.main
          key={view.kind}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.25, ease: "easeOut" }}
        >
          {view.kind === "landing" && <Landing onFiles={onFiles} onDemo={onDemo} error={view.error} />}
          {view.kind === "parsing" && <Parsing progress={view.progress} />}
          {view.kind === "loading" && <Parsing progress={[]} message={view.message} />}
          {view.kind === "pick" && <PlayerPicker matches={view.matches} failed={view.failed} onAnalyze={analyze} onBack={goHome} />}
          {view.kind === "report" && (
            <ReportView
              match={view.match}
              report={view.report}
              coach={view.coach}
              shareId={view.shareId}
              demo={view.demo}
              onShare={onShare}
              onRetryCoach={() => runCoach(view.match, view.report, view.demo)}
            />
          )}
        </motion.main>
      </AnimatePresence>
    </div>
  );
}
