// Nightly screens → the Stock Alerts Inbox
// (docs/alerts-research-setups-overlap-plan.md, Step 2). Each run that found
// something new becomes one card, posted to the alert app's InboxService, which
// gives it the Screens channel, live delivery, stars and phone notifications.
// Discord never gets one.
//
// viz's own tables stay the record: a run keeps posted_at empty until the alert
// app has the card. If that app is down, the card waits here and goes out on
// the next try (every RETRY_MS, and with the next run). The key names the run,
// so a try that failed after the card was stored can't post it twice.
import type Database from "better-sqlite3";
import { screenKindLabel } from "@shared/alerts";
import type { PostScreenResultRequest, PostScreenResultResponse } from "../stockAlerts/gen/inbox/v1/inbox";

/** Names listed on a card; the rest are counted, and searchable. */
export const CARD_HITS = 40;
export const CARD_SUBJECTS = 5000;
export const RETRY_MS = 10 * 60_000;
/** gRPC's INVALID_ARGUMENT: the alert app will never take this card. */
const INVALID_ARGUMENT = 3;

type Sqlite = Pick<Database.Database, "prepare" | "exec" | "transaction">;
interface PendingRun { run_id: number; ran_at: string; data_date: string | null; alert_id: number; name: string; screen_id: string; route: string }
interface HitRow { key: string; subject: string; label: string; direction: number | null; date: string | null; detail: string | null }

/** Adds posted_at to the runs table. Runs from before there was an Inbox to
 *  post to are marked done, or the first night would post months of them. */
export function addPostedColumn(sqlite: Sqlite): void {
  try {
    sqlite.transaction(() => {
      sqlite.exec("ALTER TABLE screen_alert_runs ADD COLUMN posted_at TEXT");
      sqlite.exec("UPDATE screen_alert_runs SET posted_at = 'before the Inbox'");
    })();
  } catch { /* exists */ }
}

export function cardFor(run: PendingRun, hits: HitRow[]): PostScreenResultRequest {
  return {
    key: `screen:${run.alert_id}:${run.run_id}:${run.ran_at}`,
    result: {
      screenId: run.alert_id,
      runId: run.run_id,
      name: run.name,
      kind: screenKindLabel(run.screen_id),
      route: run.route,
      newCount: hits.length,
      hits: hits.slice(0, CARD_HITS).map((h) => ({ subject: h.subject, label: h.label, direction: h.direction ?? 0, date: h.date ?? "", detail: h.detail ?? "" })),
      subjects: [...new Set(hits.map((h) => h.subject))].slice(0, CARD_SUBJECTS),
      ranAt: new Date(run.ran_at),
      dataDate: run.data_date ?? "",
    },
  };
}

export interface InboxPoster {
  /** Posts every run still waiting, oldest first. Never throws. */
  flush: () => Promise<{ posted: number; waiting: number }>;
  /** How many runs the Inbox doesn't have yet. */
  waiting: () => number;
  stop: () => void;
}

export function createInboxPoster(deps: {
  sqlite: Sqlite;
  post: (req: PostScreenResultRequest) => Promise<PostScreenResultResponse>;
  log?: (msg: string) => void;
  retryMs?: number;
}): InboxPoster {
  const { sqlite } = deps;
  const log = deps.log ?? ((m: string) => console.log(`[alerts] inbox: ${m}`));
  const pending = sqlite.prepare(`SELECT r.id AS run_id, r.ran_at, r.data_date, a.id AS alert_id, a.name, a.screen_id, a.route
    FROM screen_alert_runs r JOIN screen_alerts a ON a.id = r.alert_id
    WHERE r.posted_at IS NULL AND r.error IS NULL AND r.new_count > 0 ORDER BY r.ran_at, r.id`);
  // One card per screen per night: a second run the same day (a workbook upload,
  // Run now) of a screen that reports every hit adds only what that day's card lacks.
  const hitsOf = sqlite.prepare(`SELECT h.key, h.subject, h.label, h.direction, h.date, h.detail FROM screen_alert_hits h
    WHERE h.run_id = ? AND NOT EXISTS (
      SELECT 1 FROM screen_alert_hits e JOIN screen_alert_runs er ON er.id = e.run_id
      WHERE e.alert_id = h.alert_id AND e.key = h.key AND er.id < h.run_id AND er.posted_at IS NOT NULL
        AND substr(er.ran_at, 1, 10) = substr(h.run_at, 1, 10))
    ORDER BY h.id`);
  const mark = sqlite.prepare("UPDATE screen_alert_runs SET posted_at = ? WHERE id = ?");

  let timer: ReturnType<typeof setTimeout> | null = null, stopped = false, down = false;
  let queue: Promise<unknown> = Promise.resolve();

  const flushOnce = async () => {
    if (timer) { clearTimeout(timer); timer = null; }
    const runs = pending.all() as PendingRun[];
    let posted = 0;
    for (const [i, run] of runs.entries()) {
      const hits = hitsOf.all(run.run_id) as HitRow[];
      if (!hits.length) { mark.run(`${new Date().toISOString()} (nothing that day's card lacked)`, run.run_id); continue; }
      try {
        await deps.post(cardFor(run, hits));
      } catch (e: any) {
        if (e?.code === INVALID_ARGUMENT) {
          // Trying again can't help, and would hold up every later card.
          log(`"${run.name}" refused: ${e?.details ?? e?.message ?? e}`);
          mark.run(`refused: ${e?.details ?? e?.message ?? e}`, run.run_id);
          continue;
        }
        const waiting = runs.length - i;
        if (!down) log(`can't reach the alert app (${e?.details || e?.message || e}); ${waiting} card${waiting === 1 ? "" : "s"} will wait`);
        down = true;
        if (!stopped) { timer = setTimeout(() => void flush(), deps.retryMs ?? RETRY_MS); timer.unref?.(); }
        return { posted, waiting };
      }
      mark.run(new Date().toISOString(), run.run_id);
      posted++;
    }
    if (posted) log(`posted ${posted} card${posted === 1 ? "" : "s"}${down ? " that had been waiting" : ""}`);
    down = false;
    return { posted, waiting: 0 };
  };
  // One at a time: a run's cards and a retry must not post the same one side by side.
  const flush = (): Promise<{ posted: number; waiting: number }> => {
    const next = queue.then(flushOnce).catch((e: any) => {
      log(`posting failed: ${e?.message ?? e}`);
      return { posted: 0, waiting: -1 };
    });
    queue = next;
    return next;
  };
  return { flush, waiting: () => pending.all().length, stop: () => { stopped = true; if (timer) clearTimeout(timer); timer = null; } };
}
