// Kiosk mode: a chrome-less window that renders one page of a Chart Wall
// (docs/chart-wall-plan.md §4–§5). Flag lives in the REAL query string
// (`/?kiosk=1#/wall/<id>/<k>`) because the app is a hash router and hash-side
// queries are not parsed. Read once at boot: it never changes for a window.
//
// Kiosk windows hide NavBar/StatusBar, skip the digit shortcuts, and — most
// importantly — never mount AutoSaveManager: its 3 s poll would POST that
// window's stale workspace snapshot over the shared `__autosave__` row
// (§10.4: autosave IS active on prod).
export const isKiosk: boolean = (() => {
  try {
    return new URLSearchParams(window.location.search).get("kiosk") === "1";
  } catch {
    return false;
  }
})();
