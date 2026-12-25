// Lists (docs/valuation-alerts-and-lists-plan.md, L4): the page that was Portfolios. Every saved list (the lists the
// Baskets tab edits), the Book's three (read-only here: the Book page edits them) and the auto baskets (read-only: the
// universe makes them; folded by kind): members, pairs (legs in order),
// Discord on/off and the webhook, which the alert app keeps (this page only ever learns whether one is set), and each
// member's alert symbol. Below: "Lists that look the same" after the import, and the import of the alert app's own
// portfolios (L3), counted first.
import * as React from "react";
import { toast } from "sonner";
import { ChevronDown, ChevronRight, ListChecks, Plus, Search, Trash2, X } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { Button } from "@/stock-alerts/components/ui/button";
import { Input } from "@/stock-alerts/components/ui/input";
import { Textarea } from "@/stock-alerts/components/ui/textarea";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { isImported } from "@shared/lists";
import { AUTO_BASKET_GROUP_LABELS, AUTO_BASKET_GROUP_ORDER } from "@/lib/autoBaskets";
import {
  addPair,
  autoGroupOf,
  autoShortName,
  importCountLines,
  inAlertAppText,
  listBody,
  nameProblem,
  newList,
  overlapText,
  parseMembers,
  removePair,
  whyNotInAlertApp,
  type ListView,
  type SimilarPair,
} from "./lists-model";
import {
  errorText,
  importDryRun,
  useAlertStatus,
  useDeleteList,
  useKeepBoth,
  useMergeLists,
  useRunImport,
  useSaveList,
  useSetListAlerts,
  useSetListWebhook,
  useSimilarLists,
  useVizLists,
  type AlertStatus,
  type ImportAnswer,
} from "./lists-api";

