// The site login (server/auth.ts, docs/p8-one-stack-plan.md Step 2): when the
// session has expired, every API call answers 401 with `X-Login-Required: 1`.
// Any such answer sends the browser to the login page, which brings it back to
// the same page (hash route included) after signing in. One wrapper around
// window.fetch covers every caller, since the app has no single API client.
// Importing this module installs it (main.tsx imports it second).

const LOGIN_REQUIRED_HEADER = "x-login-required";
let redirecting = false;
let installed = false;

export function goToLogin(): void {
  if (redirecting) return;
  redirecting = true;
  const here = window.location.pathname + window.location.search + window.location.hash;
  window.location.assign(`/login?next=${encodeURIComponent(here)}`);
}

export function installLoginRedirect(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await realFetch(input, init);
    if (res.status === 401 && res.headers.get(LOGIN_REQUIRED_HEADER) === "1") goToLogin();
    return res;
  };
}

installLoginRedirect();

export interface AuthStatus {
  enabled: boolean;
  loggedIn: boolean;
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  try {
    const r = await fetch("/api/auth/status", { cache: "no-store" });
    if (!r.ok) return { enabled: false, loggedIn: true };
    const j = await r.json();
    return { enabled: !!j?.enabled, loggedIn: !!j?.loggedIn };
  } catch {
    return { enabled: false, loggedIn: true };
  }
}
