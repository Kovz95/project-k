// Ported from stockalert/apps/ui/web/lib/inbox-sound.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
// A short two-note chime for new in-app alerts, synthesized with Web Audio so
// there's no sound file to ship. Browsers only let audio start after the page
// has had a click or key press; unlockInboxSound() is called on one.

let ctx: AudioContext | null = null;

function context(): AudioContext | null {
  if (typeof window === "undefined" || typeof window.AudioContext === "undefined") return null;
  ctx ??= new window.AudioContext();
  return ctx;
}

/** Call from a user gesture so later chimes are allowed to play. */
export function unlockInboxSound() {
  const c = context();
  if (c && c.state === "suspended") void c.resume().catch(() => {});
}

export function playInboxChime() {
  const c = context();
  if (!c) return;
  if (c.state === "suspended") void c.resume().catch(() => {});
  const start = c.currentTime + 0.01;
  [880, 1318.5].forEach((freq, i) => {
    const t = start + i * 0.13;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    osc.connect(gain).connect(c.destination);
    osc.start(t);
    osc.stop(t + 0.3);
  });
}
