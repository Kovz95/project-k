// Daily Ranks › New list / Change: which stocks, how each pair is judged, and what it is called.
// The preview resolves the group with the nightly job's own code (lib/dailyGroup), so the count shown
// is the count that will be ranked.
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { pairCountOf } from "@/lib/boundedRun";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Hinted } from "@/components/Hinted";
import { UniversePicker } from "@/components/UniversePicker";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { useGroupScope } from "@/lib/useGroupScope";
import type { ScopeRow } from "@/lib/groupScope";
import { useBaskets } from "@/lib/useBaskets";
import { useBook } from "@/lib/bookStore";
import { useUniverse } from "@/lib/universeContext";
import { loadServerPref } from "@/lib/serverPrefs";
import { BOOK_KEY_LABEL, isBookKey } from "@/lib/rankingsModel";
import { getJudge, partitionLegs, type CombineCfg, type JudgeSpec } from "@/lib/pairRank";
import { resolveDailyGroup, type GroupMember } from "@/lib/dailyGroup";
import {
  DAILY_METHODS, DEFAULT_METHOD, DEFAULT_SMOOTH, GROUP_LEVELS, GROUP_LEVEL_LABEL, MAX_NAMES, MIN_NAMES, judgingOf, maxNamesOf, setupHash,
  type DailyGroup, type DailyJudging, type DailySetupSpec, type GroupLevel,
} from "@/lib/dailyRank";
import type { DailySetupInfo } from "@/lib/dailyRanksApi";
import { groupOfKey, keyOfGroup, saveSetup, useWorkbookCount } from "@/lib/dailyRanksClient";

interface SavedComposite { id: string; name: string; specs: JudgeSpec[]; combine?: CombineCfg }
const fmt = (n: number) => n.toLocaleString("en-US");
const seg = (on: boolean) => `px-2.5 h-7 text-xs ${on ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:text-foreground"}`;

type Preview = { state: "idle" } | { state: "loading" } | { state: "ok"; members: GroupMember[] } | { state: "error"; error: string };

/** The members a group has today, re-read shortly after it changes. */
function usePreview(group: DailyGroup | null): Preview {
  const key = group ? JSON.stringify(group) : "";
  const [p, setP] = useState<Preview>({ state: "idle" });
  useEffect(() => {
    if (!key) { setP({ state: "idle" }); return; }
    let off = false;
    setP({ state: "loading" });
    const t = setTimeout(() => {
      resolveDailyGroup(JSON.parse(key)).then((members) => { if (!off) setP({ state: "ok", members }); }, (e) => { if (!off) setP({ state: "error", error: e?.message ?? String(e) }); });
    }, 250);
    return () => { off = true; clearTimeout(t); };
  }, [key]);
  return p;
}

