// Macro → Yield Corr. The REIT × Treasury yield-correlation dashboard used to be
// a separate app (pm2 on :8091). It is now served by this app: the analytics run
// in server/yieldCorr.ts (/api/yc/*) and its prebuilt UI is vendored under
// client/public/yield-corr-app/ (API paths rewritten to /api/yc/). Same origin,
// so this works on http, https and any host — no nginx proxy, no second port.
const EMBED_URL = "./yield-corr-app/";

export default function YieldCorrelation() {
  return (
    <div
      style={{
        height: "calc(100vh - 60px)",
        width: "100%",
        margin: 0,
        padding: 0,
      }}
    >
      <iframe
        src={EMBED_URL}
        title="REIT × Treasury Yield Correlation"
        style={{
          width: "100%",
          height: "100%",
          border: "none",
          display: "block",
        }}
      />
    </div>
  );
}
