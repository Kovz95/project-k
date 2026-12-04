// NavBar "Sign out" (server/auth.ts). Shown only when the site login is on.
// A form POST, so a link elsewhere can't sign you out.

import { useEffect, useState } from "react";
import { LogOut } from "lucide-react";
import { fetchAuthStatus } from "@/lib/loginRedirect";

export default function LogoutButton() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let live = true;
    void fetchAuthStatus().then((s) => live && setShow(s.enabled && s.loggedIn));
    return () => {
      live = false;
    };
  }, []);
  if (!show) return null;
  return (
    <form method="post" action="/logout" className="inline-flex">
      <button
        type="submit"
        className="inline-flex items-center px-1.5 h-7 text-muted-foreground hover:text-foreground"
        title="Sign out"
        aria-label="Sign out"
        data-testid="logout-button"
      >
        <LogOut className="w-3.5 h-3.5" />
      </button>
    </form>
  );
}