export function SetupEditor({ setup, onClose, onSaved }: { setup: DailySetupInfo | null; onClose: () => void; onSaved: (s: DailySetupInfo) => void }) {
  const was = setup?.spec ?? null;
  const { allTickers } = useUniverse(), inWorkbook = useWorkbookCount();
  const { baskets } = useBaskets();
  const book = useBook();
  const scope = useGroupScope(allTickers as unknown as ScopeRow[], "dr-scope");
  const [how, setHow] = useState<"pick" | "build">(was?.group.kind === "filter" ? "build" : "pick");
  const [pickKey, setPickKey] = useState(keyOfGroup(was?.group ?? null));
  const [paste, setPaste] = useState("");
  const [method, setMethod] = useState(was ? (was.judging.id === "saved" ? "kept" : was.judging.id) : DEFAULT_METHOD.id);
  const [within, setWithin] = useState<GroupLevel | "">(was?.within ?? "");
  const [smooth, setSmooth] = useState(was?.smooth ?? DEFAULT_SMOOTH);
  const [name, setName] = useState(setup?.name ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A built group starts empty (only what you pick is ranked), and an existing one loads once.
  const loaded = useRef(false);
  useEffect(() => {
    if (!loaded.current && was?.group.kind === "filter") scope.hydrate({ source: was.group.source, filters: was.group.filters, nations: was.group.nations ?? [], exchanges: was.group.exchanges ?? [], manual: was.group.manual ?? [], limit: was.group.limit ?? null, start: "blank" });
    loaded.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (scope.start !== "blank") scope.setStart("blank"); }, [scope.start, scope.setStart]); // eslint-disable-line react-hooks/exhaustive-deps

  const [composites, setComposites] = useState<SavedComposite[]>([]);
  useEffect(() => { let off = false; void loadServerPref<{ composites: SavedComposite[] }>("reit-viz:pair-rank:composites").then((v) => { if (!off && Array.isArray(v?.composites)) setComposites(v!.composites.filter((c) => c.specs?.length)); }); return () => { off = true; }; }, []);

  const group = useMemo<DailyGroup | null>(() => {
    if (how === "pick") return groupOfKey(pickKey);
    if (scope.isBlank) return null;
    const s = scope.serialize();
    const filters = Object.fromEntries(Object.entries(s.filters as Record<string, string[]>).filter(([, v]) => v.length));
    return { kind: "filter", source: s.source, filters, nations: s.nations, exchanges: s.exchanges, manual: s.manual, limit: s.limit };
  }, [how, pickKey, scope.isBlank, scope.serialize]);

  const basketName = useMemo(() => new Map(baskets.map((b) => [b.id, b.name.replace(/^Auto [^:]+:\s*/, "")])), [baskets]);
  const groupLabel = useMemo(() => {
    if (!group) return "";
    if (group.kind === "workbook") return "Whole workbook";
    if (group.kind === "book") return BOOK_KEY_LABEL[`book:${group.side}`];
    if (group.kind === "basket") return basketName.get(group.id) ?? (was?.group.kind === "basket" && was.group.id === group.id ? was.groupLabel : "Basket");
    const picked = [...Object.values(group.filters).flat(), ...(group.nations ?? []), ...(group.exchanges ?? [])];
    const typed = group.manual ?? [];
    if (picked.length) return `${picked[0]}${picked.length > 1 ? ` +${picked.length - 1}` : ""}${typed.length ? ` and ${typed.length} typed` : ""}`;
    return typed.length <= 3 ? typed.join(", ") : `${typed.slice(0, 2).join(", ")} +${typed.length - 2}`;
  }, [group, basketName, was]);

  const judging = useMemo<DailyJudging>(() => {
    if (method === "kept" && was) return was.judging;
    const c = method.startsWith("comp:") ? composites.find((x) => `comp:${x.id}` === method) : null;
    if (c) return { id: "saved", label: c.name, specs: c.specs, ...(c.combine ? { combine: c.combine } : {}), confMin: 0.5, tau: 0.1 };
    return judgingOf(DAILY_METHODS.find((m) => m.id === method) ?? DEFAULT_METHOD);
  }, [method, composites, was]);
  const autoName = groupLabel ? `${groupLabel}${judging.id === DEFAULT_METHOD.id ? "" : ` · ${judging.label}`}` : "";
  const spec: DailySetupSpec | null = group ? { group, groupLabel, judging, within: within || null, smooth } : null;
  const newStretch = !!setup && !!spec && setupHash(spec) !== setup.hash && setup.lists > 0;

  const preview = usePreview(group);
  const members = preview.state === "ok" ? preview.members : [];
  const n = members.length;
  const outside = members.filter((m) => !m.inWorkbook).length;
  const readsWorkbook = judging.specs.some((s) => s.series || getJudge(s.id)?.defaultSeries);
  const inGroups = useMemo(() => {
    if (!within || !n) return null;
    const of = new Map(members.map((m) => [m.t, m.levels[within] ?? ""]));
    const p = partitionLegs(members.map((m) => m.t), (t) => of.get(t) ?? "", MIN_NAMES);
    return { groups: p.groups.length, names: p.groups.reduce((a, g) => a + g.idx.length, 0), pairs: p.groups.reduce((a, g) => a + pairCountOf(g.idx.length), 0) };
  }, [within, members, n]);
  const pairs = inGroups ? inGroups.pairs : pairCountOf(n);
  const limit = maxNamesOf(judging);
  const tooFew = preview.state === "ok" && (inGroups ? inGroups.names : n) < MIN_NAMES, tooMany = n > limit;
  const canSave = !!spec && preview.state === "ok" && !tooFew && !tooMany && !saving;

  const addPasted = () => { for (const t of paste.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean)) scope.addManual(t); setPaste(""); };
  const save = async () => {
    if (!spec) return;
    setSaving(true); setError(null);
    try { onSaved(await saveSetup({ id: setup?.id, name: name.trim() || autoName, spec })); } catch (e: any) { setError(e?.message ?? String(e)); setSaving(false); }
  };

  const label = "text-[11px] font-semibold text-foreground";
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      {/* A width, not a max-width: viz's global dialog rule overrides every max-width. Focus goes to the
          dialog itself, or the first button's hint would open over the form. */}
      <DialogContent className="w-[min(48rem,calc(100vw-2rem))] gap-3 p-4 outline-none" data-testid="dr-editor" tabIndex={-1} onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement | null)?.focus(); }}>
        <DialogHeader>
          <DialogTitle className="text-sm">{setup ? `Change “${setup.name}”` : "New daily list"}</DialogTitle>
          <DialogDescription className="text-xs">Every pair of these stocks is compared after each close, whichever way round, and the results become one list from 1 to N.</DialogDescription>
        </DialogHeader>

        <section className="space-y-1.5">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={label}>Stocks</span>
            <div className="inline-flex rounded border border-border overflow-hidden">
              <Hinted id="dr-how-pick"><button type="button" className={seg(how === "pick")} onClick={() => setHow("pick")} data-testid="dr-how-pick">A group you have</button></Hinted>
              <Hinted id="dr-how-build"><button type="button" className={`${seg(how === "build")} border-l border-border`} onClick={() => setHow("build")} data-testid="dr-how-build">Filter or type names</button></Hinted>
            </div>
            {how === "pick" && (
              <UniversePicker activeKey={pickKey} activeLabel={pickKey ? (groupLabel || "Pick a group") : ""} activeCount={preview.state === "ok" ? n : null} placeholder="Pick a group"
                baskets={baskets} bookCounts={{ all: book.longs.length + book.shorts.length, long: book.longs.length, short: book.shorts.length }}
                top={[{ key: "workbook", label: "Whole workbook", count: inWorkbook }]} onPick={setPickKey} testId="dr-group" hintPrefix="dr-group" searchPlaceholder="Search baskets, sectors, countries, tags…" />
            )}
          </div>
          {how === "build" && (
            <div className="rounded border border-border p-2 space-y-1.5">
              <GroupScopeControl scope={scope} saveBasket={false} showStart={false} dailySessions={false} />
              <div className="flex gap-1">
                <Hinted id="dr-paste"><Input value={paste} onChange={(e) => setPaste(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addPasted(); } }} placeholder="Or paste a list: EQIX, DLR, AMT…" className="h-6 text-[11px] font-mono px-1.5" data-testid="dr-paste" /></Hinted>
                <Hinted id="dr-paste-add"><Button type="button" size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!paste.trim()} onClick={addPasted} data-testid="dr-paste-add">Add all</Button></Hinted>
              </div>
            </div>
          )}
          <div className="text-[11px] text-muted-foreground" data-testid="dr-preview">
            {!group ? "Pick the stocks to rank. The group is read again every night, so names added to it later are ranked too."
              : preview.state === "loading" || preview.state === "idle" ? <span className="inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Counting names…</span>
              : preview.state === "error" ? <span className="text-red-600 dark:text-red-400">{preview.error}</span>
              : <>
                  <b className="text-foreground">{fmt(n)} names · {fmt(pairs)} pairs</b>
                  {inGroups && ` in ${inGroups.groups} ${GROUP_LEVEL_LABEL[within as GroupLevel]} groups${inGroups.names < n ? `; ${n - inGroups.names} names have no group of at least ${MIN_NAMES}` : ""}`}
                  {tooFew && <span className="text-red-600 dark:text-red-400"> · needs at least {MIN_NAMES}</span>}
                  {tooMany && <span className="text-red-600 dark:text-red-400" data-testid="dr-too-many"> · the limit is {fmt(limit)}{limit < MAX_NAMES ? ` for ${judging.label}, which reads every pair's own chart` : ""}; narrow it or use Top N</span>}
                  {outside > 0 && readsWorkbook && <span className="text-amber-700 dark:text-amber-400"> · {outside} outside your workbook have no multiples or estimates, so this way of judging can't rank them</span>}
                </>}
          </div>
        </section>

        <section className="space-y-1.5">
          <span className={label}>Which of two stocks wins</span>
          <div className="grid gap-1 sm:grid-cols-2" role="radiogroup" aria-label="Which of two stocks wins">
            {DAILY_METHODS.map((m) => (
              <Hinted key={m.id} id={`dr-method-${m.id}`} hint={{ does: m.wins, read: `Tested on 71 workbook REITs, month-ends from ${m.tested.span ?? "Dec 2016 to Oct 2026"}: t = ${m.tested.t21.toFixed(2)} against the next month and ${m.tested.t63.toFixed(2)} against the next three. 2 or more would mean something; none of the ${DAILY_METHODS.length} got there.${m.testedText ? ` ${m.testedText}` : ""}`, note: m.needsWorkbook ? "Reads your workbook's multiples or estimates, so names outside it can't be ranked." : m.maxNames ? `Reads every pair's own candles, so it ranks at most ${fmt(m.maxNames)} names, and a new setup's first lists take a few minutes.` : undefined }}>
                <button type="button" role="radio" aria-checked={method === m.id} onClick={() => setMethod(m.id)} data-testid={`dr-method-${m.id}`}
                  className={`rounded border px-2 py-1 text-left ${method === m.id ? "border-primary bg-primary/10" : "border-border hover:border-foreground/30"}`}>
                  <span className="flex items-baseline gap-1.5 text-xs"><b>{m.label}</b>{m.id === DEFAULT_METHOD.id && <span className="text-[10px] text-muted-foreground">default</span>}<span className="ml-auto text-[10px] tabular-nums text-muted-foreground">t {m.tested.t21.toFixed(2)}</span></span>
                  <span className="block text-[11px] text-muted-foreground leading-snug">{m.wins}</span>
                </button>
              </Hinted>
            ))}
          </div>
          {(composites.length > 0 || method === "kept") && (
            <label className="flex items-center gap-2 text-[11px] text-muted-foreground">Or one you built in Pair Rank
              <Hinted id="dr-composite"><select value={method.startsWith("comp:") || method === "kept" ? method : ""} onChange={(e) => { if (e.target.value) setMethod(e.target.value); }} data-testid="dr-composite" className="h-7 rounded border border-border bg-background px-1.5 text-xs text-foreground">
                <option value="">none</option>
                {was?.judging.id === "saved" && <option value="kept">{was.judging.label} (as saved here)</option>}
                {composites.map((c) => <option key={c.id} value={`comp:${c.id}`}>{c.name}</option>)}
              </select></Hinted>
            </label>
          )}
          <p className="text-[11px] text-muted-foreground">None of these has been shown to predict returns. Over ten years on your workbook the best scored t = 1.03 (your HARSI pullback; the best of the other eight 0.77), where 2 would start to mean something. Its own weekly test reached t = 1.95, but under 1.5 in each half of its history, so no record either way.</p>
        </section>

        <section className="flex items-center gap-x-4 gap-y-2 flex-wrap text-[11px] text-muted-foreground">
          <label className="inline-flex items-center gap-1.5">Compare
            <Hinted id="dr-within"><select value={within} onChange={(e) => setWithin(e.target.value as GroupLevel | "")} data-testid="dr-within" className="h-7 rounded border border-border bg-background px-1.5 text-xs text-foreground">
              <option value="">every pair</option>
              {GROUP_LEVELS.map((l) => <option key={l} value={l}>only within the same {GROUP_LEVEL_LABEL[l]}</option>)}
            </select></Hinted>
          </label>
          <label className="inline-flex items-center gap-1.5">Use
            <Hinted id="dr-smooth"><select value={smooth} onChange={(e) => setSmooth(Number(e.target.value))} data-testid="dr-smooth" className="h-7 rounded border border-border bg-background px-1.5 text-xs text-foreground">
              <option value={5}>the average of the last 5 closes</option>
              <option value={1}>the last close alone</option>
            </select></Hinted>
          </label>
        </section>

        <section className="flex items-center gap-2 flex-wrap">
          <span className={label}>Name</span>
          <Hinted id="dr-name"><Input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && canSave) void save(); }} placeholder={autoName || "Name this list"} className="h-7 text-xs flex-1 min-w-[12rem]" maxLength={80} data-testid="dr-name" /></Hinted>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={onClose} data-testid="dr-cancel">Cancel</Button>
          <Hinted id="dr-save"><Button size="sm" className="h-7 text-xs" disabled={!canSave} onClick={() => void save()} data-testid="dr-save">{saving ? "Saving…" : setup ? "Save changes" : "Save and rank now"}</Button></Hinted>
        </section>
        {newStretch && <p className="text-[11px] text-amber-700 dark:text-amber-400" data-testid="dr-new-stretch">This changes what is compared, so the list starts a new history. The {setup!.lists} days already saved are kept, but not mixed in.</p>}
        {error && <p className="text-[11px] text-red-600 dark:text-red-400" data-testid="dr-editor-error">{error}</p>}
      </DialogContent>
    </Dialog>
  );
}
