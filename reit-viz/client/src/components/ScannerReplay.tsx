// Scanner replay panel: test a rule on past dates. The rows are kept, so changing
// the rule re-reads them at once; a run is only needed for a new group or spacing.
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { REPLAY_MIN_DATES, REPLAY_STEPS, summarizeReplay, type ReplayDay, type ReplayMode, type ReplayStat, type ReplaySummary } from "@/lib/scannerReplay";
import type { ScannerPairAlertRule } from "@/lib/scannerPairRow";
import { ColHead } from "@/components/ColHead";
import type { Hint } from "@/lib/hints/types";

export interface ReplayRun {
  key: string;
  mode: ReplayMode;
  days: ReplayDay[];
  names: number;
  missed: number;
}

interface Props {
  mode: ReplayMode;
  rule: ScannerPairAlertRule;
  /** Singles have no alert rule on the page, so the panel shows its own inputs. */
  setRule?: (r: ScannerPairAlertRule) => void;
  run: ReplayRun | null;
  runKey: string;
  step: number;
  setStep: (s: number) => void;
  checks: number;
  running: boolean;
  progress: { done: number; total: number; label: string };
  error: string | null;
  onRun: () => void;
  onCancel: () => void;
}

const RULE_INPUTS = [
  ["minN", "samples ≥", "Past cases in the bucket on that date. 20-day windows overlap, so this overstates the independent evidence."],
  ["minTradeHit", "worked ≥ %", "Share of the bucket's past 20-day moves that went the trade's way."],
  ["minMovePct", "move ≥ %", "Size of the bucket's average 20-day move."],
  ["top", "strongest", "Keep this many per date, strongest first."],
] as const;

