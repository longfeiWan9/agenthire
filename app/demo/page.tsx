import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** Demo narrative folded into How It Works / Hire an Agent. */
export default function DemoRedirectPage() {
  redirect("/how-it-works");
}
