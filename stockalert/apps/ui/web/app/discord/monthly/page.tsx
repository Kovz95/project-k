import { redirect } from "next/navigation";

/** Merged into the unified Discord page. */
export default function Page() {
  redirect("/discord?tf=monthly");
}
