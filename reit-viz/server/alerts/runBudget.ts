// Time budget for one alert. Big Global groups can't finish every name in a nightly
// slot, so an alert works through its list a few at a time until its budget runs
// out, keeps what it found, and says how far it got. The next run carries on from
// there. Pure: no HTTP and no client imports, so tests can reach it.

export interface AlertBudget {
  budgetMs: number;
  /** Where the last run stopped, as an index into the alert's main list. */
  resumeFrom?: number | null;
}

export interface AlertRunReport {
  /** Set when the budget ran out: where the next run starts. */
  resumeAt: number | null;
  /** Plain words for the alert's status line, or null when there's nothing to say. */
  note: string | null;
}

interface Run {
  deadline: number;
  budgetMs: number;
  resumeFrom: number;
  cursorTaken: boolean;
  resumeAt: number | null;
  covered: string | null;
  notes: string[];
  skipped: Set<string>;
  failed: number;
}

const newRun = (b: AlertBudget | null): Run => ({
  deadline: b ? Date.now() + b.budgetMs : Infinity,
  budgetMs: b?.budgetMs ?? Infinity,
  resumeFrom: Math.max(0, Math.floor(b?.resumeFrom ?? 0)),
  cursorTaken: false,
  resumeAt: null,
  covered: null,
  notes: [],
  skipped: new Set(),
  failed: 0,
});

/** The worker runs one alert at a time, so one current run is enough. */
let run = newRun(null);

/** Loads running at once. Each is a request to this server, so keep it modest. */
export const ALERT_CONCURRENCY = Math.max(1, Number(process.env.ALERT_CONCURRENCY) || 6);

export function beginAlertRun(b: AlertBudget): void {
  run = newRun(b);
}

export function endAlertRun(): AlertRunReport {
  const parts: string[] = [];
  if (run.covered) parts.push(run.covered);
  parts.push(...run.notes);
  if (run.skipped.size) parts.push(`${count(run.skipped.size)} had no usable prices`);
  if (run.failed) parts.push(`${count(run.failed)} failed`);
  const report = { resumeAt: run.resumeAt, note: parts.length ? parts.join(" · ") : null };
  run = newRun(null);
  return report;
}

/** A name the alert couldn't price. Listed as a count in its status. */
export function noteSkipped(name: string): void {
  run.skipped.add(name);
}

export function noteRun(text: string): void {
  if (!run.notes.includes(text)) run.notes.push(text);
}

export const budgetLeftMs = (): number => run.deadline - Date.now();

const count = (n: number) => n.toLocaleString("en-US");
const minutes = (ms: number) => (ms >= 60_000 ? `${Math.round(ms / 60_000)}-min` : `${Math.round(ms / 1000)}-s`);

/** The share of the night one alert may use: its own cap, or an even split of what
 *  is left when many alerts are queued, so the first ones can't eat the whole run. */
export function fairBudgetMs(capMs: number, runLeftMs: number, alertsLeft: number, floorMs = 60_000): number {
  const share = runLeftMs / Math.max(1, alertsLeft);
  return Math.max(Math.min(floorMs, capMs), Math.min(capMs, share));
}

/** Waits this long past the deadline for loads already started, then moves on. */
const graceMs = (budgetMs: number) => Math.min(45_000, Math.max(250, budgetMs / 4));

export interface BoundedOptions {
  concurrency?: number;
  /** Needed when `items` is a generator. */
  total?: number;
  /** What the status line counts. */
  unit?: string;
  /** Each item covers this many units (a chunk of names). */
  size?: number;
  /** Units in all, when `size` is set. */
  units?: number;
  /** False for a list that isn't the alert's main work, such as loading pair legs. */
  resumable?: boolean;
}

/** Runs `fn` over `items`, a few at a time, in order, until the budget runs out.
 *  Results come back in input order, leaving out undefined ones, so an alert's hits
 *  read the same as a one-at-a-time loop. One item failing doesn't stop the others;
 *  every item failing fails the alert, as a plain loop would. */
export async function boundedMap<T, R>(items: Iterable<T>, fn: (item: T, index: number) => Promise<R | undefined>, opts: BoundedOptions = {}): Promise<R[]> {
  const r = run;
  const total = opts.total ?? (items as unknown as T[]).length;
  const unit = opts.unit ?? "names";
  const resumable = opts.resumable !== false && !r.cursorTaken;
  if (resumable) r.cursorTaken = true;
  const start = resumable && r.resumeFrom > 0 && r.resumeFrom < total ? r.resumeFrom : 0;

  const it = items[Symbol.iterator]();
  for (let k = 0; k < start; k++) it.next();

  const results: (R | undefined)[] = [];
  const running = new Set<number>();
  let next = start, cut = false, stop = false, failures = 0, firstError: unknown = null;
  const lane = async () => {
    while (!stop && next < total) {
      if (Date.now() >= r.deadline) { cut = true; return; }
      const got = it.next();
      if (got.done) return;
      const i = next++;
      running.add(i);
      try {
        const v = await fn(got.value, i);
        if (v !== undefined) results[i - start] = v;
      } catch (e) {
        failures++;
        firstError ??= e;
      }
      running.delete(i);
    }
  };
  const lanes = Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? ALERT_CONCURRENCY, total - start)) }, lane));
  if (Number.isFinite(r.deadline)) {
    // A load that never answers must not hold the alert past its budget.
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      lanes,
      new Promise<void>((res) => { timer = setTimeout(res, Math.max(0, r.deadline - Date.now()) + graceMs(r.budgetMs)); }),
    ]);
    clearTimeout(timer);
  } else await lanes;
  stop = true;
  if (running.size) cut = true;

  const reached = running.size ? Math.min(...running) : next;
  const finished = reached - start;
  if (finished > 0 && failures >= finished && firstError) throw firstError;
  r.failed += failures;
  if (cut) {
    const size = opts.size ?? 1;
    const all = opts.units ?? total;
    const span = (i: number) => Math.min(i * size, all);
    const at = count(span(reached) - span(start));
    if (resumable) {
      r.resumeAt = reached;
      r.covered = `covered ${at} of ${count(all)} ${unit} in the ${minutes(r.budgetMs)} budget, next run carries on from there`;
    } else noteRun(`got through ${at} of ${count(all)} ${unit} in the ${minutes(r.budgetMs)} budget`);
  } else if (resumable && start > 0) {
    r.covered = `finished the last ${count((opts.units ?? total) - Math.min(start * (opts.size ?? 1), opts.units ?? total))} of ${count(opts.units ?? total)} ${unit}`;
  }
  return results.filter((v): v is R => v !== undefined);
}

/** Plain concurrency limit with no budget, for a short list inside one item. */
export async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

/** Every unordered pair, in leg order, without building the list. */
export function* allPairs<T>(legs: T[], cap = Infinity): Generator<[T, T]> {
  let n = 0;
  for (let i = 0; i < legs.length; i++) {
    for (let j = i + 1; j < legs.length; j++) {
      if (n++ >= cap) return;
      yield [legs[i], legs[j]];
    }
  }
}

export const pairTotal = (legs: number, cap = Infinity) => Math.min(cap, (legs * (legs - 1)) / 2);