const newId = () =>
  typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `basket-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export default function ListsPage() {
  const q = useVizLists();
  const status = useAlertStatus();
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");

  const saved = React.useMemo(() => [...(q.data?.lists ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [q.data]);
  const book = q.data?.book ?? [];
  const auto = q.data?.auto ?? [];
  const all = React.useMemo(() => [...book, ...saved, ...auto], [book, saved, auto]);
  const selected = all.find((l) => l.id === selectedId) ?? all[0] ?? null;
  const t = search.trim().toLowerCase();
  const shown = (ls: ListView[]) => (t ? ls.filter((l) => l.name.toLowerCase().includes(t) || l.tickers.some((x) => x.toLowerCase() === t)) : ls);

  if (q.isLoading) {
    return (
      <div className="space-y-4 p-6">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-[480px] w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-6 p-6" data-testid="lists-page">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <ListChecks className="size-6" aria-hidden />
          Lists
        </h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Your saved lists (the ones the Baskets tab edits), the Book&apos;s three and the auto baskets (each
          classification value, country, exchange and tag value). Each goes to the alert app as a list of alert symbols,
          for routing alerts to Discord and the Inbox and for the pickers on Add Alert, the Scanner, Alerts, Delete,
          Monitoring and Direction Ranks. The webhook stays in the alert app: this page only says whether one is set.
        </p>
      </div>

      {q.error && <Problem>Couldn&apos;t read the lists: {errorText(q.error)}</Problem>}
      {q.data?.symbolsError && <Problem>Alert symbols unknown: {q.data.symbolsError}</Problem>}
      {q.data?.autoError && <Problem>Auto baskets unknown: {q.data.autoError}</Problem>}
      {status.data && !status.data.on && (
        <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground" data-testid="lists-copy-off">
          The alert app&apos;s copy of the lists is off on this server (it runs in production): saves here aren&apos;t sent.
        </p>
      )}

      <div className="grid gap-6 xl:grid-cols-[320px_minmax(0,1fr)]">
        <aside className="space-y-3 rounded-lg border bg-card p-3" data-testid="lists-index">
          <div className="relative">
            <Search className="absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input className="h-8 pl-7 text-xs" placeholder="Search lists or a ticker" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <NewList lists={saved} onMade={(id) => setSelectedId(id)} />
          <IndexGroup title="Long/Short Book" lists={shown(book)} selectedId={selected?.id ?? null} onSelect={setSelectedId} status={status.data} />
          <IndexGroup title={`My lists (${saved.length})`} lists={shown(saved)} selectedId={selected?.id ?? null} onSelect={setSelectedId} status={status.data} />
          <AutoIndex lists={shown(auto)} total={auto.length} searching={!!t} selectedId={selected?.id ?? null} onSelect={setSelectedId} status={status.data} />
        </aside>
        <section className="min-w-0">
          {selected ? (
            <ListDetail key={selected.id} list={selected} lists={saved} status={status.data} onDeleted={() => setSelectedId(null)} />
          ) : (
            <p className="text-sm text-muted-foreground">No lists yet. Make one on the left, or import the alert app&apos;s portfolios below.</p>
          )}
        </section>
      </div>

      <SimilarLists lists={all} />
      <ImportPortfolios status={status.data} />
    </div>
  );
}

function Problem({ children }: { children: React.ReactNode }) {
  return <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs text-destructive">{children}</p>;
}

function webhookOf(status: AlertStatus | undefined, id: string): "set" | "none" | "not-there" | "unknown" {
  if (!status?.lists) return "unknown";
  const row = status.lists[id];
  return !row ? "not-there" : row.webhookSet ? "set" : "none";
}

function IndexRow({ list: l, label, selected, onSelect, status }: { list: ListView; label?: string; selected: boolean; onSelect: (id: string) => void; status: AlertStatus | undefined }) {
  return (
    <button
      type="button"
      onClick={() => onSelect(l.id)}
      className={cn("flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-muted", selected && "bg-primary/10 font-medium")}
      data-testid="lists-row"
      data-id={l.id}
    >
      <span className="min-w-0 flex-1 truncate" title={l.name}>{label ?? l.name}</span>
      {l.alerts.enabled && webhookOf(status, l.id) === "set" && <span className="shrink-0 rounded bg-emerald-500/15 px-1 text-[9.5px] text-emerald-800 dark:text-emerald-300">Discord</span>}
      {isImported(l) && <span className="shrink-0 rounded bg-violet-500/15 px-1 text-[9.5px] text-violet-800 dark:text-violet-300">imported</span>}
      <span className="shrink-0 tabular-nums text-[10px] text-muted-foreground">{l.tickers.length}</span>
    </button>
  );
}

function IndexGroup({ title, lists, selectedId, onSelect, status }: {
  title: string;
  lists: ListView[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  status: AlertStatus | undefined;
}) {
  if (!lists.length) return null;
  return (
    <div>
      <div className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</div>
      <div className="space-y-0.5">
        {lists.map((l) => <IndexRow key={l.id} list={l} selected={l.id === selectedId} onSelect={onSelect} status={status} />)}
      </div>
    </div>
  );
}

/** The auto baskets, one folded group per kind (a classification level, Country, Exchange, Your tags), in the Universe
 *  picker's order. A group opens when clicked, while searching, or when it holds the list shown. */
function AutoIndex({ lists, total, searching, selectedId, onSelect, status }: {
  lists: ListView[];
  total: number;
  searching: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  status: AlertStatus | undefined;
}) {
  const [open, setOpen] = React.useState<Set<string>>(() => new Set());
  const groups = React.useMemo(() => {
    const m = new Map<string, ListView[]>();
    for (const l of lists) {
      const g = autoGroupOf(l.name);
      const arr = m.get(g);
      if (arr) arr.push(l);
      else m.set(g, [l]);
    }
    return [...m.entries()].sort((a, b) => (AUTO_BASKET_GROUP_ORDER.indexOf(a[0]) + 1 || 99) - (AUTO_BASKET_GROUP_ORDER.indexOf(b[0]) + 1 || 99));
  }, [lists]);
  if (!lists.length) return null;
  const on = lists.filter((l) => l.alerts.enabled).length;
  return (
    <div data-testid="lists-auto">
      <div className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        Auto baskets ({total}){on > 0 ? ` · ${on} to Discord` : ""}
      </div>
      <div className="space-y-0.5">
        {groups.map(([g, ls]) => {
          const expanded = searching || open.has(g) || ls.some((l) => l.id === selectedId);
          return (
            <div key={g}>
              <button
                type="button"
                className="flex w-full items-center gap-1 rounded px-1 py-1 text-left text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(g)) n.delete(g); else n.add(g); return n; })}
                data-testid="lists-auto-group"
                data-group={g}
                aria-expanded={expanded}
              >
                {expanded ? <ChevronDown className="size-3" aria-hidden /> : <ChevronRight className="size-3" aria-hidden />}
                <span className="flex-1">{AUTO_BASKET_GROUP_LABELS[g] ?? g}</span>
                <span className="tabular-nums text-[10px]">{ls.length}</span>
              </button>
              {expanded && (
                <div className="space-y-0.5 pl-3">
                  {ls.map((l) => <IndexRow key={l.id} list={l} label={autoShortName(l.name)} selected={l.id === selectedId} onSelect={onSelect} status={status} />)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function NewList({ lists, onMade }: { lists: ListView[]; onMade: (id: string) => void }) {
  const [name, setName] = React.useState("");
  const save = useSaveList();
  const problem = name.trim() ? nameProblem(name, lists, null) : null;
  return (
    <form
      className="flex gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim() || problem) return;
        const l = newList(newId(), name, Date.now());
        save.mutate(l, {
          onSuccess: () => { setName(""); onMade(l.id); toast.success(`Made ${l.name}.`); },
          onError: (err) => toast.error(`Not saved: ${errorText(err)}`),
        });
      }}
    >
      <Input className="h-8 text-xs" placeholder="New list's name" value={name} onChange={(e) => setName(e.target.value)} title={problem ?? undefined} aria-invalid={!!problem} />
      <Button type="submit" size="sm" disabled={!name.trim() || !!problem || save.isPending}>
        <Plus className="size-3.5" aria-hidden /> New
      </Button>
    </form>
  );
}

function ListDetail({ list, lists, status, onDeleted }: { list: ListView; lists: ListView[]; status: AlertStatus | undefined; onDeleted: () => void }) {
  // The Book's three and the auto baskets are read here, not edited: their members come from the Book page and the
  // universe (classifications, countries, exchanges, tags).
  const isBook = list.kind !== "list";
  const save = useSaveList();
  const del = useDeleteList();
  const [name, setName] = React.useState(list.name);
  const [adding, setAdding] = React.useState("");
  const [pairA, setPairA] = React.useState("");
  const [pairB, setPairB] = React.useState("");
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const symbolOf = React.useMemo(() => {
    const m = new Map((list.symbols?.members ?? []).map((x) => [x.ticker, x]));
    for (const p of list.symbols?.pairs ?? []) { if (!m.has(p.a.ticker)) m.set(p.a.ticker, p.a); if (!m.has(p.b.ticker)) m.set(p.b.ticker, p.b); }
    return m;
  }, [list.symbols]);

  const write = (change: Parameters<typeof listBody>[1], done?: () => void) =>
    save.mutate(listBody(list, change, Date.now()), {
      onSuccess: () => done?.(),
      onError: (err) => toast.error(`Not saved: ${errorText(err)}`),
    });
  const nameIssue = nameProblem(name, lists, list.id);

  return (
    <div className="space-y-4 rounded-lg border bg-card p-4" data-testid="list-detail" data-id={list.id}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          {isBook ? (
            <h2 className="text-lg font-semibold">{list.name}</h2>
          ) : (
            <form
              className="flex items-center gap-1.5"
              onSubmit={(e) => { e.preventDefault(); if (!nameIssue && name.trim() !== list.name) write({ name: name.trim() }, () => toast.success("Renamed.")); }}
            >
              <Input className="h-8 w-64 text-sm font-semibold" value={name} onChange={(e) => setName(e.target.value)} aria-label="List name" aria-invalid={!!nameIssue} />
              {name.trim() !== list.name && <Button type="submit" size="sm" disabled={!!nameIssue || save.isPending}>Rename</Button>}
            </form>
          )}
          {nameIssue && name.trim() !== list.name && <p className="text-xs text-destructive">{nameIssue}</p>}
          <p className="text-xs text-muted-foreground" data-testid="list-in-alert-app">
            {list.tickers.length} member{list.tickers.length === 1 ? "" : "s"}, {list.pairs.length} pair{list.pairs.length === 1 ? "" : "s"} · {inAlertAppText(list.symbols)}
            {list.kind === "book" && " · members from the Book page"}
            {list.kind === "auto" && " · an auto basket: its members follow the universe (classifications, countries, exchanges and tags)"}
            {isImported(list) && " · imported from an alert app portfolio"}
          </p>
        </div>
        {!isBook && (
          <Button
            variant={confirmDelete ? "destructive" : "outline"}
            size="sm"
            disabled={del.isPending}
            onClick={() => {
              if (!confirmDelete) return setConfirmDelete(true);
              del.mutate(list.id, { onSuccess: () => { toast.success(`Deleted ${list.name}.`); onDeleted(); }, onError: (err) => toast.error(`Not deleted: ${errorText(err)}`) });
            }}
            onBlur={() => setConfirmDelete(false)}
          >
            <Trash2 className="size-3.5" aria-hidden /> {confirmDelete ? "Click again to delete" : "Delete list"}
          </Button>
        )}
      </div>

      <Discord list={list} status={status} />

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Members</h3>
        {!isBook && (
          <form
            className="flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              const add = parseMembers(adding, list.tickers);
              if (!add.length) return;
              write({ tickers: [...list.tickers, ...add] }, () => { setAdding(""); toast.success(`Added ${add.length}.`); });
            }}
          >
            <Textarea className="min-h-8 text-xs" rows={1} placeholder="Add tickers (viz's spellings, e.g. AAPL, VOD LN)" value={adding} onChange={(e) => setAdding(e.target.value)} />
            <Button type="submit" size="sm" disabled={!adding.trim() || save.isPending}>Add</Button>
          </form>
        )}
        {list.tickers.length === 0 ? (
          <p className="text-xs text-muted-foreground">No members.</p>
        ) : (
          <div className="max-h-[360px] overflow-auto rounded border">
            <table className="w-full text-xs" data-testid="list-members">
              <thead className="sticky top-0 bg-card text-left text-muted-foreground">
                <tr><th className="px-2 py-1 font-medium">Ticker</th><th className="px-2 py-1 font-medium">Alert symbol</th>{!isBook && <th className="w-8" />}</tr>
              </thead>
              <tbody>
                {list.tickers.map((tk) => {
                  const m = symbolOf.get(tk.trim().toUpperCase());
                  return (
                    <tr key={tk} className="border-t" data-testid="list-member">
                      <td className="px-2 py-1 font-medium">{tk}</td>
                      <td className="px-2 py-1">
                        {!list.symbols ? <span className="text-muted-foreground">unknown</span>
                          : m?.symbol ? m.symbol
                          : <span className="text-amber-700 dark:text-amber-300" data-testid="list-member-missing">{whyNotInAlertApp(m ?? { ticker: tk, symbol: null }, list.imported)}</span>}
                      </td>
                      {!isBook && (
                        <td className="px-1">
                          <Button variant="ghost" size="icon-xs" aria-label={`Remove ${tk}`} disabled={save.isPending} onClick={() => write({ tickers: list.tickers.filter((x) => x !== tk) })}>
                            <X className="size-3" aria-hidden />
                          </Button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Pairs</h3>
        <p className="text-xs text-muted-foreground">A pair is a ratio, first leg ÷ second, in the order given.</p>
        {!isBook && (
          <form
            className="flex flex-wrap items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              const r = addPair(list.pairs, pairA, pairB);
              if (r.error) return void toast.error(r.error);
              write({ pairs: r.pairs }, () => { setPairA(""); setPairB(""); });
            }}
          >
            <Input className="h-8 w-36 text-xs" placeholder="First leg" value={pairA} onChange={(e) => setPairA(e.target.value)} aria-label="First leg" />
            <span className="text-muted-foreground">÷</span>
            <Input className="h-8 w-36 text-xs" placeholder="Second leg" value={pairB} onChange={(e) => setPairB(e.target.value)} aria-label="Second leg" />
            <Button type="submit" size="sm" disabled={!pairA.trim() || !pairB.trim() || save.isPending}>Add pair</Button>
          </form>
        )}
        {list.pairs.length === 0 ? (
          <p className="text-xs text-muted-foreground">No pairs.</p>
        ) : (
          <ul className="space-y-1 text-xs" data-testid="list-pairs">
            {list.pairs.map((p, i) => {
              const a = symbolOf.get(p.a), b = symbolOf.get(p.b);
              return (
                <li key={`${p.a}/${p.b}`} className="flex items-center gap-2" data-testid="list-pair">
                  <span className="font-medium">{p.a} / {p.b}</span>
                  <span className="text-muted-foreground">
                    {list.symbols ? (a?.symbol && b?.symbol ? `${a.symbol} / ${b.symbol}` : "not in the alert app: a leg has no listing") : ""}
                  </span>
                  {!isBook && (
                    <Button variant="ghost" size="icon-xs" aria-label={`Remove ${p.a} / ${p.b}`} disabled={save.isPending} onClick={() => write({ pairs: removePair(list.pairs, i) })}>
                      <X className="size-3" aria-hidden />
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

function Discord({ list, status }: { list: ListView; status: AlertStatus | undefined }) {
  const setAlerts = useSetListAlerts();
  const setHook = useSetListWebhook();
  const [url, setUrl] = React.useState("");
  const hook = webhookOf(status, list.id);
  const hookText =
    hook === "set" ? "A webhook is set." : hook === "none" ? "No webhook: alerts for this list go nowhere on Discord." : hook === "not-there" ? "Not in the alert app yet: the copy writes it within a few minutes." : status?.error ? `Webhook unknown: ${status.error}` : "Webhook unknown.";
  const sendHook = (value: string) =>
    setHook.mutate({ id: list.id, url: value }, {
      onSuccess: (r) => { setUrl(""); toast.success(r.webhookSet ? "Webhook set." : "Webhook cleared."); },
      onError: (err) => toast.error(`Not changed: ${errorText(err)}`),
    });
  return (
    <div className="space-y-2 rounded-md border p-3" data-testid="list-discord">
      <div className="flex items-center gap-3">
        <Switch
          id={`list-discord-${list.id}`}
          checked={list.alerts.enabled}
          disabled={setAlerts.isPending}
          onCheckedChange={(on) => setAlerts.mutate({ id: list.id, enabled: on }, { onError: (err) => toast.error(`Not changed: ${errorText(err)}`) })}
          aria-label="This list's alerts to Discord"
          data-testid="list-discord-switch"
        />
        <label htmlFor={`list-discord-${list.id}`} className="text-sm">
          <span className="font-medium">Discord</span>
          <span className="text-muted-foreground"> · {list.alerts.enabled ? "On: alerts on its names go to its webhook" : "Off"}</span>
        </label>
      </div>
      <p className="text-xs text-muted-foreground" data-testid="list-webhook-state" data-state={hook}>{hookText}</p>
      <form
        className="flex flex-wrap gap-1.5"
        onSubmit={(e) => { e.preventDefault(); if (url.trim()) sendHook(url.trim()); }}
      >
        {/* A password field: a pasted webhook isn't shown, and the page never gets it back. */}
        <Input type="password" autoComplete="off" className="h-8 w-80 text-xs" placeholder="Paste a Discord webhook URL to set it" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Discord webhook" />
        <Button type="submit" size="sm" disabled={!url.trim() || setHook.isPending}>Set webhook</Button>
        {hook === "set" && <Button type="button" variant="outline" size="sm" disabled={setHook.isPending} onClick={() => sendHook("")}>Clear webhook</Button>}
      </form>
    </div>
  );
}

function SimilarLists({ lists }: { lists: ListView[] }) {
  const q = useSimilarLists();
  const pairs = q.data?.pairs ?? [];
  const byId = new Map(lists.map((l) => [l.id, l]));
  return (
    <div className="space-y-3 rounded-lg border bg-card p-4" data-testid="lists-similar">
      <div>
        <h2 className="text-lg font-semibold">Lists that look the same</h2>
        <p className="text-xs text-muted-foreground">
          Each imported list beside the saved list sharing the most names with it, when that is over {Math.round((q.data?.over ?? 0.8) * 100)}% of the
          smaller one&apos;s names. Nothing is merged unless you say so.
        </p>
      </div>
      {q.error ? <Problem>Couldn&apos;t compare the lists: {errorText(q.error)}</Problem>
        : q.isLoading ? <Skeleton className="h-12 w-full" />
        : !pairs.length ? <p className="text-xs text-muted-foreground" data-testid="lists-similar-none">None to review.</p>
        : pairs.map((p) => {
            const a = byId.get(p.imported), b = byId.get(p.other);
            return a && b ? <SimilarRow key={`${p.imported}|${p.other}`} pair={p} imported={a} other={b} /> : null;
          })}
    </div>
  );
}

function SimilarRow({ pair, imported, other }: { pair: SimilarPair; imported: ListView; other: ListView }) {
  const [name, setName] = React.useState<"imported" | "other">("imported");
  const [members, setMembers] = React.useState<"imported" | "other" | "both">("both");
  const merge = useMergeLists();
  const keep = useKeepBoth();
  const smaller = Math.min(imported.tickers.length, other.tickers.length);
  return (
    <div className="space-y-2 rounded-md border p-3 text-xs" data-testid="lists-similar-pair">
      <p>
        <span className="font-medium">{imported.name}</span> <Badge variant="secondary" className="text-[10px]">imported</Badge> and{" "}
        <span className="font-medium">{other.name}</span> share {overlapText(pair, smaller)}.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1">
          Name
          <select className="h-7 rounded border bg-background px-1" value={name} onChange={(e) => setName(e.target.value as "imported" | "other")}>
            <option value="imported">{imported.name}</option>
            <option value="other">{other.name}</option>
          </select>
        </label>
        <label className="flex items-center gap-1">
          Members
          <select className="h-7 rounded border bg-background px-1" value={members} onChange={(e) => setMembers(e.target.value as "imported" | "other" | "both")}>
            <option value="both">Both lists&apos; ({new Set([...imported.tickers, ...other.tickers]).size})</option>
            <option value="imported">{imported.name}&apos;s ({imported.tickers.length})</option>
            <option value="other">{other.name}&apos;s ({other.tickers.length})</option>
          </select>
        </label>
        <Button
          size="sm"
          disabled={merge.isPending || keep.isPending}
          onClick={() =>
            merge.mutate(
              { imported: imported.id, other: other.id, name: name === "imported" ? imported.name : other.name, members },
              { onSuccess: () => toast.success("Merged: the portfolio's id is kept, the other list is gone."), onError: (err) => toast.error(`Not merged: ${errorText(err)}`) },
            )
          }
        >
          Merge into one
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={merge.isPending || keep.isPending}
          onClick={() => keep.mutate({ imported: imported.id, other: other.id }, { onError: (err) => toast.error(`Not saved: ${errorText(err)}`) })}
        >
          Keep both
        </Button>
      </div>
      <p className="text-muted-foreground">Merging keeps the imported list&apos;s id, which the alert app&apos;s alerts and rules name, and deletes {other.name}.</p>
    </div>
  );
}

function ImportPortfolios({ status }: { status: AlertStatus | undefined }) {
  const [counts, setCounts] = React.useState<ImportAnswer | null>(null);
  const [counting, setCounting] = React.useState(false);
  const [countError, setCountError] = React.useState<string | null>(null);
  const [confirm, setConfirm] = React.useState(false);
  const run = useRunImport();
  const left = status?.alertOwn;
  const done = run.data;

  const count = async () => {
    setCounting(true);
    setCountError(null);
    try { setCounts(await importDryRun()); } catch (e) { setCountError(errorText(e)); } finally { setCounting(false); }
  };

  return (
    <div className="space-y-3 rounded-lg border bg-card p-4" data-testid="lists-import">
      <div>
        <h2 className="text-lg font-semibold">The alert app&apos;s portfolios</h2>
        <p className="text-xs text-muted-foreground" data-testid="lists-import-left">
          {left == null ? (status?.error ? `Unknown: ${status.error}` : "Unknown.")
            : left === 0 ? `Nothing left to import: every portfolio is one of your lists${status?.portfolioWritesRefused ? ", and the alert app's old portfolio editing is off" : ""}.`
            : `${left} portfolio${left === 1 ? "" : "s"} of the alert app's own, not lists yet.`}
          {left !== 0 && <>
            {" "}Importing makes each one a list with the same id, name, Discord switch, members and pairs; its webhook stays in
            the alert app. Then the alert app's old portfolio editing is off.
          </>}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => void count()} disabled={counting} data-testid="lists-import-count">
          {counting ? "Counting…" : "Count first"}
        </Button>
        <Button
          size="sm"
          variant={confirm ? "destructive" : "default"}
          disabled={!counts || run.isPending}
          onClick={() => {
            if (!confirm) return setConfirm(true);
            setConfirm(false);
            run.mutate(undefined, {
              onSuccess: (r) => { setCounts(null); toast.success(`Imported: ${r.written ?? 0} lists written.`); },
              onError: (err) => toast.error(errorText(err)),
            });
          }}
          onBlur={() => setConfirm(false)}
          data-testid="lists-import-run"
        >
          {run.isPending ? "Importing…" : confirm ? "Click again to import" : "Import"}
        </Button>
      </div>
      {countError && <Problem>Couldn&apos;t count: {countError}</Problem>}
      {counts && (
        <ul className="list-disc space-y-0.5 pl-5 text-xs" data-testid="lists-import-counts">
          {importCountLines(counts).map((l) => <li key={l}>{l}</li>)}
        </ul>
      )}
      {done && (
        <p className="text-xs" data-testid="lists-import-done">
          {done.written ?? 0} lists written; the alert app took over {done.adopt?.adopted ?? 0} ({done.adopt?.already ?? 0} before), {done.adopt?.alertLeft ?? "?"} of its own left;
          old portfolio editing {done.adopt?.portfolioWritesRefused ? "off" : "still on"}. The copy: {done.copyNow}.
        </p>
      )}
    </div>
  );
}
