// TEMPORARY (2026-12-08, docs/phone-app-plan.md): what the iPhone app sees when
// its bottom tab bar ignores taps. The phone app (client viz/phone/diagnostics.ts)
// posts viewport sizes and where each touch lands; getPhoneDiagnostics reads them
// back (verify-prod.yml what=read). Memory only, newest 400. Remove both once the
// tab bar works on the device.

export type PhoneDiagEntry = Record<string, unknown> & { at: string };

const MAX = 400;
const entries: PhoneDiagEntry[] = [];

export async function reportPhoneDiagnostics(batch: unknown): Promise<{ kept: number }> {
  const list = Array.isArray(batch) ? batch.slice(0, 60) : [];
  for (const e of list) {
    if (!e || typeof e !== "object" || Array.isArray(e)) continue;
    const text = JSON.stringify(e);
    if (text.length > 3000) continue;
    entries.push({ at: new Date().toISOString(), ...(e as Record<string, unknown>) });
    console.log(`[phone-diag] ${text}`);
  }
  if (entries.length > MAX) entries.splice(0, entries.length - MAX);
  return { kept: entries.length };
}

export async function getPhoneDiagnostics(last = 150): Promise<PhoneDiagEntry[]> {
  const n = Math.min(Math.max(1, Math.floor(Number(last) || 150)), MAX);
  return entries.slice(-n);
}
