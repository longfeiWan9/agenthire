import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** Categories merged into Discover Agents (PD-02). */
export default function CategoriesRedirectPage() {
  redirect("/");
}