const pct = (v: number | null) => (v == null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`);

function StatRow({ label, s, testId }: { label: string; s: ReplayStat; testId: string }) {
  return (
    <tr className="border-t border-border/20" data-testid={testId}>
      <td className="px-2 py-0.5 text-left">{label}</td>
      <td className="px-2 py-0.5 text-right">{s.dates.toLocaleString()}</td>
      <td className="px-2 py-0.5 text-right">{s.trades.toLocaleString()}</td>
      <td className="px-2 py-0.5 text-right font-semibold">{s.dates ? pct(s.mean) : "—"}</td>
      <td className="px-2 py-0.5 text-right">{s.t == null ? "—" : s.t.toFixed(1)}</td>
      <td className="px-2 py-0.5 text-right">{s.dates ? `${s.won.toFixed(0)}%` : "—"}</td>
      <td className="px-2 py-0.5 text-right">{pct(s.early)}</td>
      <td className="px-2 py-0.5 text-right">{pct(s.late)}</td>
    </tr>
  );
}

function verdictText(r: ReplaySummary): { text: string; tone: string } {
  if (r.verdict === "pass") {
    return {
      text: "Passed: worth a closer look. It beat luck and was positive in both halves, before costs and on today's names only.",
      tone: "text-emerald-400",
    };
  }
  if (r.verdict === "few") {
    return { text: `Too few dates to judge: the rule found trades on ${r.rule.dates}, and this needs ${REPLAY_MIN_DATES}.`, tone: "text-amber-300" };
  }
  return { text: "No evidence this rule works.", tone: "text-rose-400" };
}

export function ScannerReplay({ mode, rule, setRule, run, runKey, step, setStep, checks, running, progress, error, onRun, onCancel }: Props) {
  const current = run && run.key === runKey ? run : null;
  // Every rule looked at on a group counts, so hunting for a pass gets harder.
  // Kept per group and across spacings, so a new spacing doesn't wipe the count.
  const triedRef = useRef(new Map<string, Set<string>>());
  const [, bump] = useState(0);
  const ruleId = JSON.stringify(rule);
  const groupKey = current ? [current.key.split("|")[0], current.key.split("|").slice(3).join("|")].join("|") : "";
  const tried = triedRef.current.get(groupKey) ?? new Set<string>();
  const tries = Math.max(1, tried.size + (tried.has(ruleId) ? 0 : 1));
  useEffect(() => {
    if (!groupKey) return;
    // Wait for typing to stop: 1, 10, 100 on the way to 100 is one rule.
    const t = setTimeout(() => {
      const rules = triedRef.current.get(groupKey) ?? new Set<string>();
      rules.add(ruleId);
      triedRef.current.set(groupKey, rules);
      bump((n) => n + 1);
    }, 800);
    return () => clearTimeout(t);
  }, [groupKey, ruleId]);

  const summary = useMemo(() => (current ? summarizeReplay(current.days, current.mode, rule, tries) : null), [current, rule, tries]);
  const verdict = summary ? verdictText(summary) : null;

  return (
    <div className="flex flex-col gap-1 text-[10px] text-muted-foreground" data-testid="scanner-replay">
      <div className="flex items-center gap-1.5 flex-wrap">
        <span
          className="font-semibold text-foreground/80"
          title="Runs the scan on past dates using only the prices known then, applies the rule, and measures the next 20 days in the trade's direction."
        >
          Replay
        </span>
        {setRule ? RULE_INPUTS.map(([key, label, tip]) => (
          <label key={key} className="inline-flex items-center gap-1" title={tip}>
            {label}
            <Input
              type="number"
              min={0}
              value={rule[key]}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 0) setRule({ ...rule, [key]: v });
              }}
              className="h-5 w-14 px-1 text-[10px] font-mono"
              data-testid={`scanner-replay-rule-${key}`}
            />
          </label>
        )) : <span>tests the pair alert rule above</span>}
        <select
          value={step}
          onChange={(e) => setStep(Number(e.target.value))}
          className="h-5 rounded border border-border bg-background px-1 text-[10px]"
          title="How often to test. Dates sit more than 20 bars apart, so each is a separate test."
          data-testid="scanner-replay-step"
        >
          {REPLAY_STEPS.map((s) => <option key={s.bars} value={s.bars}>{s.label}</option>)}
        </select>
        {running ? (
          <Button size="sm" variant="destructive" className="h-5 px-2 text-[10px]" onClick={onCancel} data-testid="scanner-replay-cancel">Cancel</Button>
        ) : (
          <Button size="sm" variant="outline" className="h-5 px-2 text-[10px]" onClick={onRun} data-testid="scanner-replay-run">
            {run && !current ? "Run replay again" : "Run replay"}
          </Button>
        )}
        <span data-testid="scanner-replay-size">about {checks.toLocaleString()} {mode === "pairs" ? "pair" : "name"} checks</span>
        {running && (
          <span className="inline-flex items-center gap-1" data-testid="scanner-replay-running">
            <Loader2 className="w-3 h-3 animate-spin" />
            <span className="font-mono">{progress.done}/{progress.total}</span> {progress.label}
          </span>
        )}
      </div>
      {error && <div className="text-rose-400" data-testid="scanner-replay-error">{error}</div>}
      {run && !current && !running && <div data-testid="scanner-replay-stale">The group, spacing or date changed. Run the replay again.</div>}
      {summary && verdict && current && (
        <div className="flex flex-col gap-0.5" data-testid="scanner-replay-results">
          <div className={`text-[11px] font-semibold ${verdict.tone}`} data-testid="scanner-replay-verdict">{verdict.text}</div>
          <div className="overflow-x-auto">
            <table className="text-[10px] font-mono" data-testid="scanner-replay-table">
              <thead>
                <tr className="text-muted-foreground">
                  <th className="px-2 py-0.5 text-left font-medium"></th>
                  {([
                    ["dates", "Dates tested", { does: "Past dates on which the rule was tested (spaced more than 20 bars apart, so each is a separate test)." }],
                    ["trades", "Trades", { does: "Signals the rule picked across all tested dates." }],
                    ["mean", "Avg next 20d %", { does: mode === "singles" ? "Average next-20-day move against the equal-weight group, in the trade's direction, averaged by date." : "Average next-20-day ratio move in the trade's direction, averaged by date." }],
                    ["t", "t‑stat", { does: "Mean ÷ its standard error across dates.", read: "Around 2 or more starts to be evidence." }],
                    ["won", "% worked", { does: "Share of trades that made money, averaged by date." }],
                    ["early", "Next 20d, 1st half %", { does: "Avg next 20d on the earlier half of the dates." }],
                    ["late", "Next 20d, 2nd half %", { does: "Avg next 20d on the later half of the dates.", read: "Similar halves = the result held up over time." }],
                  ] as [string, string, Hint][]).map(([k, label, hint]) => (
                    <th key={k} className="px-2 py-0.5 text-right font-medium align-bottom">
                      <ColHead col={k} hintId={`col-scan-replay-${k}`} align="right" label={label} hint={hint} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <StatRow label="This rule" s={summary.rule} testId="scanner-replay-rule-row" />
                <StatRow label="Every signal" s={summary.all} testId="scanner-replay-all-row" />
              </tbody>
            </table>
          </div>
          <div data-testid="scanner-replay-note">
            {current.names.toLocaleString()} names{current.missed ? `, ${current.missed.toLocaleString()} without prices left out` : ""}
            {current.days.length ? `, ${current.days[0].date} to ${current.days[current.days.length - 1].date}` : ""}.
            {" "}{mode === "singles" ? "Measured against the group, so market direction isn't tested." : "Measured on the pair ratio."}
            {" "}Before costs. Today's names only, so failed companies are missing and results lean high. A rule first chosen by looking at this same history gets an easier test than this shows.
            {" "}{summary.tries === 1 ? "1 rule tried on this group." : `${summary.tries} rules tried on this group, so the bar to pass is ${summary.tries} times harder.`}
          </div>
        </div>
      )}
    </div>
  );
}
