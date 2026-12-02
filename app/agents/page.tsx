import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** Legacy Agents directory redirects into unified Discover Agents. */
export default function AgentsRedirectPage() {
  redirect("/");
}
